/**
 * Сбор хода на клиенте.
 *
 * Получает граф допустимых ходов (его строит тот же движок, что и сервер)
 * и позволяет игроку:
 *  • узнать, какими шашками можно ходить и куда (включая ход одной шашкой
 *    на сумму кубиков);
 *  • сделать шаг, отменить последний шаг, сбросить весь ход;
 *  • понять, что ход полный и его можно подтверждать.
 * Сделать недопустимый шаг через TurnBuilder невозможно.
 */
import {
  applyStep,
  type Color,
  type Move,
  type Position,
  type TurnGraph,
} from "../../../supabase/functions/_shared/engine/index.ts";

export class TurnBuilder {
  readonly graph: TurnGraph;
  readonly color: Color;
  readonly start: Position;
  private steps: Array<{ move: Move; node: number; position: Position }> = [];

  constructor(graph: TurnGraph, start: Position, color: Color) {
    this.graph = graph;
    this.start = start;
    this.color = color;
  }

  get node(): number {
    return this.steps.length ? this.steps[this.steps.length - 1].node : 0;
  }
  get position(): Position {
    return this.steps.length ? this.steps[this.steps.length - 1].position : this.start;
  }
  get moves(): Move[] {
    return this.steps.map((s) => s.move);
  }
  get complete(): boolean {
    return this.graph.nodes[this.node].terminal;
  }
  get canUndo(): boolean {
    return this.steps.length > 0;
  }
  /** Кубики, уже сыгранные в этом ходу. */
  get usedDice(): number[] {
    return this.steps.map((s) => s.move.die);
  }

  /** Пункты (абсолютные), с которых сейчас можно ходить. */
  sources(): Set<number> {
    return new Set(this.graph.nodes[this.node].edges.map(([from]) => from));
  }

  /**
   * Куда может дойти шашка с пункта from: одним шагом или несколькими
   * подряд той же шашкой. Ключ — пункт назначения (0 = выброс),
   * значение — кратчайшая цепочка шагов.
   */
  destinations(from: number): Map<number, Move[]> {
    const result = new Map<number, Move[]>();
    const queue: Array<{ node: number; at: number; path: Move[] }> = [{ node: this.node, at: from, path: [] }];
    const visited = new Set<string>();
    while (queue.length) {
      const { node, at, path } = queue.shift()!;
      for (const [f, t, die, next] of this.graph.nodes[node].edges) {
        if (f !== at) continue;
        const p = [...path, { from: f, to: t, die }];
        if (!result.has(t)) result.set(t, p);
        const key = `${next}:${t}`;
        if (t !== 0 && !visited.has(key)) {
          visited.add(key);
          queue.push({ node: next, at: t, path: p });
        }
      }
    }
    return result;
  }

  /** Сделать шаги. Возвращает false, если какой-то шаг недопустим (ничего не меняется). */
  apply(moves: Move[]): boolean {
    const added: typeof this.steps = [];
    let node = this.node;
    let position = this.position;
    for (const m of moves) {
      const edge = this.graph.nodes[node].edges.find(([f, t, d]) => f === m.from && t === m.to && d === m.die);
      if (!edge) return false;
      node = edge[3];
      position = applyStep(position, this.color, m.from, m.to);
      added.push({ move: m, node, position });
    }
    this.steps.push(...added);
    return true;
  }

  /** Отменить последний шаг; возвращает отменённый шаг. */
  undo(): Move | null {
    return this.steps.pop()?.move ?? null;
  }

  reset(): Move[] {
    const undone = this.moves.reverse();
    this.steps = [];
    return undone;
  }
}
