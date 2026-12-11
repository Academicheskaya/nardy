/**
 * Модель данных сервера: комнаты, партии, журнал действий, сообщения чата.
 * Эти же типы использует веб-приложение (net/protocol.ts реэкспортирует их).
 */
import type { Color, GameState, HeadRule, Move } from "../engine/types.ts";

export type ColorChoice = Color | "random";
export type FirstPlayerMode = "roll" | "host" | "guest";
export type RoomStatus = "waiting" | "active" | "closed";

export interface Room {
  id: string;
  inviteToken: string;
  status: RoomStatus;
  hostId: string;
  hostName: string;
  guestId: string | null;
  guestName: string | null;
  hostColor: ColorChoice;
  firstPlayerMode: FirstPlayerMode;
  /** Две шашки с головы на первом ходу: только 6-6/4-4/3-3 или любой дубль. */
  headRule?: HeadRule;
  currentGameId: string | null;
  gameCount: number;
  /** Кто нажал «Сыграть ещё» после окончания текущей партии. */
  rematchVotes: string[];
  /** Победы в этой комнате: playerId → число побед. */
  wins: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  /** Ожидающая комната перестаёт принимать игроков после этого времени. */
  expiresAt: number;
  version: number;
}

export interface Game {
  id: string;
  roomId: string;
  number: number;
  whiteId: string;
  blackId: string;
  state: GameState;
  version: number;
  /** Броски розыгрыша первого хода (для анимации), null — первый ход назначен. */
  startRolls: Array<{ white: number; black: number }> | null;
  createdAt: number;
  finishedAt: number | null;
}

export type ActionKind = "roll" | "turn" | "resign";

export interface GameAction {
  gameId: string;
  actionId: string;
  playerId: string;
  /** Версия партии ПОСЛЕ действия. */
  version: number;
  kind: ActionKind;
  payload: unknown;
  createdAt: number;
}

export type MessageKind = "text" | "quick" | "emoji";

export interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  kind: MessageKind;
  body: string;
  clientMsgId: string;
  createdAt: number;
}

export interface HistoryEntry {
  gameId: string;
  roomId: string;
  finishedAt: number;
  opponentName: string;
  myColor: Color;
  won: boolean;
  points: number;
}

export interface RoomSnapshot {
  room: Room;
  game: Game | null;
  messages: ChatMessage[];
}

/** Ошибка, понятная игроку: code — для программы, message — для человека. */
export class ApiError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "ApiError";
  }
}

/**
 * Хранилище. На сервере — Postgres (этап 4), в тестовом режиме —
 * localStorage браузера, в автотестах — память.
 * Все операции «если версия совпадает» должны быть атомарными.
 */
export interface Store {
  getRoom(id: string): Promise<Room | null>;
  getRoomByToken(token: string): Promise<Room | null>;
  insertRoom(room: Room): Promise<void>;
  /** Записать комнату, только если в хранилище всё ещё expectedVersion. */
  updateRoom(room: Room, expectedVersion: number): Promise<boolean>;

  getGame(id: string): Promise<Game | null>;
  insertGame(game: Game): Promise<void>;
  /**
   * Атомарно: записать партию, если её версия всё ещё expectedVersion,
   * и добавить действие в журнал. false — версия уже другая.
   */
  commitGame(game: Game, expectedVersion: number, action: GameAction): Promise<boolean>;
  findAction(gameId: string, actionId: string): Promise<GameAction | null>;

  insertMessage(m: ChatMessage): Promise<ChatMessage>; // при повторе clientMsgId — вернуть существующее
  listMessages(roomId: string, limit: number): Promise<ChatMessage[]>;
  countMessagesSince(roomId: string, senderId: string, since: number): Promise<number>;

  listFinishedGames(playerId: string, limit: number): Promise<Array<{ game: Game; room: Room }>>;
}

export type { Color, GameState, HeadRule, Move };
