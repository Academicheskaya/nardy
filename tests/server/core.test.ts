/**
 * Тесты игрового сервера: комнаты, приглашения, защита ходов, чат, реванш.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { GameServer } from "../../supabase/functions/_shared/server/core.ts";
import { MemoryStore } from "../../supabase/functions/_shared/server/memory-store.ts";
import { ApiError } from "../../supabase/functions/_shared/server/types.ts";
import { buildTurnGraph, type Dice, type Move } from "../../supabase/functions/_shared/engine/index.ts";

const code = (c: string) => (e: unknown) => e instanceof ApiError && e.code === c;

function setup(diceQueue: Dice[] = []) {
  const store = new MemoryStore();
  let t = 1_000_000;
  const server = new GameServer({
    store,
    now: () => t,
    dice: () => diceQueue.shift() ?? [6, 5],
  });
  return { store, server, tick: (ms: number) => (t += ms) };
}

let n = 0;
const aid = () => `action-${++n}-xxxxxxxx`;

async function startedRoom(diceQueue: Dice[] = [], firstPlayer: "host" | "guest" | "roll" = "host") {
  const ctx = setup(diceQueue);
  const created = await ctx.server.createRoom("host", { nickname: "Аня", color: "white", firstPlayer });
  const joined = await ctx.server.joinRoom("guest", created.room.inviteToken, "Борис");
  return { ...ctx, room: joined.room, game: joined.game! };
}

/** Первый законный полный ход из графа. */
function anyTurn(game: { state: any }): Move[] {
  const s = game.state;
  const g = buildTurnGraph(s.position, s.turn, s.dice, !s.hasMoved[s.turn]);
  const moves: Move[] = [];
  let node = 0;
  while (!g.nodes[node].terminal) {
    const [from, to, die, next] = g.nodes[node].edges[0];
    moves.push({ from, to, die });
    node = next;
  }
  return moves;
}

describe("Комнаты и приглашения", () => {
  test("создание комнаты: длинный случайный токен, статус «ожидание»", async () => {
    const { server } = setup();
    const a = await server.createRoom("u1", { nickname: " Аня ", color: "random", firstPlayer: "roll" });
    const b = await server.createRoom("u1", { nickname: "Аня", color: "random", firstPlayer: "roll" });
    assert.equal(a.room.status, "waiting");
    assert.equal(a.room.hostName, "Аня");
    assert.equal(a.room.inviteToken.length, 22);
    assert.notEqual(a.room.inviteToken, b.room.inviteToken);
  });

  test("второй игрок присоединяется — партия создаётся, цвета по выбору хозяина", async () => {
    const { room, game } = await startedRoom();
    assert.equal(room.status, "active");
    assert.equal(game.whiteId, "host");
    assert.equal(game.blackId, "guest");
    assert.equal(game.state.turn, "white"); // начинает хозяин
  });

  test("розыгрыш первого хода сохраняется для анимации", async () => {
    const { game } = await startedRoom([], "roll");
    assert.ok(game.startRolls && game.startRolls.length >= 1);
    const last = game.startRolls!.at(-1)!;
    assert.equal(game.state.turn, last.white > last.black ? "white" : "black");
  });

  test("третий игрок не может войти, хозяин и гость могут вернуться по той же ссылке", async () => {
    const { server, room } = await startedRoom();
    await assert.rejects(server.joinRoom("stranger", room.inviteToken, "Вера"), code("room_full"));
    assert.equal((await server.joinRoom("guest", room.inviteToken, "x")).room.id, room.id);
    assert.equal((await server.joinRoom("host", room.inviteToken, "x")).room.id, room.id);
  });

  test("несуществующее, устаревшее и закрытое приглашение", async () => {
    const { server, tick } = setup();
    await assert.rejects(server.joinRoom("g", "NoSuchToken123456", "Г"), code("room_not_found"));
    await assert.rejects(server.joinRoom("g", "../../etc", "Г"), code("room_not_found"));
    const r = await server.createRoom("h", { nickname: "Х", color: "white", firstPlayer: "host" });
    tick(8 * 24 * 3600 * 1000);
    await assert.rejects(server.joinRoom("g", r.room.inviteToken, "Г"), code("room_expired"));
    const r2 = await server.createRoom("h", { nickname: "Х", color: "white", firstPlayer: "host" });
    await server.leaveRoom("h", r2.room.id);
    await assert.rejects(server.joinRoom("g", r2.room.inviteToken, "Г"), code("room_closed"));
  });

  test("посторонний не видит чужую комнату", async () => {
    const { server, room } = await startedRoom();
    await assert.rejects(server.getState("stranger", room.id), code("room_not_found"));
  });
});

describe("Ходы: проверка на сервере", () => {
  test("бросок делает сервер; ход вне очереди запрещён", async () => {
    const { server, game } = await startedRoom([[3, 1]]);
    await assert.rejects(server.roll("guest", game.id, game.version, aid()), code("not_your_turn"));
    const g = await server.roll("host", game.id, game.version, aid());
    assert.deepEqual(g.state.dice, [3, 1]);
    assert.equal(g.version, 2);
  });

  test("повтор того же запроса не перебрасывает кубики", async () => {
    const { server, game } = await startedRoom([[3, 1], [6, 6]]);
    const id = aid();
    const a = await server.roll("host", game.id, game.version, id);
    const b = await server.roll("host", game.id, game.version, id);
    assert.deepEqual(b.state.dice, [3, 1]);
    assert.equal(b.version, a.version);
  });

  test("одновременные действия: устаревшая версия отклоняется", async () => {
    const { server, game } = await startedRoom();
    await server.roll("host", game.id, game.version, aid());
    await assert.rejects(server.roll("host", game.id, game.version, aid()), code("version_conflict"));
  });

  test("посторонний не может ходить", async () => {
    const { server, game } = await startedRoom();
    await assert.rejects(server.roll("stranger", game.id, game.version, aid()), code("forbidden"));
  });

  test("недопустимый и неполный ход отклоняются, корректный — принимается", async () => {
    const { server, game } = await startedRoom([[6, 5]]);
    const g = await server.roll("host", game.id, game.version, aid());
    await assert.rejects(
      server.submitTurn("host", g.id, g.version, aid(), [{ from: 24, to: 18, die: 6 }, { from: 24, to: 19, die: 5 }]),
      code("illegal_move"),
    );
    await assert.rejects(
      server.submitTurn("host", g.id, g.version, aid(), [{ from: 24, to: 18, die: 6 }]),
      code("incomplete_turn"),
    );
    await assert.rejects(server.submitTurn("host", g.id, g.version, aid(), "мусор"), code("bad_moves"));
    await assert.rejects(
      server.submitTurn("host", g.id, g.version, aid(), [{ from: 24, to: 18, die: 9 }]),
      code("bad_moves"),
    );
    const done = await server.submitTurn("host", g.id, g.version, aid(), [
      { from: 24, to: 18, die: 6 },
      { from: 18, to: 13, die: 5 },
    ]);
    assert.equal(done.state.turn, "black");
    assert.equal(done.version, 3);
  });

  test("сдача завершает партию и засчитывает победу сопернику", async () => {
    const { server, store, game, room } = await startedRoom();
    const g = await server.resign("host", game.id, game.version, aid());
    assert.equal(g.state.phase, "finished");
    assert.equal(g.state.winner, "black");
    assert.equal((await store.getRoom(room.id))!.wins["guest"], 1);
    const h = await server.history("guest");
    assert.equal(h.length, 1);
    assert.equal(h[0].won, true);
    assert.equal(h[0].opponentName, "Аня");
  });
});

describe("Реванш", () => {
  test("новая партия только когда согласны оба; цвета меняются, начинает бывший «чёрный»", async () => {
    const { server, game, room } = await startedRoom();
    await assert.rejects(server.rematch("host", room.id), code("game_in_progress"));
    await server.resign("host", game.id, game.version, aid());
    const one = await server.rematch("host", room.id);
    assert.equal(one.game!.id, game.id, "пока голосовал один — партия прежняя");
    const both = await server.rematch("guest", room.id);
    assert.notEqual(both.game!.id, game.id);
    assert.equal(both.game!.whiteId, "guest");
    assert.equal(both.game!.blackId, "host");
    assert.equal(both.game!.state.turn, "white");
    assert.equal(both.room.gameCount, 2);
  });
});

describe("Чат", () => {
  test("сообщения видят только участники; повтор не дублирует", async () => {
    const { server, room } = await startedRoom();
    const m1 = await server.sendMessage("host", room.id, "text", "Привет!", "msg-00000001");
    const m2 = await server.sendMessage("host", room.id, "text", "Привет!", "msg-00000001");
    assert.equal(m1.id, m2.id);
    await assert.rejects(server.sendMessage("stranger", room.id, "text", "эй", "msg-00000002"), code("room_not_found"));
    const s = await server.getState("guest", room.id);
    assert.equal(s.messages.length, 1);
    assert.equal(s.messages[0].body, "Привет!");
  });

  test("пустые, слишком длинные и слишком частые сообщения отклоняются", async () => {
    const { server, room, tick } = await startedRoom();
    await assert.rejects(server.sendMessage("host", room.id, "text", "   ", "msg-00000010"), code("empty_message"));
    await assert.rejects(
      server.sendMessage("host", room.id, "text", "я".repeat(501), "msg-00000011"),
      code("message_too_long"),
    );
    for (let i = 0; i < 20; i++) await server.sendMessage("host", room.id, "quick", "Твой ход!", `msg-1000000${i}`);
    await assert.rejects(server.sendMessage("host", room.id, "text", "ещё", "msg-20000000"), code("rate_limited"));
    tick(61_000);
    await server.sendMessage("host", room.id, "emoji", "🎲", "msg-20000001");
  });

  test("до прихода соперника писать некому", async () => {
    const { server } = setup();
    const r = await server.createRoom("h", { nickname: "Х", color: "white", firstPlayer: "host" });
    await assert.rejects(server.sendMessage("h", r.room.id, "text", "эй", "msg-00000099"), code("no_opponent"));
  });
});

describe("Полная партия через сервер", () => {
  test("20 партий до конца с ходами по очереди", async () => {
    for (let k = 0; k < 20; k++) {
      const { server, game } = await startedRoom(
        Array.from({ length: 2000 }, () => [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)] as Dice),
        "roll",
      );
      let g = game;
      const id = (c: string) => (c === "white" ? g.whiteId : g.blackId);
      while (g.state.phase !== "finished") {
        const who = id(g.state.turn);
        g = await server.roll(who, g.id, g.version, aid());
        if (g.state.phase === "moving") g = await server.submitTurn(who, g.id, g.version, aid(), anyTurn(g));
      }
      assert.ok(g.finishedAt);
    }
  });
});

describe("Вариант правила головы", () => {
  test("выбор «любой дубль» сохраняется в комнате и в каждой партии, включая реванш", async () => {
    const { server } = setup();
    const created = await server.createRoom("host", { nickname: "Аня", color: "white", firstPlayer: "host", headRule: "any_double" });
    assert.equal(created.room.headRule, "any_double");
    const joined = await server.joinRoom("guest", created.room.inviteToken, "Борис");
    assert.equal(joined.game!.state.headRule, "any_double");
    await server.resign("host", joined.game!.id, joined.game!.version, aid());
    await server.rematch("host", created.room.id);
    const again = await server.rematch("guest", created.room.id);
    assert.equal(again.game!.state.headRule, "any_double");
  });

  test("по умолчанию — классика; неверное значение отклоняется", async () => {
    const { server } = setup();
    const r = await server.createRoom("h", { nickname: "Х", color: "white", firstPlayer: "host" });
    assert.equal(r.room.headRule, "classic");
    await assert.rejects(
      server.createRoom("h", { nickname: "Х", color: "white", firstPlayer: "host", headRule: "чит" as never }),
      code("bad_request"),
    );
  });
});
