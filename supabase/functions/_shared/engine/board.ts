/**
 * Работа с доской: координаты, начальная расстановка, чтение/запись пунктов.
 */
import {
  CHECKERS,
  type Color,
  HEAD_REL,
  POINTS,
  type Position,
} from "./types.ts";

export const opponent = (c: Color): Color => (c === "white" ? "black" : "white");

/** Абсолютный пункт → относительный для игрока c. Для пункта 0 (выброс) возвращает 0. */
export function toRel(c: Color, abs: number): number {
  if (abs === 0 || c === "white") return abs;
  return abs <= 12 ? abs + 12 : abs - 12;
}

/** Относительный пункт игрока c → абсолютный (преобразование обратимо само себе). */
export function toAbs(c: Color, rel: number): number {
  return toRel(c, rel);
}

/** Начальная позиция: по 15 шашек на голове у каждого. */
export function initialPosition(): Position {
  const points = new Array<number>(POINTS).fill(0);
  points[toAbs("white", HEAD_REL) - 1] = CHECKERS;
  points[toAbs("black", HEAD_REL) - 1] = -CHECKERS;
  return { points, off: { white: 0, black: 0 } };
}

export function clonePosition(p: Position): Position {
  return { points: p.points.slice(), off: { ...p.off } };
}

/** Сколько шашек игрока c стоит на относительном пункте rel. */
export function countAt(p: Position, c: Color, rel: number): number {
  const v = p.points[toAbs(c, rel) - 1];
  return c === "white" ? Math.max(v, 0) : Math.max(-v, 0);
}

/** Сколько шашек игрока c стоит на абсолютном пункте abs. */
export function countAtAbs(p: Position, c: Color, abs: number): number {
  const v = p.points[abs - 1];
  return c === "white" ? Math.max(v, 0) : Math.max(-v, 0);
}

export function ownerAtAbs(p: Position, abs: number): Color | null {
  const v = p.points[abs - 1];
  return v > 0 ? "white" : v < 0 ? "black" : null;
}

/** Применить один шаг БЕЗ проверки правил (проверка — в rules.ts). */
export function applyStep(p: Position, c: Color, from: number, to: number): Position {
  const next = clonePosition(p);
  const sign = c === "white" ? 1 : -1;
  next.points[from - 1] -= sign;
  if (to === 0) next.off[c] += 1;
  else next.points[to - 1] += sign;
  return next;
}

/** Все шашки игрока в доме (с учётом уже выброшенных)? */
export function allHome(p: Position, c: Color): boolean {
  let inHome = p.off[c];
  for (let rel = 1; rel <= 6; rel++) inHome += countAt(p, c, rel);
  return inHome === CHECKERS;
}

/** Проверка целостности позиции (используется в тестах и на сервере). */
export function assertValidPosition(p: Position): void {
  if (p.points.length !== POINTS) throw new Error("Позиция: должно быть 24 пункта");
  let w = p.off.white, b = p.off.black;
  for (const v of p.points) {
    if (!Number.isInteger(v)) throw new Error("Позиция: нецелое значение");
    if (v > 0) w += v; else b -= v;
  }
  if (w !== CHECKERS || b !== CHECKERS) {
    throw new Error(`Позиция: должно быть по 15 шашек (белых ${w}, чёрных ${b})`);
  }
}

/** Компактная строка позиции — ключ для мемоизации. */
export function positionKey(p: Position): string {
  return p.points.join(",") + "|" + p.off.white + "|" + p.off.black;
}
