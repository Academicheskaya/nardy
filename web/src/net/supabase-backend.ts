/**
 * Настоящий сервер (этап 4): Supabase.
 *
 * • Вход — анонимный: при первом запуске телефон получает постоянный
 *   случайный id игрока (хранится в браузере), без e-mail и телефона.
 * • Все действия — вызовы серверной функции «game», которая проверяет их
 *   тем же движком правил.
 * • События в реальном времени — приватный канал «room:<id>»:
 *     – изменения партии, комнаты и новые сообщения (из базы, с защитой строк);
 *     – «в сети» (Presence);
 *     – предпросмотр неподтверждённых шагов соперника (Broadcast).
 */
import {
  createClient,
  FunctionsFetchError,
  FunctionsHttpError,
  FunctionsRelayError,
  type RealtimeChannel,
  type SupabaseClient,
} from "@supabase/supabase-js";
import type { Move } from "../../../supabase/functions/_shared/engine/index.ts";
import {
  ApiError,
  type Backend,
  type ChatMessage,
  type Game,
  type HistoryEntry,
  type Room,
  type RoomEvent,
  type RoomSnapshot,
} from "./protocol.ts";

interface MessageRow {
  id: string;
  room_id: string;
  sender_id: string;
  kind: ChatMessage["kind"];
  body: string;
  client_msg_id: string;
  created_at: string;
}

const rowToMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  roomId: r.room_id,
  senderId: r.sender_id,
  kind: r.kind,
  body: r.body,
  clientMsgId: r.client_msg_id,
  createdAt: Date.parse(r.created_at) || Date.now(),
});

export class SupabaseBackend implements Backend {
  readonly kind = "supabase" as const;
  private client: SupabaseClient;
  private me: Promise<string> | null = null;
  private channels = new Map<string, RealtimeChannel>();
  private connectionListeners = new Set<(online: boolean) => void>();

  constructor(url: string, key: string) {
    this.client = createClient(url, key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: "nardy.auth" },
      realtime: { params: { eventsPerSecond: 20 } },
    });
  }

  // ───── вход ─────

  userId(): Promise<string> {
    this.me ??= (async () => {
      const { data } = await this.client.auth.getSession();
      if (data.session) return data.session.user.id;
      const res = await this.client.auth.signInAnonymously();
      if (res.error || !res.data.user) {
        const text = res.error?.message ?? "";
        if (/anonymous/i.test(text) && /disabled/i.test(text)) {
          throw new ApiError("auth_disabled", "Сервер не настроен: включите анонимный вход в Supabase.");
        }
        if (/fetch|network/i.test(text)) throw new ApiError("network", "Нет соединения с сервером");
        throw new ApiError("auth", "Не удалось войти. Попробуйте ещё раз.");
      }
      return res.data.user.id;
    })().catch((e) => {
      this.me = null;
      throw e;
    });
    return this.me;
  }

  // ───── вызов серверной функции ─────

  private async call<T>(action: string, params: Record<string, unknown> = {}, retried = false): Promise<T> {
    await this.userId();
    const { data, error } = await this.client.functions.invoke("game", { body: { action, ...params } });
    if (error) {
      if (error instanceof FunctionsHttpError) {
        const status = error.context?.status;
        let body: { error?: { code: string; message: string } } = {};
        try {
          body = await error.context.json();
        } catch {
          /* не JSON */
        }
        if (status === 401 && !retried) {
          // токен устарел — обновляем и пробуем ещё раз
          await this.client.auth.refreshSession().catch(() => {});
          return this.call<T>(action, params, true);
        }
        if (body.error) throw new ApiError(body.error.code, body.error.message);
        throw new ApiError("server", "Ошибка сервера. Попробуйте ещё раз.");
      }
      if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
        this.setOnline(false);
        throw new ApiError("network", "Нет соединения с сервером");
      }
      throw new ApiError("server", "Ошибка сервера. Попробуйте ещё раз.");
    }
    const body = data as { ok?: T; error?: { code: string; message: string } };
    if (body?.error) throw new ApiError(body.error.code, body.error.message);
    this.setOnline(true);
    return body.ok as T;
  }

  createRoom(input: Parameters<Backend["createRoom"]>[0]) {
    return this.call<RoomSnapshot>("create_room", input);
  }
  joinRoom(token: string, nickname: string) {
    return this.call<RoomSnapshot>("join_room", { token, nickname });
  }
  getState(roomId: string) {
    return this.call<RoomSnapshot>("get_state", { roomId });
  }
  async leaveRoom(roomId: string) {
    await this.call<Room>("leave_room", { roomId });
  }
  rematch(roomId: string) {
    return this.call<RoomSnapshot>("rematch", { roomId });
  }
  roll(gameId: string, expectedVersion: number, actionId: string) {
    return this.call<Game>("roll", { gameId, expectedVersion, actionId });
  }
  submitTurn(gameId: string, expectedVersion: number, actionId: string, moves: Move[]) {
    return this.call<Game>("submit_turn", { gameId, expectedVersion, actionId, moves });
  }
  resign(gameId: string, expectedVersion: number, actionId: string) {
    return this.call<Game>("resign", { gameId, expectedVersion, actionId });
  }
  sendMessage(roomId: string, kind: ChatMessage["kind"], body: string, clientMsgId: string) {
    return this.call<ChatMessage>("send_message", { roomId, kind, body, clientMsgId });
  }
  history() {
    return this.call<HistoryEntry[]>("history");
  }

  inviteUrl(token: string) {
    return `${location.origin}${location.pathname}#/join/${token}`;
  }

  // ───── связь ─────

  private online = true;
  private setOnline(v: boolean) {
    if (this.online === v) return;
    this.online = v;
    this.connectionListeners.forEach((cb) => cb(v));
  }
  onConnection(cb: (online: boolean) => void) {
    this.connectionListeners.add(cb);
    return () => {
      this.connectionListeners.delete(cb);
    };
  }

  // ───── реальное время ─────

  subscribe(roomId: string, onEvent: (e: RoomEvent) => void) {
    let closed = false;
    let wasDown = false;
    let subscribed = false;
    let channel: RealtimeChannel | null = null;

    // Страховка: пока канал не подключён, раз в 5 секунд просим экран
    // перечитать состояние — игра продолжается даже без реального времени.
    const fallback = setInterval(() => {
      if (!closed && !subscribed) onEvent({ type: "reconnected" });
    }, 5000);

    void (async () => {
      const me = await this.userId().catch(() => null);
      if (!me || closed) return;
      const { data } = await this.client.auth.getSession();
      await this.client.realtime.setAuth(data.session?.access_token ?? null);
      if (closed) return;

      channel = this.client.channel(`room:${roomId}`, {
        config: { private: true, presence: { key: me }, broadcast: { self: false } },
      });
      this.channels.set(roomId, channel);

      channel
        .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `room_id=eq.${roomId}` }, (p) => {
          const row = p.new as { data?: Game };
          if (row?.data) onEvent({ type: "game", game: row.data });
        })
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "rooms", filter: `id=eq.${roomId}` }, (p) => {
          const row = p.new as { data?: Room };
          if (row?.data) onEvent({ type: "room", room: row.data });
        })
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: `room_id=eq.${roomId}` }, (p) => {
          onEvent({ type: "message", message: rowToMessage(p.new as MessageRow) });
        })
        .on("presence", { event: "sync" }, () => {
          onEvent({ type: "presence", online: Object.keys(channel!.presenceState()) });
        })
        .on("broadcast", { event: "preview" }, ({ payload }) => {
          const p = payload as { playerId: string; gameId: string; version: number; moves: Move[] };
          if (p && p.playerId !== me) onEvent({ type: "preview", ...p });
        })
        .subscribe(async (status) => {
          if (status === "SUBSCRIBED") {
            subscribed = true;
            this.setOnline(true);
            await channel?.track({ at: Date.now() });
            if (wasDown) {
              wasDown = false;
              onEvent({ type: "reconnected" });
            }
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            subscribed = false;
            if (!closed) wasDown = true;
          }
        });
    })();

    return () => {
      closed = true;
      clearInterval(fallback);
      this.channels.delete(roomId);
      if (channel) void this.client.removeChannel(channel);
    };
  }

  sendPreview(roomId: string, gameId: string, version: number, moves: Move[]) {
    const channel = this.channels.get(roomId);
    if (!channel) return;
    void this.userId().then((playerId) =>
      channel.send({ type: "broadcast", event: "preview", payload: { playerId, gameId, version, moves } })
    );
  }
}
