/**
 * Хранилище в памяти. Используется в автотестах и (через сериализацию
 * в localStorage) в тестовом режиме веб-приложения.
 * Каждая операция копирует данные, как настоящая база данных.
 */
import type { ChatMessage, Game, GameAction, Room, Store } from "./types.ts";

export interface MemoryData {
  rooms: Record<string, Room>;
  games: Record<string, Game>;
  actions: Record<string, GameAction>; // ключ gameId/actionId
  messages: ChatMessage[];
}

export const emptyData = (): MemoryData => ({ rooms: {}, games: {}, actions: {}, messages: [] });

const copy = <T>(v: T): T => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));

export class MemoryStore implements Store {
  data: MemoryData;
  constructor(data: MemoryData = emptyData()) {
    this.data = data;
  }

  async getRoom(id: string) {
    return copy(this.data.rooms[id] ?? null);
  }
  async getRoomByToken(token: string) {
    return copy(Object.values(this.data.rooms).find((r) => r.inviteToken === token) ?? null);
  }
  async insertRoom(room: Room) {
    if (this.data.rooms[room.id]) throw new Error("duplicate room");
    this.data.rooms[room.id] = copy(room);
  }
  async updateRoom(room: Room, expectedVersion: number) {
    const cur = this.data.rooms[room.id];
    if (!cur || cur.version !== expectedVersion) return false;
    this.data.rooms[room.id] = copy(room);
    return true;
  }
  async getGame(id: string) {
    return copy(this.data.games[id] ?? null);
  }
  async insertGame(game: Game) {
    this.data.games[game.id] = copy(game);
  }
  async commitGame(game: Game, expectedVersion: number, action: GameAction) {
    const cur = this.data.games[game.id];
    const key = `${action.gameId}/${action.actionId}`;
    if (!cur || cur.version !== expectedVersion || this.data.actions[key]) return false;
    this.data.games[game.id] = copy(game);
    this.data.actions[key] = copy(action);
    return true;
  }
  async findAction(gameId: string, actionId: string) {
    return copy(this.data.actions[`${gameId}/${actionId}`] ?? null);
  }
  async insertMessage(m: ChatMessage) {
    const dup = this.data.messages.find(
      (x) => x.roomId === m.roomId && x.senderId === m.senderId && x.clientMsgId === m.clientMsgId,
    );
    if (dup) return copy(dup);
    this.data.messages.push(copy(m));
    return copy(m);
  }
  async listMessages(roomId: string, limit: number) {
    return copy(this.data.messages.filter((m) => m.roomId === roomId).slice(-limit));
  }
  async countMessagesSince(roomId: string, senderId: string, since: number) {
    return this.data.messages.filter((m) => m.roomId === roomId && m.senderId === senderId && m.createdAt >= since)
      .length;
  }
  async listFinishedGames(playerId: string, limit: number) {
    return Object.values(this.data.games)
      .filter((g) => g.finishedAt !== null && (g.whiteId === playerId || g.blackId === playerId))
      .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
      .slice(0, limit)
      .map((game) => ({ game: copy(game), room: copy(this.data.rooms[game.roomId]) }));
  }
}
