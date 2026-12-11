/**
 * GameController — «ViewModel» игровой комнаты (MVVM).
 *
 * Держит актуальное состояние комнаты, партии и чата, собирает ход игрока,
 * отправляет действия на сервер, слушает события соперника и управляет
 * анимациями. Экраны только рисуют то, что здесь лежит.
 *
 * Надёжность:
 *  • события с версией не новее текущей игнорируются;
 *  • после обрыва связи состояние перечитывается целиком;
 *  • неотправленное действие повторяется с тем же actionId — сервер
 *    не выполнит его дважды.
 */
import {
  buildTurnGraph,
  type Color,
  type Dice,
  type Move,
  opponent,
  type Position,
} from "../../../supabase/functions/_shared/engine/index.ts";
import { CheckerLayout, type CheckerSprite } from "../game/layout.ts";
import { TurnBuilder } from "../game/turn-builder.ts";
import {
  ApiError,
  type Backend,
  type ChatMessage,
  type Game,
  type MessageKind,
  newId,
  type Room,
  type RoomEvent,
} from "../net/protocol.ts";
import { Observable, sleep } from "./observable.ts";
import { lastRoom, readMarks, settings } from "./settings.ts";
import { sound } from "./sound.ts";

const STEP_MS = 340;

type Pending =
  | { kind: "roll"; actionId: string; version: number }
  | { kind: "turn"; actionId: string; version: number; moves: Move[] }
  | { kind: "resign"; actionId: string; version: number };

export interface Notice {
  id: number;
  text: string;
  tone: "info" | "error";
}

export class GameController extends Observable {
  readonly roomId: string;
  private backend: Backend;
  me = "";
  room: Room | null = null;
  game: Game | null = null;
  messages: ChatMessage[] = [];
  loading = true;
  fatal: string | null = null;

  /** Сбор моего хода (есть, только когда я бросил кубики и хожу). */
  builder: TurnBuilder | null = null;
  selected: number | null = null;
  layout: CheckerLayout | null = null;
  lastMovedId: string | null = null;
  /** Шаги соперника, уже показанные как предпросмотр. */
  private previewShown: Move[] = [];

  opponentOnline = false;
  connection: "online" | "offline" = "online";
  busy = false;
  rolling = false;
  notice: Notice | null = null;
  chatOpen = false;
  unread = 0;
  /** Розыгрыш первого хода — показать один раз. */
  startRollsFor: string | null = null;

  private pending: Pending | null = null;
  private anim: Promise<void> = Promise.resolve();
  private unsub: (() => void) | null = null;
  private noticeSeq = 0;
  private cleanup: Array<() => void> = [];

  constructor(backend: Backend, roomId: string) {
    super();
    this.backend = backend;
    this.roomId = roomId;
  }

  // ───────────── производные значения ─────────────

  get myColor(): Color {
    const g = this.game;
    if (g) return g.whiteId === this.me ? "white" : "black";
    const r = this.room;
    return r && r.hostColor !== "random" ? (r.hostId === this.me ? r.hostColor : opponent(r.hostColor)) : "white";
  }
  get opponentId(): string | null {
    const r = this.room;
    if (!r) return null;
    return r.hostId === this.me ? r.guestId : r.hostId;
  }
  get opponentName(): string {
    const r = this.room;
    if (!r) return "Соперник";
    return (r.hostId === this.me ? r.guestName : r.hostName) ?? "Соперник";
  }
  get myName(): string {
    const r = this.room;
    if (!r) return settings.get().nickname;
    return (r.hostId === this.me ? r.hostName : r.guestName) ?? settings.get().nickname;
  }
  get isMyTurn(): boolean {
    return !!this.game && this.game.state.phase !== "finished" && this.game.state.turn === this.myColor;
  }
  get canRoll(): boolean {
    return this.isMyTurn && this.game!.state.phase === "awaiting_roll" && !this.busy && !this.rolling;
  }
  get canConfirm(): boolean {
    return !!this.builder?.complete && !this.busy && !this.rolling;
  }
  get score(): [number, number] {
    const r = this.room;
    if (!r) return [0, 0];
    return [r.wins[this.me] ?? 0, (this.opponentId && r.wins[this.opponentId]) || 0];
  }
  /** Позиция, которую сейчас нужно показывать. */
  get displayPosition(): Position | null {
    return this.builder?.position ?? this.game?.state.position ?? null;
  }
  /** Кубики на доске и какие из них уже сыграны. */
  get diceView(): { dice: Dice; used: boolean[]; mine: boolean } | null {
    const s = this.game?.state;
    if (!s?.dice) return null;
    const list = s.dice[0] === s.dice[1] ? [s.dice[0], s.dice[0], s.dice[0], s.dice[0]] : [s.dice[0], s.dice[1]];
    const usedValues = this.builder ? this.builder.usedDice : this.previewShown.map((m) => m.die);
    const used = list.map(() => false);
    for (const d of usedValues) {
      const i = list.findIndex((v, k) => v === d && !used[k]);
      if (i >= 0) used[i] = true;
    }
    // Для дубля показываем два кубика, «износ» — по количеству сыгранных.
    if (list.length === 4) {
      const n = used.filter(Boolean).length;
      return { dice: s.dice, used: [n >= 4, n >= 2], mine: s.turn === this.myColor };
    }
    return { dice: s.dice, used, mine: s.turn === this.myColor };
  }
  /** Сколько ходов осталось при дубле (для подсказки «×3»). */
  get doubleLeft(): number | null {
    const s = this.game?.state;
    if (!s?.dice || s.dice[0] !== s.dice[1]) return null;
    const used = this.builder ? this.builder.usedDice.length : this.previewShown.length;
    return 4 - used;
  }
  sprites(): CheckerSprite[] {
    return this.layout?.sprites(this.myColor) ?? [];
  }
  /** Пункты, с которых можно ходить. */
  get sources(): Set<number> {
    return this.builder && !this.busy ? this.builder.sources() : new Set();
  }
  /** Куда можно пойти выбранной шашкой. */
  get targets(): Map<number, Move[]> {
    return this.builder && this.selected !== null ? this.builder.destinations(this.selected) : new Map();
  }

  // ───────────── запуск и подписка ─────────────

  async start() {
    try {
      this.me = await this.backend.userId();
      const snap = await this.backend.getState(this.roomId);
      this.room = snap.room;
      this.messages = snap.messages;
      this.setGame(snap.game, false);
      this.unread = Math.max(0, this.othersMessages() - readMarks.get(this.roomId));
      lastRoom.set(snap.room.status === "closed" ? null : this.roomId);
      this.unsub = this.backend.subscribe(this.roomId, (e) => this.onEvent(e));
      const onVisible = () => document.visibilityState === "visible" && void this.refresh();
      const onOnline = () => {
        this.connection = "online";
        void this.refresh();
      };
      const onOffline = () => {
        this.connection = "offline";
        this.changed();
      };
      const offConn = this.backend.onConnection?.((online) => {
        this.connection = online ? "online" : "offline";
        if (!online) this.opponentOnline = false;
        this.changed();
      });
      if (offConn) this.cleanup.push(offConn);
      document.addEventListener("visibilitychange", onVisible);
      addEventListener("online", onOnline);
      addEventListener("offline", onOffline);
      this.cleanup.push(
        () => document.removeEventListener("visibilitychange", onVisible),
        () => removeEventListener("online", onOnline),
        () => removeEventListener("offline", onOffline),
      );
    } catch (e) {
      this.fatal = e instanceof ApiError ? e.message : "Не удалось открыть комнату";
      if (e instanceof ApiError && e.code === "room_not_found") lastRoom.set(null);
    } finally {
      this.loading = false;
      this.changed();
    }
  }

  stop() {
    this.unsub?.();
    this.cleanup.forEach((f) => f());
  }

  /** Перечитать всё с сервера (после обрыва связи или возврата в приложение). */
  async refresh() {
    try {
      const snap = await this.backend.getState(this.roomId);
      this.connection = "online";
      if (!this.room || snap.room.version >= this.room.version) this.room = snap.room;
      for (const m of snap.messages) this.addMessage(m, false);
      if (snap.game) this.onGame(snap.game);
      await this.retryPending();
    } catch (e) {
      if (e instanceof ApiError && e.code === "network") this.connection = "offline";
    }
    this.changed();
  }

  private onEvent(e: RoomEvent) {
    switch (e.type) {
      case "room":
        if (!this.room || e.room.version > this.room.version) {
          this.room = e.room;
          if (e.room.status === "closed") lastRoom.set(null);
        }
        break;
      case "game":
        this.onGame(e.game);
        break;
      case "message":
        this.addMessage(e.message, true);
        break;
      case "presence": {
        const was = this.opponentOnline;
        this.opponentOnline = !!this.opponentId && e.online.includes(this.opponentId);
        if (was && !this.opponentOnline && this.game?.state.phase !== "finished") {
          this.toast("Соперник не в сети. Игра продолжится, когда он вернётся.");
        }
        break;
      }
      case "preview":
        this.onPreview(e.gameId, e.version, e.moves);
        break;
      case "reconnected":
        void this.refresh();
        return;
    }
    this.changed();
  }

  // ───────────── состояние партии ─────────────

  /** Установить партию без анимации (первая загрузка, новая партия). */
  private setGame(game: Game | null, announce: boolean) {
    this.game = game;
    this.builder = null;
    this.selected = null;
    this.previewShown = [];
    if (!game) {
      this.layout = null;
      return;
    }
    this.layout = new CheckerLayout(game.state.position);
    if (game.state.phase === "moving" && game.state.turn === this.myColor) this.makeBuilder();
    if (game.startRolls && game.version === 1) this.startRollsFor = game.id;
    if (announce) sound.turn();
  }

  private makeBuilder() {
    const s = this.game!.state;
    const graph = buildTurnGraph(s.position, s.turn, s.dice!, !s.hasMoved[s.turn], s.headRule);
    this.builder = new TurnBuilder(graph, s.position, s.turn);
  }

  /** Пришла новая версия партии (от сервера или от соперника). */
  private onGame(next: Game) {
    const prev = this.game;
    if (!prev || next.id !== prev.id) {
      if (prev && next.number < prev.number) return;
      this.setGame(next, !!prev);
      this.changed();
      return;
    }
    if (next.version <= prev.version) return;
    if (this.pending && next.version > this.pending.version) this.pending = null;
    this.game = next;
    const s = next.state;
    const me = this.myColor;
    const last = s.lastTurn;

    // Соперник завершил ход: анимируем его шаги.
    if (last && last.color !== me && next.version === prev.version + 1 && prev.state.phase === "moving") {
      this.animateOpponentTurn(prev.state.position, last.moves);
    } else if (next.version === prev.version + 1 && prev.state.phase === "awaiting_roll" && s.phase === "moving") {
      // Бросок (мой или соперника) — анимация кубиков.
      this.animateRoll(s.turn === me);
    } else if (last && !last.moves.length && next.version === prev.version + 1 && prev.state.phase === "awaiting_roll") {
      // Бросок без ходов — ход сгорел.
      this.animateRoll(false);
      this.toast(last.color === me ? "Ходов нет — ход переходит сопернику." : "У соперника нет ходов. Ваш ход.");
    } else if (!(last && last.color === me && prev.state.phase === "moving")) {
      // Пропустили несколько событий — просто показываем актуальную позицию.
      this.anim = this.anim.then(() => {
        this.previewShown = [];
        this.layout?.reset(s.position);
        this.changed();
      });
    }

    if (s.phase === "moving" && s.turn === me) {
      if (!this.builder) this.makeBuilder();
    } else {
      this.builder = null;
      this.selected = null;
    }
    if (s.phase === "awaiting_roll" && s.turn === me && prev.state.turn !== me) {
      this.anim = this.anim.then(() => sound.turn());
    }
    if (s.phase === "finished" && prev.state.phase !== "finished") {
      this.anim = this.anim.then(() => {
        if (s.winner === me) sound.win();
        this.changed();
      });
    }
    this.changed();
  }

  private animateRoll(mine: boolean) {
    this.rolling = true;
    sound.dice();
    this.anim = this.anim.then(async () => {
      await sleep(900);
      this.rolling = false;
      if (mine && this.builder && this.builder.sources().size === 1) {
        this.selected = [...this.builder.sources()][0];
      }
      this.changed();
    });
  }

  private animateOpponentTurn(from: Position, moves: Move[]) {
    const color = opponent(this.myColor);
    this.anim = this.anim.then(async () => {
      const shown = this.previewShown;
      const prefix = shown.length <= moves.length && shown.every((m, i) => sameMove(m, moves[i]));
      let rest = moves;
      if (prefix) rest = moves.slice(shown.length);
      else this.layout?.reset(from);
      this.previewShown = [];
      for (const m of rest) {
        this.layout?.move(color, m.from, m.to);
        this.lastMovedId = this.topIdAt(m.to, color);
        sound.checker();
        this.changed();
        await sleep(STEP_MS);
      }
      this.layout?.sync(this.game!.state.position);
      this.changed();
    });
  }

  /** Предпросмотр шагов соперника до подтверждения. */
  private onPreview(gameId: string, version: number, moves: Move[]) {
    const g = this.game;
    if (!g || g.id !== gameId || g.version !== version || g.state.turn === this.myColor) return;
    const color = opponent(this.myColor);
    this.anim = this.anim.then(async () => {
      if (this.game !== g) return;
      const shown = this.previewShown;
      let common = 0;
      while (common < shown.length && common < moves.length && sameMove(shown[common], moves[common])) common++;
      for (let i = shown.length - 1; i >= common; i--) {
        this.layout?.unmove(color, shown[i].from, shown[i].to);
        this.changed();
        await sleep(STEP_MS * 0.7);
      }
      for (const m of moves.slice(common)) {
        this.layout?.move(color, m.from, m.to);
        this.lastMovedId = this.topIdAt(m.to, color);
        sound.checker();
        this.changed();
        await sleep(STEP_MS);
      }
      this.previewShown = moves.slice();
      this.changed();
    });
  }

  private topIdAt(to: number, color: Color): string | null {
    const sprites = this.layout?.sprites(this.myColor) ?? [];
    const place = to === 0 ? (color === "white" ? "off-white" : "off-black") : to;
    const at = sprites.filter((s) => s.place === place);
    return at.length ? at.reduce((a, b) => (a.index > b.index ? a : b)).id : null;
  }

  // ───────────── действия игрока ─────────────

  async roll() {
    if (!this.canRoll) return;
    const g = this.game!;
    await this.run({ kind: "roll", actionId: newId(), version: g.version });
  }

  /** Нажатие на пункт доски (абсолютный номер) или на лоток (0). */
  tap(abs: number) {
    if (!this.builder || this.busy || this.rolling) return;
    const targets = this.targets;
    if (this.selected !== null && targets.has(abs)) {
      void this.step(targets.get(abs)!);
      return;
    }
    if (abs !== 0 && this.builder.sources().has(abs)) {
      this.selected = this.selected === abs ? null : abs;
      // Если ход у шашки один-единственный — делаем его сразу.
      const dest = this.targets;
      if (this.selected !== null && dest.size === 1) {
        const only = [...dest.values()][0];
        if (only.length === 1) {
          void this.step(only);
          return;
        }
      }
    } else {
      this.selected = null;
    }
    this.changed();
  }

  private async step(path: Move[]) {
    if (!this.builder?.apply(path)) return;
    const color = this.myColor;
    this.selected = null;
    this.busy = true;
    this.anim = this.anim.then(async () => {
      for (const m of path) {
        this.layout?.move(color, m.from, m.to);
        this.lastMovedId = this.topIdAt(m.to, color);
        sound.checker();
        this.changed();
        await sleep(STEP_MS * 0.8);
      }
    });
    await this.anim;
    this.busy = false;
    // Следующая шашка выделяется сама, если ходить можно только ею.
    const src = this.builder?.sources();
    if (src && src.size === 1 && !this.builder!.complete) this.selected = [...src][0];
    this.sendPreview();
    this.changed();
  }

  undo() {
    if (!this.builder?.canUndo || this.busy) return;
    const m = this.builder.undo()!;
    this.layout?.unmove(this.myColor, m.from, m.to);
    this.selected = null;
    this.sendPreview();
    this.changed();
  }

  private sendPreview() {
    const g = this.game;
    if (g && this.builder) this.backend.sendPreview(this.roomId, g.id, g.version, this.builder.moves);
  }

  async confirm() {
    if (!this.canConfirm) return;
    const g = this.game!;
    await this.run({ kind: "turn", actionId: newId(), version: g.version, moves: this.builder!.moves });
  }

  async resign() {
    const g = this.game;
    if (!g || g.state.phase === "finished") return;
    await this.run({ kind: "resign", actionId: newId(), version: g.version });
  }

  /** Выполнить действие на сервере; при обрыве — запомнить и повторить позже. */
  private async run(action: Pending) {
    this.busy = true;
    this.pending = action;
    this.changed();
    try {
      const g = this.game!;
      const res = action.kind === "roll"
        ? await this.backend.roll(g.id, action.version, action.actionId)
        : action.kind === "turn"
        ? await this.backend.submitTurn(g.id, action.version, action.actionId, action.moves)
        : await this.backend.resign(g.id, action.version, action.actionId);
      this.pending = null;
      this.busy = false;
      if (action.kind === "turn" && res.version > this.game!.version) {
        // Мой ход принят: позиция на доске уже правильная.
        this.game = res;
        this.builder = null;
        this.selected = null;
        this.layout?.sync(res.state.position);
        if (res.state.phase === "finished" && res.state.winner === this.myColor) sound.win();
      } else {
        this.onGame(res);
      }
    } catch (e) {
      this.busy = false;
      if (e instanceof ApiError && e.code === "network") {
        this.connection = "offline";
        this.toast("Нет соединения. Отправлю, как только связь вернётся.", "error");
      } else {
        this.pending = null;
        this.toast(e instanceof ApiError ? e.message : "Что-то пошло не так. Попробуйте ещё раз.", "error");
        await this.refresh();
      }
    }
    this.changed();
  }

  private async retryPending() {
    const p = this.pending;
    if (!p || this.busy || !this.game) return;
    if (this.game.version !== p.version) {
      this.pending = null; // действие уже применено (или устарело)
      return;
    }
    await this.run(p);
  }

  async rematch() {
    try {
      const snap = await this.backend.rematch(this.roomId);
      if (snap.room.version > (this.room?.version ?? 0)) this.room = snap.room;
      if (snap.game) this.onGame(snap.game);
    } catch (e) {
      this.toast(e instanceof ApiError ? e.message : "Не получилось", "error");
    }
    this.changed();
  }

  async leave() {
    try {
      await this.backend.leaveRoom(this.roomId);
    } catch {
      /* комната закроется сама */
    }
    lastRoom.set(null);
  }

  // ───────────── чат ─────────────

  private othersMessages() {
    return this.messages.filter((m) => m.senderId !== this.me).length;
  }

  private addMessage(m: ChatMessage, live: boolean) {
    if (this.messages.some((x) => x.id === m.id)) return;
    // заменить «черновик» с тем же clientMsgId
    const i = this.messages.findIndex((x) => x.clientMsgId === m.clientMsgId && x.senderId === m.senderId);
    if (i >= 0) this.messages[i] = m;
    else this.messages = [...this.messages, m].sort((a, b) => a.createdAt - b.createdAt);
    if (m.senderId !== this.me) {
      if (this.chatOpen) readMarks.set(this.roomId, this.othersMessages());
      else {
        this.unread = Math.max(0, this.othersMessages() - readMarks.get(this.roomId));
        if (live) sound.message();
      }
    }
  }

  async sendMessage(kind: MessageKind, body: string) {
    const text = body.trim();
    if (!text) return;
    const clientMsgId = newId();
    const draft: ChatMessage = {
      id: `draft-${clientMsgId}`,
      roomId: this.roomId,
      senderId: this.me,
      kind,
      body: text,
      clientMsgId,
      createdAt: Date.now(),
    };
    this.messages = [...this.messages, draft];
    this.changed();
    try {
      const saved = await this.backend.sendMessage(this.roomId, kind, text, clientMsgId);
      this.messages = this.messages.map((m) => (m.id === draft.id ? saved : m))
        .filter((m, i, all) => all.findIndex((x) => x.id === m.id) === i);
    } catch (e) {
      this.messages = this.messages.filter((m) => m.id !== draft.id);
      this.toast(e instanceof ApiError ? e.message : "Сообщение не отправлено", "error");
    }
    this.changed();
  }

  setChatOpen(open: boolean) {
    this.chatOpen = open;
    if (open) {
      readMarks.set(this.roomId, this.othersMessages());
      this.unread = 0;
    }
    this.changed();
  }

  // ───────────── уведомления ─────────────

  toast(text: string, tone: Notice["tone"] = "info") {
    const id = ++this.noticeSeq;
    this.notice = { id, text, tone };
    this.changed();
    setTimeout(() => {
      if (this.notice?.id === id) {
        this.notice = null;
        this.changed();
      }
    }, tone === "error" ? 4200 : 3200);
  }

  dismissStartRolls() {
    this.startRollsFor = null;
    this.changed();
  }
}

function sameMove(a: Move, b: Move) {
  return a.from === b.from && a.to === b.to && a.die === b.die;
}
