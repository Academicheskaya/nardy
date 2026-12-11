/**
 * Протокол между приложением и сервером.
 *
 * Интерфейс Backend реализуют:
 *  • LocalBackend — тестовый режим этапа 3: «сервер» работает в браузере,
 *    вкладки обмениваются событиями (две вкладки = два телефона);
 *  • SupabaseBackend — этап 4: настоящий сервер.
 * Экранам всё равно, какой из них подключён.
 */
import type { Move } from "../../../supabase/functions/_shared/engine/index.ts";
import type {
  ChatMessage,
  ColorChoice,
  FirstPlayerMode,
  Game,
  HeadRule,
  HistoryEntry,
  MessageKind,
  Room,
  RoomSnapshot,
} from "../../../supabase/functions/_shared/server/types.ts";

export { ApiError } from "../../../supabase/functions/_shared/server/types.ts";
export type { ChatMessage, ColorChoice, FirstPlayerMode, Game, HeadRule, HistoryEntry, MessageKind, Room, RoomSnapshot };

/** События, которые приходят по каналу комнаты в реальном времени. */
export type RoomEvent =
  | { type: "room"; room: Room }
  | { type: "game"; game: Game }
  | { type: "message"; message: ChatMessage }
  /** Кто сейчас в сети (идентификаторы игроков). */
  | { type: "presence"; online: string[] }
  /** Неподтверждённые шаги соперника — чтобы видеть его ход сразу. */
  | { type: "preview"; playerId: string; gameId: string; version: number; moves: Move[] }
  /** Канал переподключился после обрыва — нужно перечитать состояние. */
  | { type: "reconnected" };

export interface Backend {
  /** Тестовый режим показывает подсказку про вторую вкладку. */
  readonly kind: "local" | "supabase";
  /** Идентификатор текущего игрока (создаётся при первом запуске). */
  userId(): Promise<string>;

  createRoom(
    input: { nickname: string; color: ColorChoice; firstPlayer: FirstPlayerMode; headRule?: HeadRule },
  ): Promise<RoomSnapshot>;
  joinRoom(token: string, nickname: string): Promise<RoomSnapshot>;
  getState(roomId: string): Promise<RoomSnapshot>;
  leaveRoom(roomId: string): Promise<void>;
  rematch(roomId: string): Promise<RoomSnapshot>;

  roll(gameId: string, expectedVersion: number, actionId: string): Promise<Game>;
  submitTurn(gameId: string, expectedVersion: number, actionId: string, moves: Move[]): Promise<Game>;
  resign(gameId: string, expectedVersion: number, actionId: string): Promise<Game>;

  sendMessage(roomId: string, kind: MessageKind, body: string, clientMsgId: string): Promise<ChatMessage>;
  history(): Promise<HistoryEntry[]>;

  /** Подписка на события комнаты + отметка «я в сети». Возвращает отписку. */
  subscribe(roomId: string, onEvent: (e: RoomEvent) => void): () => void;
  /** Транслировать сопернику свои неподтверждённые шаги. */
  sendPreview(roomId: string, gameId: string, version: number, moves: Move[]): void;

  /** Состояние связи с сервером (true — есть связь). Необязательно. */
  onConnection?(cb: (online: boolean) => void): () => void;

  /** Ссылка-приглашение для токена. */
  inviteUrl(token: string): string;
}

export { uuid as newId } from "../../../supabase/functions/_shared/server/core.ts";
