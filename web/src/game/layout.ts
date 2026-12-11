/**
 * Геометрия доски и «личности» шашек для анимации.
 *
 * Каждый игрок видит доску со своей стороны:
 *   • его голова — в правом верхнем углу (пункт 24), шашки идут влево по
 *     верхнему ряду, затем вправо по нижнему;
 *   • его дом (1–6) — справа внизу, рядом с лотком выброшенных шашек;
 *   • голова соперника — слева внизу (по диагонали).
 * Движение против часовой стрелки — как положено в длинных нардах.
 */
import {
  type Color,
  type Position,
  toRel,
} from "../../../supabase/functions/_shared/engine/index.ts";

export const BOARD = {
  W: 1000,
  H: 860,
  frame: 26,
  pw: 68, // ширина пункта
  bar: 40,
  trayGap: 12,
  tray: 74,
  rowH: 372,
  mid: 64,
  r: 31, // радиус шашки
};

const halfW = 6 * BOARD.pw;
export const FIELD = {
  left: BOARD.frame,
  right: BOARD.frame + halfW * 2 + BOARD.bar,
  top: BOARD.frame,
  bottom: BOARD.H - BOARD.frame,
};
export const TRAY = {
  x: FIELD.right + BOARD.trayGap,
  w: BOARD.tray,
};

export type Row = "top" | "bottom";

/** Где на экране стоит абсолютный пункт abs для игрока viewer. */
export function pointSlot(viewer: Color, abs: number): { row: Row; col: number; x: number } {
  const rel = toRel(viewer, abs);
  const row: Row = rel >= 13 ? "top" : "bottom";
  const col = rel >= 13 ? rel - 13 : 12 - rel;
  const x = FIELD.left + col * BOARD.pw + (col >= 6 ? BOARD.bar : 0) + BOARD.pw / 2;
  return { row, col, x };
}

/** Центр i-й шашки в стопке из n шашек на пункте. */
export function stackCenter(viewer: Color, abs: number, i: number, n: number): { x: number; y: number } {
  const { row, x } = pointSlot(viewer, abs);
  const d = BOARD.r * 2;
  const spacing = n <= 5 ? d : Math.min(d, (BOARD.rowH - d) / (n - 1));
  const offset = BOARD.r + i * spacing;
  return { x, y: row === "top" ? FIELD.top + offset : FIELD.bottom - offset };
}

/** Выброшенные шашки: мои — в нижней половине лотка, соперника — в верхней. */
export function trayCenter(viewer: Color, owner: Color, i: number): { x: number; y: number } {
  const slab = 15;
  const x = TRAY.x + TRAY.w / 2;
  return owner === viewer
    ? { x, y: FIELD.bottom - 14 - i * slab }
    : { x, y: FIELD.top + 14 + i * slab };
}

export type PlaceKey = number | "off-white" | "off-black";

export interface CheckerSprite {
  id: string;
  color: Color;
  place: PlaceKey;
  x: number;
  y: number;
  /** Номер в стопке (верхняя — последняя). */
  index: number;
  count: number;
  off: boolean;
}

/**
 * Раскладка шашек с постоянными идентификаторами: когда шашка переходит
 * с пункта на пункт, её элемент на экране тот же — и браузер плавно
 * анимирует перемещение.
 */
export class CheckerLayout {
  private stacks = new Map<PlaceKey, string[]>();

  constructor(position: Position) {
    this.reset(position);
  }

  reset(position: Position) {
    this.stacks.clear();
    let w = 0, b = 0;
    for (let abs = 1; abs <= 24; abs++) {
      const v = position.points[abs - 1];
      if (v) this.stacks.set(abs, Array.from({ length: Math.abs(v) }, () => (v > 0 ? `w${w++}` : `b${b++}`)));
    }
    this.stacks.set("off-white", Array.from({ length: position.off.white }, () => `w${w++}`));
    this.stacks.set("off-black", Array.from({ length: position.off.black }, () => `b${b++}`));
  }

  /** Совпадает ли раскладка с позицией. */
  matches(position: Position): boolean {
    for (let abs = 1; abs <= 24; abs++) {
      const ids = this.stacks.get(abs) ?? [];
      const v = position.points[abs - 1];
      if (ids.length !== Math.abs(v)) return false;
      if (ids.length && (ids[0][0] === "w") !== v > 0) return false;
    }
    return (this.stacks.get("off-white")?.length ?? 0) === position.off.white &&
      (this.stacks.get("off-black")?.length ?? 0) === position.off.black;
  }

  /** Привести к позиции: если не совпадает — переложить (без «телепортации» лишних шашек это сделать нельзя). */
  sync(position: Position) {
    if (!this.matches(position)) this.reset(position);
  }

  /** Переложить верхнюю шашку с from на to (to=0 — в лоток). */
  move(color: Color, from: number, to: number) {
    const src = this.stacks.get(from);
    if (!src?.length) return;
    const id = src.pop()!;
    const key: PlaceKey = to === 0 ? (color === "white" ? "off-white" : "off-black") : to;
    const dst = this.stacks.get(key) ?? [];
    dst.push(id);
    this.stacks.set(key, dst);
  }

  /** Вернуть шашку назад (для отмены): из to на from. */
  unmove(color: Color, from: number, to: number) {
    const key: PlaceKey = to === 0 ? (color === "white" ? "off-white" : "off-black") : to;
    const src = this.stacks.get(key);
    if (!src?.length) return;
    const id = src.pop()!;
    const dst = this.stacks.get(from) ?? [];
    dst.push(id);
    this.stacks.set(from, dst);
  }

  sprites(viewer: Color): CheckerSprite[] {
    const out: CheckerSprite[] = [];
    for (const [place, ids] of this.stacks) {
      ids.forEach((id, i) => {
        const color: Color = id[0] === "w" ? "white" : "black";
        const off = typeof place !== "number";
        const c = off ? trayCenter(viewer, color, i) : stackCenter(viewer, place, i, ids.length);
        out.push({ id, color, place, x: c.x, y: c.y, index: i, count: ids.length, off });
      });
    }
    // Стабильный порядок элементов: иначе браузер пересоздаёт их и анимация пропадает.
    return out.sort((a, b) => (a.id < b.id ? -1 : 1));
  }
}
