/**
 * Полный ход: перебор всех вариантов использования кубиков.
 *
 * Правило полного хода: игрок обязан сыграть максимально возможное
 * количество очков (оба кубика; при дубле — четыре хода). Если можно
 * сыграть только один из двух разных кубиков — обязан сыграть больший.
 * Если ходов нет вовсе — ход сгорает.
 *
 * Результат — граф TurnGraph: из него клиент берёт подсветку допустимых
 * шагов и умеет «отменять» шаги, а сервер проверяет присланный ход.
 */
import {
  CHECKERS,
  type Color,
  type Dice,
  HEAD_REL,
  type Move,
  type Position,
  RuleError,
  type TurnGraph,
  type TurnNode,
  type HeadRule,
} from "./types.ts";
import {
  positionKey,
  toAbs,
} from "./board.ts";
import {
  headLimitFor,
  type Step,
  stepsForDie,
} from "./rules.ts";

interface Node {
  pos: Position;
  remaining: number[]; // оставшиеся кубики, по убыванию
  headUsed: number;
}

const nodeKey = (n: Node) => positionKey(n.pos) + "#" + n.remaining.join("") + "#" + n.headUsed;

export function diceList(dice: Dice): number[] {
  return dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : [Math.max(...dice), Math.min(...dice)];
}

function removeOne(list: number[], die: number): number[] {
  const i = list.indexOf(die);
  return list.slice(0, i).concat(list.slice(i + 1));
}

export interface TurnContext {
  color: Color;
  headLimit: number;
}

function childrenOf(n: Node, ctx: TurnContext): Array<{ step: Step; child: Node }> {
  const out: Array<{ step: Step; child: Node }> = [];
  const headRelAbs = toAbs(ctx.color, HEAD_REL);
  for (const die of new Set(n.remaining)) {
    for (const step of stepsForDie(n.pos, ctx.color, die, n.headUsed < ctx.headLimit)) {
      out.push({
        step,
        child: {
          pos: step.result,
          remaining: removeOne(n.remaining, die),
          headUsed: n.headUsed + (step.from === headRelAbs ? 1 : 0),
        },
      });
    }
  }
  return out;
}

/**
 * Строит граф всех законных вариантов хода.
 * @param isFirstTurn — первый ли это ход игрока в партии (для исключения с головы).
 */
export function buildTurnGraph(
  pos: Position,
  color: Color,
  dice: Dice,
  isFirstTurn: boolean,
  headRule: HeadRule = "classic",
): TurnGraph {
  const ctx: TurnContext = { color, headLimit: headLimitFor(pos, color, dice, isFirstTurn, headRule) };
  const best = new Map<string, number>();
  const kids = new Map<string, Array<{ step: Step; child: Node }>>();

  // Максимальное число кубиков, которое ещё можно сыграть из узла.
  const bestOf = (n: Node): number => {
    const k = nodeKey(n);
    const cached = best.get(k);
    if (cached !== undefined) return cached;
    let value: number;
    if (n.pos.off[color] === CHECKERS) {
      value = n.remaining.length; // партия выиграна — оставшиеся очки не нужны
      kids.set(k, []);
    } else {
      const ch = childrenOf(n, ctx);
      kids.set(k, ch);
      value = 0;
      for (const { child } of ch) value = Math.max(value, 1 + bestOf(child));
    }
    best.set(k, value);
    return value;
  };

  const root: Node = { pos, remaining: diceList(dice), headUsed: 0 };
  const total = bestOf(root);

  // Правило большего кубика: можно сыграть только один из разных кубиков.
  let rootDieFilter: number | null = null;
  if (dice[0] !== dice[1] && total === 1) {
    const big = Math.max(...dice);
    const optimal = kids.get(nodeKey(root))!.filter(({ child }) => 1 + bestOf(child) === total);
    if (optimal.some(({ step }) => step.die === big)) rootDieFilter = big;
  }

  const index = new Map<string, number>();
  const nodes: TurnNode[] = [];
  const visit = (n: Node, isRoot: boolean): number => {
    const k = nodeKey(n);
    const existing = index.get(k);
    if (existing !== undefined) return existing;
    const id = nodes.length;
    const node: TurnNode = { edges: [], terminal: false };
    nodes.push(node);
    index.set(k, id);
    const b = bestOf(n);
    const won = n.pos.off[color] === CHECKERS;
    if (b === 0 || won) {
      node.terminal = true;
      return id;
    }
    for (const { step, child } of kids.get(k)!) {
      if (1 + bestOf(child) !== b) continue;
      if (isRoot && rootDieFilter !== null && step.die !== rootDieFilter) continue;
      node.edges.push([step.from, step.to, step.die, visit(child, false)]);
    }
    return id;
  };
  visit(root, true);
  return { nodes, movesPerTurn: total };
}

/** Позиции всех узлов графа нужны для проверки хода — пересчитываем шагами. */
export function validateTurn(graph: TurnGraph, pos: Position, color: Color, moves: Move[]): Position {
  if (!Array.isArray(moves)) throw new RuleError("bad_moves", "Ход должен быть списком шагов");
  let nodeId = 0;
  let current = pos;
  const sign = color === "white" ? 1 : -1;
  for (const m of moves) {
    const node = graph.nodes[nodeId];
    const edge = node.edges.find(([f, t, d]) => f === m.from && t === m.to && d === m.die);
    if (!edge) {
      throw new RuleError("illegal_move", `Недопустимый шаг ${m.from}→${m.to === 0 ? "выброс" : m.to} на ${m.die}`);
    }
    const points = current.points.slice();
    points[m.from - 1] -= sign;
    const off = { ...current.off };
    if (m.to === 0) off[color] += 1; else points[m.to - 1] += sign;
    current = { points, off };
    nodeId = edge[3];
  }
  if (!graph.nodes[nodeId].terminal) {
    throw new RuleError("incomplete_turn", "Нужно сыграть все возможные очки");
  }
  return current;
}

/** Список законных первых шагов (удобно для тестов и отладки). */
export function firstSteps(graph: TurnGraph): Move[] {
  return graph.nodes[0].edges.map(([from, to, die]) => ({ from, to, die }));
}

/** Все полные варианты хода (только для тестов: число может быть большим). */
export function allTurnSequences(graph: TurnGraph, limit = 100000): Move[][] {
  const out: Move[][] = [];
  const walk = (id: number, acc: Move[]) => {
    if (out.length >= limit) return;
    const n = graph.nodes[id];
    if (n.terminal) {
      out.push(acc);
      return;
    }
    for (const [from, to, die, next] of n.edges) walk(next, [...acc, { from, to, die }]);
  };
  walk(0, []);
  return out;
}
