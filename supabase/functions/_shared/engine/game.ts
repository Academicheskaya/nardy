/**
 * Конечный автомат партии: бросок → ход → смена игрока → … → победа.
 * Все функции чистые: принимают состояние и возвращают новое.
 */
import {
  CHECKERS,
  type Color,
  type Dice,
  type GameState,
  type Move,
  RuleError,
  type TurnGraph,
  type HeadRule,
} from "./types.ts";
import {
  assertValidPosition,
  initialPosition,
  opponent,
} from "./board.ts";
import {
  buildTurnGraph,
  validateTurn,
} from "./turns.ts";

export function newGame(firstPlayer: Color, headRule: HeadRule = "classic"): GameState {
  return {
    position: initialPosition(),
    turn: firstPlayer,
    phase: "awaiting_roll",
    dice: null,
    firstPlayer,
    headRule,
    hasMoved: { white: false, black: false },
    turnNumber: 1,
    lastTurn: null,
    winner: null,
    resultPoints: 0,
  };
}

export function isValidDie(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 6;
}

/** Граф допустимых ходов для текущего броска (или null, если бросать ещё рано). */
export function currentTurnGraph(s: GameState): TurnGraph | null {
  if (s.phase !== "moving" || !s.dice) return null;
  return buildTurnGraph(s.position, s.turn, s.dice, !s.hasMoved[s.turn], s.headRule);
}

export interface RollOutcome {
  state: GameState;
  /** true — ходов нет, ход сгорел и перешёл к сопернику. */
  passed: boolean;
  graph: TurnGraph;
}

/**
 * Применить бросок кубиков. Кубики генерирует ТОЛЬКО сервер (dice.ts).
 */
export function applyRoll(s: GameState, color: Color, dice: Dice): RollOutcome {
  if (s.phase === "finished") throw new RuleError("game_finished", "Партия уже закончена");
  if (s.turn !== color) throw new RuleError("not_your_turn", "Сейчас ход соперника");
  if (s.phase !== "awaiting_roll") throw new RuleError("already_rolled", "Кубики уже брошены");
  if (!isValidDie(dice[0]) || !isValidDie(dice[1])) throw new RuleError("bad_dice", "Неверные кубики");

  const graph = buildTurnGraph(s.position, color, dice, !s.hasMoved[color], s.headRule);
  if (graph.nodes[0].terminal) {
    // Ходов нет — ход сгорает.
    return {
      passed: true,
      graph,
      state: {
        ...s,
        dice: null,
        phase: "awaiting_roll",
        turn: opponent(color),
        hasMoved: { ...s.hasMoved, [color]: true },
        turnNumber: s.turnNumber + 1,
        lastTurn: { color, dice, moves: [] },
      },
    };
  }
  return { passed: false, graph, state: { ...s, dice, phase: "moving" } };
}

/**
 * Применить полный ход (все шаги сразу). Сервер вызывает это после того,
 * как игрок нажал «Готово». Любой недопустимый шаг → RuleError.
 */
export function applyTurn(s: GameState, color: Color, moves: Move[]): GameState {
  if (s.phase === "finished") throw new RuleError("game_finished", "Партия уже закончена");
  if (s.turn !== color) throw new RuleError("not_your_turn", "Сейчас ход соперника");
  if (s.phase !== "moving" || !s.dice) throw new RuleError("not_rolled", "Сначала нужно бросить кубики");

  const graph = buildTurnGraph(s.position, color, s.dice, !s.hasMoved[color], s.headRule);
  const clean = moves.map((m) => ({ from: m.from, to: m.to, die: m.die }));
  const position = validateTurn(graph, s.position, color, clean);
  assertValidPosition(position);

  const lastTurn = { color, dice: s.dice, moves: clean };
  if (position.off[color] === CHECKERS) {
    const loser = opponent(color);
    return {
      ...s,
      position,
      phase: "finished",
      dice: null,
      hasMoved: { ...s.hasMoved, [color]: true },
      lastTurn,
      winner: color,
      resultPoints: position.off[loser] === 0 ? 2 : 1, // марс : ойн
    };
  }
  return {
    ...s,
    position,
    phase: "awaiting_roll",
    dice: null,
    turn: opponent(color),
    hasMoved: { ...s.hasMoved, [color]: true },
    turnNumber: s.turnNumber + 1,
    lastTurn,
  };
}

/** Сдаться. Сдавшийся проигрывает; марс, если он не выбросил ни одной шашки. */
export function resign(s: GameState, color: Color): GameState {
  if (s.phase === "finished") throw new RuleError("game_finished", "Партия уже закончена");
  const winner = opponent(color);
  return {
    ...s,
    phase: "finished",
    dice: null,
    winner,
    resultPoints: s.position.off[color] === 0 ? 2 : 1,
  };
}
