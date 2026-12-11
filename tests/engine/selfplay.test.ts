/**
 * Стресс-тест: тысячи случайных партий от начала до конца.
 * После каждого шага независимый (написанный отдельно от движка) контролёр
 * проверяет ключевые правила. Заодно измеряется размер графа ходов,
 * который сервер отправляет клиенту.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyRoll,
  applyTurn,
  assertValidPosition,
  type Color,
  type Dice,
  type GameState,
  type Move,
  newGame,
  opponent,
  type Position,
  rollDie,
  rollForFirstMove,
} from "../../supabase/functions/_shared/engine/index.ts";
import { mulberry32 } from "./helpers.ts";

// Путь каждого цвета в абсолютных пунктах, в порядке движения.
const PATH: Record<Color, number[]> = {
  white: Array.from({ length: 24 }, (_, i) => 24 - i),
  black: [...Array.from({ length: 12 }, (_, i) => 12 - i), ...Array.from({ length: 12 }, (_, i) => 24 - i)],
};
const idx = (c: Color, abs: number) => PATH[c].indexOf(abs); // 0 = голова, 23 = последний пункт

const count = (p: Position, c: Color, abs: number) => {
  const v = p.points[abs - 1];
  return c === "white" ? Math.max(v, 0) : Math.max(-v, 0);
};

/** Независимая проверка запрета блока: true — позиция содержит недопустимый блок цвета c. */
function hasIllegalPrime(p: Position, c: Color): boolean {
  const opp = opponent(c);
  for (let start = 0; start + 6 <= 24; start++) {
    const cells = PATH[c].slice(start, start + 6);
    if (!cells.every((a) => count(p, c, a) > 0)) continue;
    const furthest = Math.max(...cells.map((a) => idx(opp, a)));
    let ahead = p.off[opp] > 0;
    for (let a = 1; a <= 24 && !ahead; a++) if (count(p, opp, a) > 0 && idx(opp, a) > furthest) ahead = true;
    if (!ahead) return true;
  }
  return false;
}

function checkStep(before: Position, after: Position, c: Color, m: Move) {
  assert.ok(count(before, c, m.from) > 0, "ход шашкой, которой нет");
  if (m.to !== 0) {
    assert.equal(count(before, opponent(c), m.to), 0, "встали на шашку соперника");
    assert.equal(idx(c, m.to) - idx(c, m.from), m.die, "шаг не равен очку кубика");
  } else {
    const homeIdx = (a: number) => idx(c, a) >= 18;
    let inHome = before.off[c];
    for (let a = 1; a <= 24; a++) if (homeIdx(a)) inHome += count(before, c, a);
    assert.equal(inHome, 15, "выброс до прихода всех шашек в дом");
    const need = 24 - idx(c, m.from); // точное очко для выброса
    assert.ok(m.die >= need, "выброс меньшим очком");
    if (m.die > need) {
      for (let a = 1; a <= 24; a++) {
        if (count(before, c, a) > 0 && idx(c, a) >= 18 && idx(c, a) < idx(c, m.from)) {
          assert.fail("выброс большим очком при шашках на старших пунктах");
        }
      }
    }
  }
  assert.ok(!hasIllegalPrime(after, c) || hasIllegalPrime(before, c), "построен запрещённый блок");
}

function apply(p: Position, c: Color, m: Move): Position {
  const points = p.points.slice();
  const s = c === "white" ? 1 : -1;
  points[m.from - 1] -= s;
  const off = { ...p.off };
  if (m.to) points[m.to - 1] += s; else off[c]++;
  return { points, off };
}

test("2000 случайных партий: правила соблюдаются, каждая партия заканчивается", () => {
  const rnd = mulberry32(20261211);
  const byte = () => Math.floor(rnd() * 256);
  let maxNodes = 0, maxEdges = 0, maxJson = 0, totalTurns = 0, mars = 0, passes = 0;
  const games = 2000;

  for (let g = 0; g < games; g++) {
    let s: GameState = newGame(rollForFirstMove(byte).firstPlayer);
    for (let guard = 0; s.phase !== "finished"; guard++) {
      assert.ok(guard < 2000, "партия не заканчивается");
      const color = s.turn;
      const dice: Dice = [rollDie(byte), rollDie(byte)];
      const firstTurn = !s.hasMoved[color];
      const out = applyRoll(s, color, dice);
      const edges = out.graph.nodes.reduce((n, x) => n + x.edges.length, 0);
      maxNodes = Math.max(maxNodes, out.graph.nodes.length);
      maxEdges = Math.max(maxEdges, edges);
      maxJson = Math.max(maxJson, JSON.stringify(out.graph).length);
      if (out.passed) {
        passes++;
        s = out.state;
        continue;
      }
      // случайный путь по графу
      const moves: Move[] = [];
      let node = 0;
      while (!out.graph.nodes[node].terminal) {
        const e = out.graph.nodes[node].edges;
        const [from, to, die, next] = e[Math.floor(rnd() * e.length)];
        moves.push({ from, to, die });
        node = next;
      }
      // независимые проверки каждого шага
      let pos = out.state.position;
      const headAbs = PATH[color][0];
      for (const m of moves) {
        const after = apply(pos, color, m);
        checkStep(pos, after, color, m);
        pos = after;
      }
      const fromHead = moves.filter((m) => m.from === headAbs).length;
      const double = dice[0] === dice[1];
      assert.ok(fromHead <= (firstTurn && double && [3, 4, 6].includes(dice[0]) ? 2 : 1), "лишние шашки с головы");
      const won = pos.off[color] === 15;
      if (!won) assert.equal(moves.length, out.graph.movesPerTurn);
      assert.ok(moves.length <= (double ? 4 : 2));

      s = applyTurn(out.state, color, moves);
      assertValidPosition(s.position);
      totalTurns++;
    }
    if (s.resultPoints === 2) mars++;
  }
  console.log(
    `партий: ${games}, ходов: ${totalTurns}, сгоревших ходов: ${passes}, марсов: ${mars}\n` +
      `граф ходов: макс. узлов ${maxNodes}, рёбер ${maxEdges}, JSON ${(maxJson / 1024).toFixed(1)} КБ`,
  );
  assert.ok(maxJson < 512 * 1024, "граф ходов слишком велик для передачи");
});

test("кубики: все грани равновероятны (хи-квадрат), отбраковка байтов 252..255", () => {
  const counts = [0, 0, 0, 0, 0, 0];
  const n = 60000;
  for (let i = 0; i < n; i++) counts[rollDie() - 1]++;
  const exp = n / 6;
  const chi = counts.reduce((a, c) => a + (c - exp) ** 2 / exp, 0);
  assert.ok(chi < 20.5, `хи-квадрат ${chi.toFixed(2)} (порог 20.5 при p≈0.001)`);
  let calls = 0;
  const seq = [255, 253, 252, 5];
  assert.equal(rollDie(() => seq[calls++]), 6);
  assert.equal(calls, 4);
});

test("розыгрыш первого хода: при равенстве переброс, начинает больший", () => {
  const seq = [0, 0, 1, 4]; // 1:1 — ничья, затем 2:5 — начинают чёрные
  let i = 0;
  const r = rollForFirstMove(() => seq[i++]);
  assert.equal(r.rolls.length, 2);
  assert.equal(r.firstPlayer, "black");
});
