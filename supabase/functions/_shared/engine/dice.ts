/**
 * Кубики. Генерируются только на сервере криптостойким генератором
 * (crypto.getRandomValues есть и в Deno, и в Node 20+).
 * Используется отбраковка, чтобы все грани были строго равновероятны.
 */
import {
  type Color,
  type Dice,
} from "./types.ts";

export type RandomByte = () => number;

export const secureByte: RandomByte = () => {
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  return buf[0];
};

/** Одна грань 1..6 без смещения: байты 252..255 отбрасываются. */
export function rollDie(rand: RandomByte = secureByte): number {
  for (;;) {
    const b = rand();
    if (b < 252) return (b % 6) + 1;
  }
}

export function rollDice(rand: RandomByte = secureByte): Dice {
  return [rollDie(rand), rollDie(rand)];
}

export interface StartRoll {
  /** Все броски розыгрыша первого хода (при равенстве — переброс). */
  rolls: Array<{ white: number; black: number }>;
  firstPlayer: Color;
}

/** Розыгрыш права первого хода: каждый бросает один кубик, больший начинает. */
export function rollForFirstMove(rand: RandomByte = secureByte): StartRoll {
  const rolls: Array<{ white: number; black: number }> = [];
  for (;;) {
    const white = rollDie(rand), black = rollDie(rand);
    rolls.push({ white, black });
    if (white !== black) return { rolls, firstPlayer: white > black ? "white" : "black" };
  }
}
