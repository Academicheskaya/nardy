/**
 * Тесты клиентской части: сбор хода (TurnBuilder) и раскладка шашек.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRoll, applyTurn, buildTurnGraph, newGame } from "../../supabase/functions/_shared/engine/index.ts";
import { TurnBuilder } from "../../web/src/game/turn-builder.ts";
import { CheckerLayout, pointSlot } from "../../web/src/game/layout.ts";
import { build } from "../engine/helpers.ts";
import { mulberry32 } from "../engine/helpers.ts";

test("первый ход 6-5: ходить можно только с головы, на сумму — одной шашкой", () => {
  const s = newGame("white");
  const g = buildTurnGraph(s.position, "white", [6, 5], true);
  const tb = new TurnBuilder(g, s.position, "white");
  assert.deepEqual([...tb.sources()], [24]);
  const d = tb.destinations(24);
  assert.deepEqual([...d.keys()].sort((a, b) => a - b), [13, 18, 19]);
  assert.equal(d.get(13)!.length, 2, "на 13 — двумя шагами одной шашкой");
  assert.ok(tb.apply(d.get(13)!));
  assert.ok(tb.complete);
  assert.equal(tb.position.points[12], 1);
});

test("отмена и сброс возвращают позицию; недопустимый шаг не применяется", () => {
  const s = newGame("white");
  const g = buildTurnGraph(s.position, "white", [6, 5], true);
  const tb = new TurnBuilder(g, s.position, "white");
  assert.equal(tb.apply([{ from: 24, to: 20, die: 4 }]), false);
  tb.apply([{ from: 24, to: 18, die: 6 }]);
  assert.equal(tb.complete, false);
  assert.deepEqual(tb.usedDice, [6]);
  assert.deepEqual(tb.undo(), { from: 24, to: 18, die: 6 });
  assert.deepEqual(tb.position, s.position);
  tb.apply([{ from: 24, to: 18, die: 6 }, { from: 18, to: 13, die: 5 }]);
  tb.reset();
  assert.deepEqual(tb.position, s.position);
});

test("выброс доступен как назначение 0", () => {
  const p = build({ white: { 3: 2, 1: 13 }, black: { 24: 15 } });
  const tb = new TurnBuilder(buildTurnGraph(p, "white", [3, 1], false), p, "white");
  assert.ok(tb.destinations(3).has(0));
});

test("любой путь через TurnBuilder принимается сервером (300 партий)", () => {
  const rnd = mulberry32(99);
  for (let k = 0; k < 300; k++) {
    let s = newGame(k % 2 ? "white" : "black");
    while (s.phase !== "finished") {
      const color = s.turn;
      const r = applyRoll(s, color, [1 + Math.floor(rnd() * 6), 1 + Math.floor(rnd() * 6)]);
      if (r.passed) {
        s = r.state;
        continue;
      }
      const tb = new TurnBuilder(r.graph, r.state.position, color);
      const layout = new CheckerLayout(r.state.position);
      while (!tb.complete) {
        const src = [...tb.sources()];
        const from = src[Math.floor(rnd() * src.length)];
        const dest = [...tb.destinations(from).values()];
        const path = dest[Math.floor(rnd() * dest.length)];
        assert.ok(tb.apply(path));
        for (const m of path) layout.move(color, m.from, m.to);
        if (rnd() < 0.15) {
          const m = tb.undo()!;
          layout.unmove(color, m.from, m.to);
        }
      }
      assert.ok(layout.matches(tb.position), "раскладка шашек совпадает с позицией");
      s = applyTurn(r.state, color, tb.moves);
    }
  }
});

test("доска со стороны игрока: голова справа вверху, дом справа внизу, голова соперника слева внизу", () => {
  assert.deepEqual([pointSlot("white", 24).row, pointSlot("white", 24).col], ["top", 11]);
  assert.deepEqual([pointSlot("white", 1).row, pointSlot("white", 1).col], ["bottom", 11]);
  assert.deepEqual([pointSlot("white", 12).row, pointSlot("white", 12).col], ["bottom", 0]);
  // для чёрных их голова (абсолютный 12) — тоже справа вверху
  assert.deepEqual([pointSlot("black", 12).row, pointSlot("black", 12).col], ["top", 11]);
  assert.deepEqual([pointSlot("black", 13).row, pointSlot("black", 13).col], ["bottom", 11]);
});

test("раскладка: id шашек сохраняются при ходе, стопка из 15 помещается в ряд", () => {
  const s = newGame("white");
  const l = new CheckerLayout(s.position);
  const before = l.sprites("white").find((x) => x.place === 24 && x.index === 14)!;
  l.move("white", 24, 18);
  const after = l.sprites("white").find((x) => x.id === before.id)!;
  assert.equal(after.place, 18);
  const head = l.sprites("white").filter((x) => x.place === 12);
  const ys = head.map((x) => x.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 372 - 62 + 1);
});
