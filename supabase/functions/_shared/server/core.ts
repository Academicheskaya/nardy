/**
 * Игровой сервер: вся логика комнат, партий и чата.
 *
 * Не зависит от того, где хранятся данные (Store) и как доставляются события.
 * На этапе 4 этот же код работает в Supabase Edge Function с хранилищем
 * Postgres; сейчас — в браузере в тестовом режиме.
 *
 * Принципы:
 *  • игрок определяется только по userId, который даёт система авторизации;
 *  • кубики бросает только сервер;
 *  • каждое действие несёт expectedVersion (защита от одновременных ходов)
 *    и actionId (повтор того же запроса не выполняется дважды).
 */
import {
  applyRoll,
  applyTurn,
  type Color,
  type Dice,
  isValidDie,
  type Move,
  newGame,
  opponent,
  resign as resignState,
  rollDice,
  rollForFirstMove,
  RuleError,
  secureByte,
  type RandomByte,
} from "../engine/index.ts";
import {
  ApiError,
  type ChatMessage,
  type ColorChoice,
  type FirstPlayerMode,
  type HeadRule,
  type Game,
  type GameAction,
  type HistoryEntry,
  type MessageKind,
  type Room,
  type RoomSnapshot,
  type Store,
} from "./types.ts";

export const LIMITS = {
  nickname: 24,
  message: 500,
  messagesPerMinute: 20,
  waitingRoomTtlMs: 7 * 24 * 3600 * 1000,
  historySize: 30,
  messagesOnLoad: 200,
};

export interface ServerDeps {
  store: Store;
  now?: () => number;
  rand?: RandomByte;
  /** Для тестов: подставные кубики вместо случайных. */
  dice?: () => Dice;
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

export class GameServer {
  private store: Store;
  private now: () => number;
  private rand: RandomByte;
  private dice: () => Dice;

  constructor(deps: ServerDeps) {
    this.store = deps.store;
    this.now = deps.now ?? (() => Date.now());
    this.rand = deps.rand ?? secureByte;
    this.dice = deps.dice ?? (() => rollDice(this.rand));
  }

  // ───────────── идентификаторы ─────────────

  /** Случайная строка без похожих символов (0/O, 1/l/I). 22 символа ≈ 128 бит. */
  randomToken(length = 22): string {
    let s = "";
    while (s.length < length) {
      const b = this.rand();
      if (b < 224) s += ALPHABET[b % ALPHABET.length]; // 224 = 4 × 56 — без смещения
    }
    return s;
  }

  private uuid(): string {
    return uuid();
  }

  // ───────────── комнаты ─────────────

  async createRoom(
    userId: string,
    input: { nickname: string; color: ColorChoice; firstPlayer: FirstPlayerMode; headRule?: HeadRule },
  ): Promise<RoomSnapshot> {
    const nickname = cleanNickname(input.nickname);
    if (!["white", "black", "random"].includes(input.color)) throw new ApiError("bad_request", "Неверный цвет");
    if (!["roll", "host", "guest"].includes(input.firstPlayer)) {
      throw new ApiError("bad_request", "Неверный выбор первого хода");
    }
    const headRule: HeadRule = input.headRule ?? "classic";
    if (headRule !== "classic" && headRule !== "any_double") {
      throw new ApiError("bad_request", "Неверный вариант правила головы");
    }
    const t = this.now();
    const room: Room = {
      id: this.uuid(),
      inviteToken: this.randomToken(),
      status: "waiting",
      hostId: userId,
      hostName: nickname,
      guestId: null,
      guestName: null,
      hostColor: input.color,
      firstPlayerMode: input.firstPlayer,
      headRule,
      currentGameId: null,
      gameCount: 0,
      rematchVotes: [],
      wins: {},
      createdAt: t,
      updatedAt: t,
      expiresAt: t + LIMITS.waitingRoomTtlMs,
      version: 1,
    };
    await this.store.insertRoom(room);
    return { room, game: null, messages: [] };
  }

  async joinRoom(userId: string, token: string, nicknameRaw: string): Promise<RoomSnapshot> {
    if (typeof token !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(token)) {
      throw new ApiError("room_not_found", "Приглашение не найдено. Проверьте ссылку.");
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const room = await this.store.getRoomByToken(token);
      if (!room) throw new ApiError("room_not_found", "Приглашение не найдено. Проверьте ссылку.");
      if (room.hostId === userId || room.guestId === userId) return this.snapshot(room);
      if (room.status === "closed") {
        throw new ApiError("room_closed", "Эта игра уже завершена. Создайте новую.");
      }
      if (room.guestId) throw new ApiError("room_full", "В этой комнате уже играют двое.");
      if (room.expiresAt < this.now()) {
        throw new ApiError("room_expired", "Приглашение устарело. Попросите прислать новое.");
      }
      const nickname = cleanNickname(nicknameRaw);
      const game = this.makeGame(room, userId, 1, null);
      const next: Room = {
        ...room,
        guestId: userId,
        guestName: nickname,
        status: "active",
        currentGameId: game.id,
        gameCount: 1,
        updatedAt: this.now(),
        version: room.version + 1,
      };
      if (await this.store.updateRoom(next, room.version)) {
        await this.store.insertGame(game);
        return { room: next, game, messages: await this.store.listMessages(room.id, LIMITS.messagesOnLoad) };
      }
      // кто-то успел изменить комнату одновременно — перечитываем
    }
    throw new ApiError("version_conflict", "Не удалось подключиться, попробуйте ещё раз.");
  }

  async getState(userId: string, roomId: string): Promise<RoomSnapshot> {
    const room = await this.memberRoom(userId, roomId);
    return this.snapshot(room);
  }

  async leaveRoom(userId: string, roomId: string): Promise<Room> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const room = await this.memberRoom(userId, roomId);
      if (room.status === "closed") return room;
      const next: Room = { ...room, status: "closed", updatedAt: this.now(), version: room.version + 1 };
      if (await this.store.updateRoom(next, room.version)) return next;
    }
    throw new ApiError("version_conflict", "Повторите попытку.");
  }

  /** «Сыграть ещё»: когда оба проголосовали — новая партия, цвета меняются. */
  async rematch(userId: string, roomId: string): Promise<RoomSnapshot> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const room = await this.memberRoom(userId, roomId);
      if (room.status !== "active" || !room.guestId) throw new ApiError("room_closed", "Соперник покинул комнату.");
      const current = room.currentGameId ? await this.store.getGame(room.currentGameId) : null;
      if (!current || current.state.phase !== "finished") {
        throw new ApiError("game_in_progress", "Партия ещё не закончена.");
      }
      const votes = room.rematchVotes.includes(userId) ? room.rematchVotes : [...room.rematchVotes, userId];
      let next: Room = { ...room, rematchVotes: votes, updatedAt: this.now(), version: room.version + 1 };
      let game: Game | null = null;
      if (votes.includes(room.hostId) && votes.includes(room.guestId)) {
        // Цвета меняются; начинает тот, кто в прошлой партии играл чёрными.
        game = this.makeGame(room, room.guestId, room.gameCount + 1, current);
        next = { ...next, rematchVotes: [], currentGameId: game.id, gameCount: room.gameCount + 1 };
      }
      if (await this.store.updateRoom(next, room.version)) {
        if (game) await this.store.insertGame(game);
        return this.snapshot(next);
      }
    }
    throw new ApiError("version_conflict", "Повторите попытку.");
  }

  private makeGame(room: Room, guestId: string, number: number, previous: Game | null): Game {
    let whiteId: string, blackId: string;
    let firstPlayer: Color;
    let startRolls: Game["startRolls"] = null;
    if (previous) {
      whiteId = previous.blackId;
      blackId = previous.whiteId;
      firstPlayer = "white"; // прошлый «чёрный» теперь белый и начинает
    } else {
      const hostColor: Color = room.hostColor === "random"
        ? (this.rand() & 1 ? "white" : "black")
        : room.hostColor;
      whiteId = hostColor === "white" ? room.hostId : guestId;
      blackId = hostColor === "white" ? guestId : room.hostId;
      if (room.firstPlayerMode === "roll") {
        const r = rollForFirstMove(this.rand);
        startRolls = r.rolls;
        firstPlayer = r.firstPlayer;
      } else {
        const starterId = room.firstPlayerMode === "host" ? room.hostId : guestId;
        firstPlayer = starterId === whiteId ? "white" : "black";
      }
    }
    return {
      id: this.uuid(),
      roomId: room.id,
      number,
      whiteId,
      blackId,
      state: newGame(firstPlayer, room.headRule ?? "classic"),
      version: 1,
      startRolls,
      createdAt: this.now(),
      finishedAt: null,
    };
  }

  // ───────────── ходы ─────────────

  async roll(userId: string, gameId: string, expectedVersion: number, actionId: string): Promise<Game> {
    return this.gameAction(userId, gameId, expectedVersion, actionId, "roll", undefined, (game, color) => {
      // Сначала проверяем право на бросок, и только потом бросаем.
      if (game.state.phase === "finished") throw new RuleError("game_finished", "Партия уже закончена");
      if (game.state.turn !== color) throw new RuleError("not_your_turn", "Сейчас ход соперника");
      if (game.state.phase !== "awaiting_roll") throw new RuleError("already_rolled", "Кубики уже брошены");
      const dice = this.dice();
      return { state: applyRoll(game.state, color, dice).state, payload: { dice } };
    });
  }

  async submitTurn(
    userId: string,
    gameId: string,
    expectedVersion: number,
    actionId: string,
    movesRaw: unknown,
  ): Promise<Game> {
    const moves = parseMoves(movesRaw);
    return this.gameAction(userId, gameId, expectedVersion, actionId, "turn", moves, (game, color) => ({
      state: applyTurn(game.state, color, moves),
      payload: { moves },
    }));
  }

  async resign(userId: string, gameId: string, expectedVersion: number, actionId: string): Promise<Game> {
    return this.gameAction(userId, gameId, expectedVersion, actionId, "resign", undefined, (game, color) => ({
      state: resignState(game.state, color),
      payload: {},
    }));
  }

  private async gameAction(
    userId: string,
    gameId: string,
    expectedVersion: number,
    actionId: string,
    kind: GameAction["kind"],
    _input: unknown,
    apply: (game: Game, color: Color) => { state: Game["state"]; payload: unknown },
  ): Promise<Game> {
    if (typeof actionId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(actionId)) {
      throw new ApiError("bad_request", "Неверный идентификатор действия");
    }
    if (!Number.isInteger(expectedVersion)) throw new ApiError("bad_request", "Неверная версия");
    const game = await this.store.getGame(gameId);
    if (!game) throw new ApiError("game_not_found", "Партия не найдена");
    const color: Color | null = game.whiteId === userId ? "white" : game.blackId === userId ? "black" : null;
    if (!color) throw new ApiError("forbidden", "Вы не участвуете в этой партии");

    // Повтор уже выполненного запроса — возвращаем актуальное состояние, ничего не меняя.
    const done = await this.store.findAction(gameId, actionId);
    if (done) {
      if (done.playerId !== userId) throw new ApiError("forbidden", "Чужое действие");
      return game;
    }
    if (game.version !== expectedVersion) {
      throw new ApiError("version_conflict", "Позиция изменилась — обновляю.");
    }
    let result;
    try {
      result = apply(game, color);
    } catch (e) {
      if (e instanceof RuleError) throw new ApiError(e.code, e.message);
      throw e;
    }
    const next: Game = {
      ...game,
      state: result.state,
      version: game.version + 1,
      finishedAt: result.state.phase === "finished" ? this.now() : null,
    };
    const action: GameAction = {
      gameId,
      actionId,
      playerId: userId,
      version: next.version,
      kind,
      payload: result.payload,
      createdAt: this.now(),
    };
    if (!(await this.store.commitGame(next, expectedVersion, action))) {
      throw new ApiError("version_conflict", "Позиция изменилась — обновляю.");
    }
    if (next.state.phase === "finished" && game.state.phase !== "finished") {
      await this.recordWin(next);
    }
    return next;
  }

  private async recordWin(game: Game) {
    const winnerId = game.state.winner === "white" ? game.whiteId : game.blackId;
    for (let attempt = 0; attempt < 5; attempt++) {
      const room = await this.store.getRoom(game.roomId);
      if (!room) return;
      const wins = { ...room.wins, [winnerId]: (room.wins[winnerId] ?? 0) + 1 };
      const next = { ...room, wins, rematchVotes: [], updatedAt: this.now(), version: room.version + 1 };
      if (await this.store.updateRoom(next, room.version)) return;
    }
  }

  // ───────────── чат ─────────────

  async sendMessage(
    userId: string,
    roomId: string,
    kind: MessageKind,
    bodyRaw: string,
    clientMsgId: string,
  ): Promise<ChatMessage> {
    const room = await this.memberRoom(userId, roomId);
    if (!room.guestId) throw new ApiError("no_opponent", "Соперник ещё не подключился.");
    if (!["text", "quick", "emoji"].includes(kind)) throw new ApiError("bad_request", "Неверный тип сообщения");
    if (typeof clientMsgId !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(clientMsgId)) {
      throw new ApiError("bad_request", "Неверный идентификатор сообщения");
    }
    const body = typeof bodyRaw === "string" ? bodyRaw.trim().replace(/\s+\n/g, "\n") : "";
    if (!body) throw new ApiError("empty_message", "Пустое сообщение");
    if ([...body].length > LIMITS.message) throw new ApiError("message_too_long", "Сообщение длиннее 500 символов");
    const recent = await this.store.countMessagesSince(roomId, userId, this.now() - 60_000);
    if (recent >= LIMITS.messagesPerMinute) {
      throw new ApiError("rate_limited", "Слишком много сообщений. Подождите минуту.");
    }
    return this.store.insertMessage({
      id: this.uuid(),
      roomId,
      senderId: userId,
      kind,
      body,
      clientMsgId,
      createdAt: this.now(),
    });
  }

  // ───────────── история ─────────────

  async history(userId: string): Promise<HistoryEntry[]> {
    const rows = await this.store.listFinishedGames(userId, LIMITS.historySize);
    return rows.map(({ game, room }) => {
      const myColor: Color = game.whiteId === userId ? "white" : "black";
      const opponentName = room.hostId === userId ? room.guestName ?? "Соперник" : room.hostName;
      return {
        gameId: game.id,
        roomId: room.id,
        finishedAt: game.finishedAt ?? game.createdAt,
        opponentName,
        myColor,
        won: game.state.winner === myColor,
        points: game.state.resultPoints,
      };
    });
  }

  // ───────────── служебное ─────────────

  private async memberRoom(userId: string, roomId: string): Promise<Room> {
    const room = typeof roomId === "string" ? await this.store.getRoom(roomId) : null;
    if (!room || (room.hostId !== userId && room.guestId !== userId)) {
      throw new ApiError("room_not_found", "Комната не найдена");
    }
    return room;
  }

  private async snapshot(room: Room): Promise<RoomSnapshot> {
    const game = room.currentGameId ? await this.store.getGame(room.currentGameId) : null;
    return { room, game, messages: await this.store.listMessages(room.id, LIMITS.messagesOnLoad) };
  }
}

export function cleanNickname(raw: unknown): string {
  const s = typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f]/g, "").trim() : "";
  if (!s) throw new ApiError("bad_nickname", "Введите имя");
  return [...s].slice(0, LIMITS.nickname).join("");
}

function parseMoves(raw: unknown): Move[] {
  if (!Array.isArray(raw) || raw.length > 4) throw new ApiError("bad_moves", "Неверный ход");
  return raw.map((m) => {
    const o = m as Record<string, unknown>;
    const from = o?.from, to = o?.to, die = o?.die;
    if (
      typeof from !== "number" || !Number.isInteger(from) || from < 1 || from > 24 ||
      typeof to !== "number" || !Number.isInteger(to) || to < 0 || to > 24 ||
      !isValidDie(die)
    ) throw new ApiError("bad_moves", "Неверный ход");
    return { from, to, die: die as number };
  });
}

/** UUID v4; запасной вариант — для старых браузеров без crypto.randomUUID. */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Цвет игрока в партии (или null, если не участвует). */
export function colorOf(game: Game, userId: string): Color | null {
  return game.whiteId === userId ? "white" : game.blackId === userId ? "black" : null;
}

export { opponent };
