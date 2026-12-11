import {
  assertValidPosition,
  type Color,
  type Move,
  type Position,
  toAbs,
} from "../../supabase/functions/_shared/engine/index.ts";

/**
 * Удобный конструктор позиции в ОТНОСИТЕЛЬНЫХ координатах каждого игрока.
 * Пример: build({ white: { 24: 14, 18: 1 }, black: { 24: 15 } })
 */
export function build(spec: {
  white: Record<number, number>;
  black: Record<number, number>;
  off?: { white?: number; black?: number };
}): Position {
  const points = new Array<number>(24).fill(0);
  for (const color of ["white", "black"] as Color[]) {
    const sign = color === "white" ? 1 : -1;
    for (const [rel, n] of Object.entries(spec[color])) {
      const abs = toAbs(color, Number(rel));
      if (points[abs - 1] !== 0) throw new Error(`пункт ${abs} уже занят`);
      points[abs - 1] = sign * n;
    }
  }
  const p = { points, off: { white: spec.off?.white ?? 0, black: spec.off?.black ?? 0 } };
  assertValidPosition(p);
  return p;
}

/** Шаг в относительных координатах игрока (to=0 — выброс). */
export function rel(color: Color, from: number, to: number, die: number): Move {
  return { from: toAbs(color, from), to: to === 0 ? 0 : toAbs(color, to), die };
}

/** Детерминированный генератор псевдослучайных чисел (для воспроизводимых тестов). */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const key = (m: Move) => `${m.from}>${m.to}/${m.die}`;
export const keys = (ms: Move[]) => ms.map(key).sort();

/** Позиция игрока в виде {относительный пункт: количество} — для наглядных проверок. */
export function relView(p: Position, color: Color): Record<number, number> {
  const out: Record<number, number> = {};
  for (let r = 1; r <= 24; r++) {
    const v = p.points[toAbs(color, r) - 1];
    const n = color === "white" ? Math.max(v, 0) : Math.max(-v, 0);
    if (n) out[r] = n;
  }
  return out;
}
