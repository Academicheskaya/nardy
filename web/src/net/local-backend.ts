/**
 * Тестовый режим (этап 3): «сервер» работает прямо в браузере.
 *
 * • Данные лежат в localStorage — общем для всех вкладок этого браузера.
 * • Идентификатор игрока хранится в sessionStorage — у каждой вкладки свой.
 *   Поэтому две вкладки = два разных игрока, как два телефона.
 * • События (ход, чат, «в сети») вкладки пересылают друг другу через
 *   BroadcastChannel.
 * • Игровая логика — ТОТ ЖЕ GameServer, что будет работать на настоящем сервере.
 *
 * Можно «выключить сеть» (кнопка в меню игры) и проверить переподключение.
 */
import { type Move } from "../../../supabase/functions/_shared/engine/index.ts";
import { GameServer, uuid } from "../../../supabase/functions/_shared/server/core.ts";
import { emptyData, type MemoryData, MemoryStore } from "../../../supabase/functions/_shared/server/memory-store.ts";
import { ApiError, type Backend, type RoomEvent } from "./protocol.ts";
import type { Game, Room } from "./protocol.ts";

const DB_KEY = "nardy.local.db";
const USER_KEY = "nardy.local.user";
const CHANNEL = "nardy-local";
const HEARTBEAT_MS = 1500;
const OFFLINE_AFTER_MS = 4500;
const LATENCY_MS = 90;

type Wire =
  | { kind: "event"; roomId: string; event: RoomEvent; from: string }
  | { kind: "hb"; roomId: string; userId: string }
  | { kind: "bye"; roomId: string; userId: string };

function safeGet(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}
function safeSet(storage: () => Storage, key: string, value: string) {
  try {
    storage().setItem(key, value);
  } catch {
    /* хранилище недоступно — работаем в памяти */
  }
}

export class LocalBackend implements Backend {
  readonly kind = "local" as const;
  private memoryDb: MemoryData = emptyData();
  private me: string;
  private channel: BroadcastChannel | null = null;
  private listeners = new Map<string, Set<(e: RoomEvent) => void>>();
  private offline = false;
  private offlineListeners = new Set<(off: boolean) => void>();

  constructor() {
    let id = safeGet(() => sessionStorage, USER_KEY);
    if (!id) {
      id = uuid();
      safeSet(() => sessionStorage, USER_KEY, id);
    }
    this.me = id;
    try {
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = (e) => this.onWire(e.data as Wire);
    } catch {
      this.channel = null;
    }
  }

  // ───── «сеть» ─────

  isOffline() {
    return this.offline;
  }
  onConnection(cb: (online: boolean) => void) {
    const fn = (off: boolean) => cb(!off);
    this.offlineListeners.add(fn);
    return () => {
      this.offlineListeners.delete(fn);
    };
  }
  /** Имитация пропажи интернета в тестовом режиме. */
  setOffline(off: boolean) {
    if (this.offline === off) return;
    this.offline = off;
    this.offlineListeners.forEach((cb) => cb(off));
    if (!off) {
      for (const [roomId, set] of this.listeners) {
        this.post({ kind: "hb", roomId, userId: this.me });
        set.forEach((cb) => cb({ type: "reconnected" }));
      }
    } else {
      for (const roomId of this.listeners.keys()) this.post({ kind: "bye", roomId, userId: this.me }, true);
    }
  }

  private post(w: Wire, force = false) {
    if (this.offline && !force) return;
    this.channel?.postMessage(w);
  }

  // ───── вызов «сервера» ─────

  private async call<T>(fn: (server: GameServer) => Promise<T>, events: (r: T) => Array<[string, RoomEvent]>) {
    await new Promise((r) => setTimeout(r, LATENCY_MS));
    if (this.offline) throw new ApiError("network", "Нет соединения с сервером");
    const run = async () => {
      const raw = safeGet(() => localStorage, DB_KEY);
      const data: MemoryData = raw ? JSON.parse(raw) : this.memoryDb;
      const store = new MemoryStore(data);
      const result = await fn(new GameServer({ store }));
      this.memoryDb = store.data;
      safeSet(() => localStorage, DB_KEY, JSON.stringify(store.data));
      return result;
    };
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    const result: T = locks ? await locks.request("nardy-local-db", run) : await run();
    for (const [roomId, event] of events(result)) this.publish(roomId, event);
    return result;
  }

  private publish(roomId: string, event: RoomEvent) {
    this.post({ kind: "event", roomId, event, from: this.me });
    this.deliver(roomId, event);
  }

  private deliver(roomId: string, event: RoomEvent) {
    if (this.offline) return;
    // Как защита строк в базе: чужие события не доставляются.
    if (event.type === "room" && event.room.hostId !== this.me && event.room.guestId !== this.me) return;
    if (event.type === "game" && event.game.whiteId !== this.me && event.game.blackId !== this.me) return;
    this.listeners.get(roomId)?.forEach((cb) => cb(event));
  }

  // ───── присутствие ─────

  private seen = new Map<string, Map<string, number>>(); // roomId → userId → время
  private lastOnline = new Map<string, string>();

  private onWire(w: Wire) {
    if (this.offline) return;
    if (w.kind === "event") {
      if (w.event.type === "preview" && w.event.playerId === this.me) return;
      this.deliver(w.roomId, w.event);
    } else if (w.kind === "hb") {
      if (!this.listeners.has(w.roomId)) return;
      const room = this.seen.get(w.roomId) ?? new Map();
      room.set(w.userId, Date.now());
      this.seen.set(w.roomId, room);
      this.emitPresence(w.roomId);
    } else if (w.kind === "bye") {
      this.seen.get(w.roomId)?.delete(w.userId);
      this.emitPresence(w.roomId);
    }
  }

  private emitPresence(roomId: string) {
    const now = Date.now();
    const online = [this.me];
    for (const [id, t] of this.seen.get(roomId) ?? []) if (now - t < OFFLINE_AFTER_MS && id !== this.me) online.push(id);
    const key = online.slice().sort().join(",");
    if (this.lastOnline.get(roomId) === key) return;
    this.lastOnline.set(roomId, key);
    this.listeners.get(roomId)?.forEach((cb) => cb({ type: "presence", online }));
  }

  // ───── Backend ─────

  async userId() {
    return this.me;
  }

  inviteUrl(token: string) {
    const base = location.href.split("#")[0];
    return `${base}#/join/${token}`;
  }

  createRoom(input: Parameters<Backend["createRoom"]>[0]) {
    return this.call((s) => s.createRoom(this.me, input), (r) => [[r.room.id, { type: "room", room: r.room }]]);
  }

  joinRoom(token: string, nickname: string) {
    return this.call((s) => s.joinRoom(this.me, token, nickname), (r) => {
      const ev: Array<[string, RoomEvent]> = [[r.room.id, { type: "room", room: r.room }]];
      if (r.game) ev.push([r.room.id, { type: "game", game: r.game }]);
      return ev;
    });
  }

  getState(roomId: string) {
    return this.call((s) => s.getState(this.me, roomId), () => []);
  }

  async leaveRoom(roomId: string) {
    await this.call((s) => s.leaveRoom(this.me, roomId), (room: Room) => [[room.id, { type: "room", room }]]);
  }

  rematch(roomId: string) {
    return this.call((s) => s.rematch(this.me, roomId), (r) => {
      const ev: Array<[string, RoomEvent]> = [[r.room.id, { type: "room", room: r.room }]];
      if (r.game) ev.push([r.room.id, { type: "game", game: r.game }]);
      return ev;
    });
  }

  private gameEvents = (g: Game): Array<[string, RoomEvent]> => [[g.roomId, { type: "game", game: g }]];

  private async afterGame(g: Game) {
    // При завершении партии счёт комнаты меняется — разошлём и её.
    if (g.state.phase === "finished") {
      const snap = await this.call((s) => s.getState(this.me, g.roomId), () => []);
      this.publish(g.roomId, { type: "room", room: snap.room });
    }
    return g;
  }

  async roll(gameId: string, v: number, actionId: string) {
    return this.call((s) => s.roll(this.me, gameId, v, actionId), this.gameEvents);
  }

  async submitTurn(gameId: string, v: number, actionId: string, moves: Move[]) {
    return this.afterGame(await this.call((s) => s.submitTurn(this.me, gameId, v, actionId, moves), this.gameEvents));
  }

  async resign(gameId: string, v: number, actionId: string) {
    return this.afterGame(await this.call((s) => s.resign(this.me, gameId, v, actionId), this.gameEvents));
  }

  sendMessage(roomId: string, kind: "text" | "quick" | "emoji", body: string, clientMsgId: string) {
    return this.call(
      (s) => s.sendMessage(this.me, roomId, kind, body, clientMsgId),
      (m) => [[roomId, { type: "message", message: m }]],
    );
  }

  history() {
    return this.call((s) => s.history(this.me), () => []);
  }

  subscribe(roomId: string, onEvent: (e: RoomEvent) => void) {
    const set = this.listeners.get(roomId) ?? new Set();
    set.add(onEvent);
    this.listeners.set(roomId, set);
    this.lastOnline.delete(roomId);
    const beat = () => {
      this.post({ kind: "hb", roomId, userId: this.me });
      this.emitPresence(roomId);
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    const bye = () => this.post({ kind: "bye", roomId, userId: this.me });
    addEventListener("pagehide", bye);
    return () => {
      clearInterval(timer);
      removeEventListener("pagehide", bye);
      set.delete(onEvent);
      if (!set.size) {
        this.listeners.delete(roomId);
        bye();
      }
    };
  }

  sendPreview(roomId: string, gameId: string, version: number, moves: Move[]) {
    this.post({ kind: "event", roomId, from: this.me, event: { type: "preview", playerId: this.me, gameId, version, moves } });
  }
}
