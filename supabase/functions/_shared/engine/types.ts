/**
 * Длинные нарды — базовые типы движка.
 *
 * Движок — чистый TypeScript без зависимостей: он одинаково работает
 * в Deno (Supabase Edge Functions — авторитетный сервер) и в Node (тесты).
 *
 * СИСТЕМА КООРДИНАТ
 * -----------------
 * Абсолютные пункты 1..24 — «как видят белые»:
 *   • голова белых — пункт 24, дом белых — пункты 1..6, белые идут 24 → 1;
 *   • голова чёрных — пункт 12, дом чёрных — пункты 13..18,
 *     чёрные идут 12 → 1, затем 24 → 13.
 * Оба игрока движутся в одном направлении (против часовой стрелки).
 *
 * Относительные пункты 1..24 — «как видит сам игрок»: его голова — 24,
 * его дом — 1..6, он всегда идёт от 24 к 1. Для белых относительный пункт
 * равен абсолютному; для чёрных abs = rel ± 12 (функция toRel/toAbs).
 */

export type Color = "white" | "black";

export const POINTS = 24;
export const CHECKERS = 15;
export const HEAD_REL = 24;
/** Относительный пункт, на котором стоит голова соперника. */
export const OPPONENT_HEAD_REL = 12;

/**
 * Позиция на доске.
 * points[i] — пункт i+1 (абсолютный): >0 — столько белых шашек, <0 — чёрных.
 * off — сколько шашек каждый игрок уже выбросил с доски.
 */
export interface Position {
  points: number[];
  off: { white: number; black: number };
}

/**
 * Один шаг (использование одного кубика).
 * from/to — АБСОЛЮТНЫЕ пункты 1..24; to = 0 означает «выброшена с доски».
 */
export interface Move {
  from: number;
  to: number;
  die: number;
}

export type Dice = [number, number];

export type Phase = "awaiting_roll" | "moving" | "finished";

/**
 * Правило снятия двух шашек с головы на первом ходу:
 *  • "classic" — только 6-6, 4-4, 3-3 и только если одна шашка упирается
 *    в голову соперника (классические правила);
 *  • "any_double" — при любом дубле (распространённый домашний вариант).
 */
export type HeadRule = "classic" | "any_double";

export interface TurnRecord {
  color: Color;
  dice: Dice;
  moves: Move[];
}

/** Полное состояние партии — именно оно хранится на сервере (jsonb). */
export interface GameState {
  position: Position;
  /** Чей сейчас ход. */
  turn: Color;
  phase: Phase;
  /** Выпавшие кубики текущего хода (null — ещё не бросали). */
  dice: Dice | null;
  /** Кто ходил первым в этой партии. */
  firstPlayer: Color;
  /** Вариант правила головы (нет поля — классический, для старых партий). */
  headRule?: HeadRule;
  /** Сделал ли игрок уже хотя бы один ход (нужно для исключения с головы). */
  hasMoved: { white: boolean; black: boolean };
  /** Номер текущего хода (с 1). */
  turnNumber: number;
  /** Последний завершённый ход — для анимации у соперника. */
  lastTurn: TurnRecord | null;
  winner: Color | null;
  /** 1 — ойн (обычная победа), 2 — марс. 0 — партия не окончена. */
  resultPoints: 0 | 1 | 2;
}

/**
 * Дерево (точнее, граф) всех допустимых вариантов хода для выпавших кубиков.
 * Узел 0 — исходная позиция. Каждое ребро — один шаг [from, to, die, next].
 * Любой путь от корня до узла с terminal=true — полный законный ход.
 * Клиент использует граф для подсветки и «отмены», сервер — для проверки.
 */
export interface TurnGraph {
  nodes: TurnNode[];
  /** Сколько кубиков будет сыграно (0 — ходов нет, ход сгорает). */
  movesPerTurn: number;
}

export interface TurnNode {
  edges: Array<[number, number, number, number]>;
  terminal: boolean;
}

export class RuleError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "RuleError";
  }
}
