/**
 * Автотесты правил длинных нард.
 * Запуск: npm test   (из корня проекта)
 */
import {
  describe,
  test,
} from "node:test";
import assert from "node:assert/strict";
import {
  allTurnSequences,
  applyRoll,
  applyTurn,
  buildTurnGraph,
  type Color,
  type Dice,
  firstSteps,
  type GameState,
  headLimitFor,
  initialPosition,
  newGame,
  type Position,
  resign,
  RuleError,
  toAbs,
  toRel,
  validateTurn,
} from "../../supabase/functions/_shared/engine/index.ts";
import {
  build,
  key,
  keys,
  rel,
  relView,
} from "./helpers.ts";

/** Все различные итоговые позиции хода (в относительном виде игрока). */
function finals(p: Position, color: Color, dice: Dice, first: boolean) {
  const g = buildTurnGraph(p, color, dice, first);
  const set = new Set<string>();
  for (const seq of allTurnSequences(g)) {
    set.add(JSON.stringify(relView(validateTurn(g, p, color, seq), color)));
  }
  return { graph: g, finals: [...set].sort() };
}

const W: Color = "white", B: Color = "black";

describe("Доска и координаты", () => {
  test("начальная расстановка: белые на 24, чёрные на 12, по 15", () => {
    const p = initialPosition();
    assert.equal(p.points[23], 15);
    assert.equal(p.points[11], -15);
    assert.equal(p.points.filter((v) => v !== 0).length, 2);
  });

  test("относительные координаты чёрных: голова 24 = абсолютный 12, дом 1..6 = 13..18", () => {
    assert.equal(toAbs(B, 24), 12);
    assert.equal(toAbs(B, 1), 13);
    assert.equal(toAbs(B, 6), 18);
    assert.equal(toAbs(B, 13), 1);
    for (let r = 1; r <= 24; r++) {
      assert.equal(toRel(B, toAbs(B, r)), r);
      assert.equal(toAbs(W, r), r);
    }
  });

  test("оба игрока движутся в одну сторону: чёрные 12→1, затем 24→13", () => {
    const p = build({ white: { 24: 15 }, black: { 13: 1, 24: 14 } }); // чёрная шашка на абс. 1
    const g = buildTurnGraph(p, B, [2, 1], false);
    // с абс. 1 (rel 13) чёрные идут на абс. 24/23 — но 24 занят белыми
    const steps = keys(firstSteps(g));
    assert.ok(steps.includes(key({ from: 1, to: 23, die: 2 })));
    assert.ok(!steps.some((s) => s.startsWith("1>24")));
  });
});

describe("Снятие с головы", () => {
  test("обычный первый ход 6-5: с головы уходит только одна шашка", () => {
    const { finals: f, graph } = finals(initialPosition(), W, [6, 5], true);
    assert.equal(graph.movesPerTurn, 2);
    assert.deepEqual(f, [JSON.stringify({ 13: 1, 24: 14 })]);
  });

  test("первый ход 6-6 у белых: две шашки на 18 (дальше мешает голова чёрных)", () => {
    const p = initialPosition();
    assert.equal(headLimitFor(p, W, [6, 6], true), 2);
    const { finals: f, graph } = finals(p, W, [6, 6], true);
    assert.equal(graph.movesPerTurn, 2);
    assert.deepEqual(f, [JSON.stringify({ 18: 2, 24: 13 })]);
  });

  test("первый ход 4-4: две шашки с головы, обе встают на 16", () => {
    const { finals: f, graph } = finals(initialPosition(), W, [4, 4], true);
    assert.equal(graph.movesPerTurn, 4);
    assert.deepEqual(f, [JSON.stringify({ 16: 2, 24: 13 })]);
  });

  test("первый ход 3-3: две шашки с головы, все четыре тройки сыграны", () => {
    const { finals: f, graph } = finals(initialPosition(), W, [3, 3], true);
    assert.equal(graph.movesPerTurn, 4);
    assert.deepEqual(
      f,
      [JSON.stringify({ 15: 1, 21: 1, 24: 13 }), JSON.stringify({ 18: 2, 24: 13 })].sort(),
    );
  });

  test("первый ход 5-5: исключения нет, одна шашка проходит 24→4", () => {
    const p = initialPosition();
    assert.equal(headLimitFor(p, W, [5, 5], true), 1);
    const { finals: f } = finals(p, W, [5, 5], true);
    assert.deepEqual(f, [JSON.stringify({ 4: 1, 24: 14 })]);
  });

  test("первый ход 2-2 и 1-1: одна шашка с головы", () => {
    assert.deepEqual(finals(initialPosition(), W, [2, 2], true).finals, [JSON.stringify({ 16: 1, 24: 14 })]);
    assert.deepEqual(finals(initialPosition(), W, [1, 1], true).finals, [JSON.stringify({ 20: 1, 24: 14 })]);
  });

  test("после 5-5 белых чёрные при 4-4 снимают одну шашку и играют одну четвёрку", () => {
    let s = newGame(W);
    s = applyRoll(s, W, [5, 5]).state;
    s = applyTurn(s, W, [rel(W, 24, 19, 5), rel(W, 19, 14, 5), rel(W, 14, 9, 5), rel(W, 9, 4, 5)]);
    assert.equal(headLimitFor(s.position, B, [4, 4], true), 1);
    const { finals: f, graph } = finals(s.position, B, [4, 4], true);
    assert.equal(graph.movesPerTurn, 1);
    assert.deepEqual(f, [JSON.stringify({ 20: 1, 24: 14 })]);
  });

  test("после 2-2 белых чёрные при 5-5 снимают одну шашку и играют три пятёрки", () => {
    let s = newGame(W);
    s = applyRoll(s, W, [2, 2]).state;
    s = applyTurn(s, W, [rel(W, 24, 22, 2), rel(W, 22, 20, 2), rel(W, 20, 18, 2), rel(W, 18, 16, 2)]);
    const { finals: f, graph } = finals(s.position, B, [5, 5], true);
    assert.equal(graph.movesPerTurn, 3);
    assert.deepEqual(f, [JSON.stringify({ 9: 1, 24: 14 })]);
  });

  test("после 5-5 белых чёрные при 3-3 снимают две шашки (упираются в голову белых)", () => {
    let s = newGame(W);
    s = applyRoll(s, W, [5, 5]).state;
    s = applyTurn(s, W, [rel(W, 24, 19, 5), rel(W, 19, 14, 5), rel(W, 14, 9, 5), rel(W, 9, 4, 5)]);
    assert.equal(headLimitFor(s.position, B, [3, 3], true), 2);
    assert.equal(finals(s.position, B, [3, 3], true).graph.movesPerTurn, 4);
  });

  test("первый ход чёрных 6-6: две шашки на свой 18-й пункт", () => {
    let s = newGame(W);
    s = applyRoll(s, W, [6, 5]).state;
    s = applyTurn(s, W, [rel(W, 24, 18, 6), rel(W, 18, 13, 5)]);
    const { finals: f } = finals(s.position, B, [6, 6], true);
    assert.deepEqual(f, [JSON.stringify({ 18: 2, 24: 13 })]);
  });

  test("на втором ходу 6-6 исключение уже не действует", () => {
    const p = build({ white: { 24: 14, 13: 1 }, black: { 24: 14, 13: 1 } });
    assert.equal(headLimitFor(p, W, [6, 6], false), 1);
    const g = buildTurnGraph(p, W, [6, 6], false);
    for (const seq of allTurnSequences(g)) {
      assert.ok(seq.filter((m) => m.from === 24).length <= 1, "с головы больше одной шашки");
    }
  });
});

describe("Движение и блокировка", () => {
  test("нельзя вставать на пункт, где есть даже одна шашка соперника", () => {
    // белая шашка на 10, чёрная одиночная на белом 7
    const p = build({ white: { 24: 14, 10: 1 }, black: { 24: 14 /* голова чёрных */, [toRel(B, 7)]: 1 } });
    const g = buildTurnGraph(p, W, [3, 1], false);
    assert.ok(!firstSteps(g).some((m) => m.to === 7));
  });

  test("запрещён блок из 6 пунктов, если впереди нет шашек соперника", () => {
    // белые на 15..19 и шашка на 23; ход 23→20 строит блок 15..20
    const p = build({ white: { 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 23: 1, 24: 9 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [3, 2], false);
    assert.ok(!firstSteps(g).some((m) => m.from === 23 && m.to === 20));
  });

  test("блок из 6 разрешён, если хотя бы одна шашка соперника уже впереди", () => {
    // чёрная шашка на абсолютном 14 (= их пункт 2) уже прошла белые 15..20
    const p = build({ white: { 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 23: 1, 24: 9 }, black: { 24: 14, 2: 1 } });
    const g = buildTurnGraph(p, W, [3, 2], false);
    assert.ok(firstSteps(g).some((m) => m.from === 23 && m.to === 20 && m.die === 3));
  });

  test("блок запрещён и «пробегом»: промежуточный шаг тоже проверяется", () => {
    const p = build({ white: { 15: 1, 16: 1, 17: 1, 18: 1, 19: 1, 23: 1, 24: 9 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [3, 2], false);
    // Независимая проверка: после КАЖДОГО шага ни в одном варианте нет 6 занятых подряд 15..20.
    for (const seq of allTurnSequences(g)) {
      let view = relView(p, W);
      for (const m of seq) {
        view = { ...view };
        view[m.from] -= 1;
        if (m.to) view[m.to] = (view[m.to] ?? 0) + 1;
        const prime = [15, 16, 17, 18, 19, 20].every((r) => (view[r] ?? 0) > 0);
        assert.ok(!prime, `блок 15..20 построен ходом ${keys(seq).join(" ")}`);
      }
    }
    // а через 21 (сначала 2, потом 3) дойти до 18 можно
    assert.ok(allTurnSequences(g).some((s) => keys(s).join() === keys([rel(W, 23, 21, 2), rel(W, 21, 18, 3)]).join()));
  });
});

describe("Обязательность ходов", () => {
  test("если сыграть можно только один кубик — обязателен больший", () => {
    // белый бегун на 10, остальные 14 на 1, чёрная шашка на белом 2.
    // 10→5 (5): потом тройка 5→2 закрыта; 10→7 (3): пятёрка 7→2 закрыта. Играется только больший — 5.
    const p = build({ white: { 10: 1, 1: 14 }, black: { [toRel(B, 2)]: 1, 24: 14 } });
    const g = buildTurnGraph(p, W, [5, 3], false);
    assert.equal(g.movesPerTurn, 1);
    assert.deepEqual(keys(firstSteps(g)), keys([rel(W, 10, 5, 5)]));
  });

  test("если можно сыграть оба кубика — нельзя остановиться после одного", () => {
    // бегун на 11; 11→6 закрыт чёрными, значит только 11→5 (6), затем выброс с 5 (5)
    const p = build({ white: { 11: 1, 1: 14 }, black: { [toRel(B, 6)]: 1, 24: 14 } });
    const g = buildTurnGraph(p, W, [6, 5], false);
    assert.equal(g.movesPerTurn, 2);
    assert.deepEqual(keys(firstSteps(g)), keys([rel(W, 11, 5, 6)]));
    assert.throws(() => validateTurn(g, p, W, [rel(W, 11, 5, 6)]), (e: RuleError) => e.code === "incomplete_turn");
    validateTurn(g, p, W, [rel(W, 11, 5, 6), rel(W, 5, 0, 5)]);
  });

  test("порядок кубиков, ведущий к неполному ходу, недоступен", () => {
    // Если сыграть 6 бегуном (20→14), пятёрку сыграть нечем: 14→9 и 8→3 закрыты.
    // Такой первый шаг тупиковый и в граф не попадает: 6 играется шашкой 8→2, 5 — бегуном 20→15.
    const p = build({ white: { 20: 1, 8: 1, 1: 13 }, black: { [toRel(B, 9)]: 1, [toRel(B, 3)]: 1, 24: 13 } });
    const g = buildTurnGraph(p, W, [6, 5], false);
    assert.equal(g.movesPerTurn, 2);
    for (const seq of allTurnSequences(g)) assert.equal(seq.length, 2);
  });

  test("дубль даёт четыре хода", () => {
    const p = build({ white: { 24: 10, 20: 5 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [1, 1], false);
    assert.equal(g.movesPerTurn, 4);
    for (const seq of allTurnSequences(g)) assert.equal(seq.length, 4);
  });

  test("дубль, когда сыграть можно только часть: играется максимум", () => {
    // одна белая шашка на 7 вне дома, путь 7→5→3→1 закрыт на 3 чёрными; остальные в доме на 1
    const p = build({ white: { 7: 1, 1: 14 }, black: { [toRel(B, 3)]: 1, 24: 14 } });
    const g = buildTurnGraph(p, W, [2, 2], false);
    // 7→5 (все дома), затем выброс? с 5 кубиком 2 — 5→3 закрыт; с 1 на 2 — нельзя (есть выше)
    assert.equal(g.movesPerTurn, 1);
  });

  test("нет ни одного хода — ход сгорает и переходит сопернику", () => {
    // белый бегун на 13, 13-6=7 и 13-5=8 закрыты; остальные белые на 1 (не все дома — выброс нельзя)
    const p = build({ white: { 13: 1, 1: 14 }, black: { [toRel(B, 7)]: 1, [toRel(B, 8)]: 1, 24: 13 } });
    const s: GameState = { ...newGame(W), position: p, hasMoved: { white: true, black: true } };
    const out = applyRoll(s, W, [6, 5]);
    assert.equal(out.passed, true);
    assert.equal(out.state.turn, B);
    assert.equal(out.state.phase, "awaiting_roll");
    assert.deepEqual(out.state.lastTurn?.moves, []);
  });
});

describe("Выброс шашек", () => {
  test("нельзя выбрасывать, пока не все шашки в доме", () => {
    const p = build({ white: { 7: 1, 6: 2, 1: 12 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [6, 1], false);
    assert.ok(!firstSteps(g).some((m) => m.to === 0));
  });

  test("точное очко снимает шашку с соответствующего пункта", () => {
    const p = build({ white: { 6: 2, 3: 3, 1: 10 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [6, 3], false);
    const steps = keys(firstSteps(g));
    assert.ok(steps.includes(key(rel(W, 6, 0, 6))));
    assert.ok(steps.includes(key(rel(W, 3, 0, 3))));
  });

  test("большее очко снимает с наивысшего занятого пункта, если выше пусто", () => {
    const p = build({ white: { 4: 2, 2: 3, 1: 10 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [6, 5], false);
    const steps = keys(firstSteps(g));
    assert.ok(steps.includes(key(rel(W, 4, 0, 6))));
    assert.ok(!steps.includes(key(rel(W, 2, 0, 6))), "с 2 нельзя, пока есть шашки на 4");
  });

  test("меньшим очком при шашках выше нельзя снять с младшего пункта — только ход внутри дома", () => {
    const p = build({ white: { 6: 1, 1: 14 }, black: { 24: 15 } });
    const g = buildTurnGraph(p, W, [5, 4], false);
    const s = keys(firstSteps(g));
    assert.ok(s.includes(key(rel(W, 6, 1, 5))));
    assert.ok(s.includes(key(rel(W, 6, 2, 4))));
    assert.ok(!s.includes(key(rel(W, 1, 0, 5))));
  });

  test("выброс работает и для чёрных (их дом — абсолютные 13..18)", () => {
    const p = build({ white: { 24: 15 }, black: { 6: 1, 1: 14 } });
    const g = buildTurnGraph(p, B, [6, 1], false);
    assert.ok(keys(firstSteps(g)).includes(key({ from: 18, to: 0, die: 6 })));
  });
});

describe("Окончание партии", () => {
  const endPos = (blackOff: number) =>
    build({
      white: { 2: 1 },
      black: blackOff === 15 ? {} : { 24: 15 - blackOff },
      off: { white: 14, black: blackOff },
    });

  test("последняя шашка выброшена — победа белых, марс (2 очка), если чёрные ничего не вывели", () => {
    const s: GameState = { ...newGame(W), position: endPos(0), hasMoved: { white: true, black: true } };
    const r = applyRoll(s, W, [3, 1]);
    const done = applyTurn(r.state, W, [rel(W, 2, 0, 3)]);
    assert.equal(done.phase, "finished");
    assert.equal(done.winner, W);
    assert.equal(done.resultPoints, 2);
  });

  test("ойн (1 очко), если соперник вывел хотя бы одну шашку", () => {
    const p = build({ white: { 2: 1 }, black: { 1: 10 }, off: { white: 14, black: 5 } });
    const s: GameState = { ...newGame(W), position: p, hasMoved: { white: true, black: true } };
    const done = applyTurn(applyRoll(s, W, [2, 5]).state, W, [rel(W, 2, 0, 5)]);
    assert.equal(done.winner, W);
    assert.equal(done.resultPoints, 1);
  });

  test("после победы ходить нельзя", () => {
    const s: GameState = { ...newGame(W), position: endPos(0), hasMoved: { white: true, black: true } };
    const done = applyTurn(applyRoll(s, W, [3, 1]).state, W, [rel(W, 2, 0, 3)]);
    assert.throws(() => applyRoll(done, B, [1, 2]), (e: RuleError) => e.code === "game_finished");
  });

  test("сдача: соперник побеждает", () => {
    const s = resign(newGame(W), W);
    assert.equal(s.winner, B);
    assert.equal(s.phase, "finished");
  });
});

describe("Автомат партии и защита от некорректных действий", () => {
  test("нельзя бросать и ходить вне очереди", () => {
    const s = newGame(W);
    assert.throws(() => applyRoll(s, B, [1, 2]), (e: RuleError) => e.code === "not_your_turn");
    assert.throws(() => applyTurn(s, W, []), (e: RuleError) => e.code === "not_rolled");
  });

  test("нельзя бросить дважды", () => {
    const s = applyRoll(newGame(W), W, [6, 5]).state;
    assert.throws(() => applyRoll(s, W, [1, 1]), (e: RuleError) => e.code === "already_rolled");
  });

  test("подделанный ход отклоняется (чужой кубик, чужая шашка, лишний шаг)", () => {
    const s = applyRoll(newGame(W), W, [6, 5]).state;
    assert.throws(() => applyTurn(s, W, [rel(W, 24, 20, 4), rel(W, 20, 15, 5)]), RuleError);
    assert.throws(() => applyTurn(s, W, [{ from: 12, to: 6, die: 6 }, { from: 6, to: 1, die: 5 }]), RuleError);
    assert.throws(
      () => applyTurn(s, W, [rel(W, 24, 18, 6), rel(W, 18, 13, 5), rel(W, 13, 8, 5)]),
      RuleError,
    );
    assert.throws(() => applyTurn(s, W, [rel(W, 24, 18, 6), rel(W, 24, 19, 5)]), RuleError, "две с головы");
  });

  test("корректный ход меняет очередь и сохраняет историю для анимации", () => {
    const s = applyRoll(newGame(W), W, [6, 5]).state;
    const n = applyTurn(s, W, [rel(W, 24, 18, 6), rel(W, 18, 13, 5)]);
    assert.equal(n.turn, B);
    assert.equal(n.phase, "awaiting_roll");
    assert.equal(n.hasMoved.white, true);
    assert.equal(n.lastTurn?.moves.length, 2);
  });
});
