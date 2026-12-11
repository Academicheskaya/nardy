/**
 * Хранилище в Postgres (Supabase). Реализует тот же интерфейс Store, что и
 * хранилище в памяти, поэтому GameServer работает с ним без изменений.
 *
 * Db — минимальная обёртка над драйвером: на сервере это библиотека
 * «postgres», в автотестах — PGlite (настоящий Postgres в WebAssembly).
 * Во всех запросах типы параметров указаны явно ($1::uuid и т. п.),
 * чтобы оба драйвера понимали их одинаково.
 */
import type { ChatMessage, Game, GameAction, Room, Store } from "./types.ts";

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

interface MessageRow {
  id: string;
  room_id: string;
  sender_id: string;
  kind: ChatMessage["kind"];
  body: string;
  client_msg_id: string;
  created_ms: number | string;
}

const MESSAGE_COLUMNS =
  "id::text as id, room_id::text as room_id, sender_id::text as sender_id, kind, body, client_msg_id, " +
  "(extract(epoch from created_at) * 1000)::float8 as created_ms";

const toMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  roomId: r.room_id,
  senderId: r.sender_id,
  kind: r.kind,
  body: r.body,
  clientMsgId: r.client_msg_id,
  createdAt: Math.round(Number(r.created_ms)),
});

/** jsonb может прийти объектом или строкой — в зависимости от драйвера. */
const json = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

export class PostgresStore implements Store {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
  }

  async getRoom(id: string): Promise<Room | null> {
    if (!isUuid(id)) return null;
    const rows = await this.db.query<{ data: unknown }>("select data from public.rooms where id = $1::uuid", [id]);
    return rows[0] ? json<Room>(rows[0].data) : null;
  }

  async getRoomByToken(token: string): Promise<Room | null> {
    const rows = await this.db.query<{ data: unknown }>("select data from public.rooms where invite_token = $1::text", [token]);
    return rows[0] ? json<Room>(rows[0].data) : null;
  }

  async insertRoom(room: Room): Promise<void> {
    await this.db.query(
      `insert into public.rooms (id, invite_token, host_id, guest_id, status, version, data, created_at, updated_at, expires_at)
       values ($1::uuid, $2::text, $3::uuid, $4::uuid, $5::text, $6::int, $7::jsonb,
               to_timestamp($8::float8 / 1000), to_timestamp($9::float8 / 1000), to_timestamp($10::float8 / 1000))`,
      [room.id, room.inviteToken, room.hostId, room.guestId, room.status, room.version, JSON.stringify(room),
        room.createdAt, room.updatedAt, room.expiresAt],
    );
  }

  async updateRoom(room: Room, expectedVersion: number): Promise<boolean> {
    const rows = await this.db.query(
      `update public.rooms
          set guest_id = $2::uuid, status = $3::text, version = $4::int, data = $5::jsonb,
              updated_at = to_timestamp($6::float8 / 1000)
        where id = $1::uuid and version = $7::int
        returning id`,
      [room.id, room.guestId, room.status, room.version, JSON.stringify(room), room.updatedAt, expectedVersion],
    );
    return rows.length === 1;
  }

  async getGame(id: string): Promise<Game | null> {
    if (!isUuid(id)) return null;
    const rows = await this.db.query<{ data: unknown }>("select data from public.games where id = $1::uuid", [id]);
    return rows[0] ? json<Game>(rows[0].data) : null;
  }

  async insertGame(game: Game): Promise<void> {
    await this.db.query(
      `insert into public.games (id, room_id, white_id, black_id, version, finished_at, data, created_at)
       values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::int,
               case when $6::float8 is null then null else to_timestamp($6::float8 / 1000) end,
               $7::jsonb, to_timestamp($8::float8 / 1000))`,
      [game.id, game.roomId, game.whiteId, game.blackId, game.version, game.finishedAt, JSON.stringify(game), game.createdAt],
    );
  }

  async commitGame(game: Game, expectedVersion: number, action: GameAction): Promise<boolean> {
    const rows = await this.db.query<{ ok: boolean }>(
      `select public.commit_game(
         $1::uuid, $2::int, $3::int,
         case when $4::float8 is null then null else to_timestamp($4::float8 / 1000) end,
         $5::jsonb, $6::text, $7::uuid, $8::text, $9::jsonb) as ok`,
      [game.id, expectedVersion, game.version, game.finishedAt, JSON.stringify(game), action.actionId, action.playerId,
        action.kind, JSON.stringify(action.payload ?? null)],
    );
    return rows[0]?.ok === true;
  }

  async findAction(gameId: string, actionId: string): Promise<GameAction | null> {
    if (!isUuid(gameId)) return null;
    const rows = await this.db.query<{
      action_id: string;
      player_id: string;
      version: number;
      kind: GameAction["kind"];
      payload: unknown;
      created_ms: number | string;
    }>(
      `select action_id, player_id::text as player_id, version, kind, payload,
              (extract(epoch from created_at) * 1000)::float8 as created_ms
         from public.game_actions where game_id = $1::uuid and action_id = $2::text`,
      [gameId, actionId],
    );
    const r = rows[0];
    return r
      ? {
        gameId,
        actionId: r.action_id,
        playerId: r.player_id,
        version: r.version,
        kind: r.kind,
        payload: json(r.payload),
        createdAt: Math.round(Number(r.created_ms)),
      }
      : null;
  }

  async insertMessage(m: ChatMessage): Promise<ChatMessage> {
    const inserted = await this.db.query<MessageRow>(
      `insert into public.messages (id, room_id, sender_id, kind, body, client_msg_id, created_at)
       values ($1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::text, to_timestamp($7::float8 / 1000))
       on conflict (room_id, sender_id, client_msg_id) do nothing
       returning ${MESSAGE_COLUMNS}`,
      [m.id, m.roomId, m.senderId, m.kind, m.body, m.clientMsgId, m.createdAt],
    );
    if (inserted[0]) return toMessage(inserted[0]);
    const existing = await this.db.query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from public.messages
        where room_id = $1::uuid and sender_id = $2::uuid and client_msg_id = $3::text`,
      [m.roomId, m.senderId, m.clientMsgId],
    );
    return toMessage(existing[0]);
  }

  async listMessages(roomId: string, limit: number): Promise<ChatMessage[]> {
    if (!isUuid(roomId)) return [];
    const rows = await this.db.query<MessageRow>(
      `select ${MESSAGE_COLUMNS} from public.messages
        where room_id = $1::uuid order by created_at desc, id desc limit $2::int`,
      [roomId, limit],
    );
    return rows.map(toMessage).reverse();
  }

  async countMessagesSince(roomId: string, senderId: string, since: number): Promise<number> {
    const rows = await this.db.query<{ n: number | string }>(
      `select count(*)::int as n from public.messages
        where room_id = $1::uuid and sender_id = $2::uuid and created_at >= to_timestamp($3::float8 / 1000)`,
      [roomId, senderId, since],
    );
    return Number(rows[0]?.n ?? 0);
  }

  async listFinishedGames(playerId: string, limit: number): Promise<Array<{ game: Game; room: Room }>> {
    if (!isUuid(playerId)) return [];
    const rows = await this.db.query<{ game: unknown; room: unknown }>(
      `select g.data as game, r.data as room
         from public.games g join public.rooms r on r.id = g.room_id
        where (g.white_id = $1::uuid or g.black_id = $1::uuid) and g.finished_at is not null
        order by g.finished_at desc limit $2::int`,
      [playerId, limit],
    );
    return rows.map((r) => ({ game: json<Game>(r.game), room: json<Room>(r.room) }));
  }
}
