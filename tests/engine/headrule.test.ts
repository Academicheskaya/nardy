/**
 * Вариант правил «первый дубль — любой»: две шашки с головы при любом дубле
 * на первом ходу игрока. Классический вариант при этом не меняется.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allTurnSequences,
  applyRoll,
  applyTurn,
  buildTurnGraph,
  type Dice,
  headLimitFor,
  initialPosition,
  newGame,
} from "../../supabase/functions/_shared/engine/index.ts";
import { mulberry32, rel } from "./helpers.ts";

const maxFromHead = (dice: Dice, first: boolean, rule: "classic" | "any_double") => {
  const g = buildTurnGraph(initialPosition(), "white", dice, first, rule);
  return Math.max(...allTurnSequences(g).map((s) => s.filter((m) => m.from === 24).length));
};

test("любой дубль: 1-1, 2-2, 5-5 на первом ходу позволяют снять две шашки", () => {
  for (const d of [1, 2, 5]) {
    assert.equal(headLimitFor(initialPosition(), "white", [d, d], true, "any_double"), 2);
    assert.equal(maxFromHead([d, d], true, "any_double"), 2, `дубль ${d}-${d}`);
    assert.equal(maxFromHead([d, d], true, "classic"), 1, `классика ${d}-${d}`);
  }
});

test("любой дубль: 6-6, 4-4, 3-3 — по-прежнему две шашки", () => {
  for (const d of [3, 4, 6]) assert.equal(maxFromHead([d, d], true, "any_double"), 2);
});

test("любой дубль: не на первом ходу и не дубль — только одна шашка", () => {
  assert.equal(maxFromHead([5, 5], false, "any_double"), 1);
  assert.equal(maxFromHead([6, 5], true, "any_double"), 1);
});

test("любой дубль: после 5-5 белых чёрные при 4-4 снимают две шашки", () => {
  let s = newGame("white", "any_double");
  s = applyRoll(s, "white", [5, 5]).state;
  s = applyTurn(s, "white", [rel("white", 24, 19, 5), rel("white", 19, 14, 5), rel("white", 14, 9, 5), rel("white", 9, 4, 5)]);
  const r = applyRoll(s, "black", [4, 4]);
  assert.equal(r.graph.movesPerTurn, 2, "две четвёрки двумя шашками");
});

test("вариант правила хранится в партии и применяется на каждом ходу (200 партий)", () => {
  const rnd = mulberry32(5);
  for (let k = 0; k < 200; k++) {
    let s = newGame(k % 2 ? "white" : "black", "any_double");
    assert.equal(s.headRule, "any_double");
    while (s.phase !== "finished") {
      const color = s.turn;
      const first = !s.hasMoved[color];
      const dice: Dice = [1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 6)];
      const r = applyRoll(s, color, dice);
      if (r.passed) {
        s = r.state;
        continue;
      }
      const moves = [];
      let node = 0;
      while (!r.graph.nodes[node].terminal) {
        const e = r.graph.nodes[node].edges;
        const [from, to, die, next] = e[Math.floor(rnd() * e.length)];
        moves.push({ from, to, die });
        node = next;
      }
      const head = color === "white" ? 24 : 12;
      const fromHead = moves.filter((m) => m.from === head).length;
      assert.ok(fromHead <= (first && dice[0] === dice[1] ? 2 : 1));
      s = applyTurn(r.state, color, moves);
    }
  }
});
