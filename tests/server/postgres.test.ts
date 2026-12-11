/**
 * Проверка базы данных на настоящем Postgres (PGlite — Postgres в WebAssembly):
 *  • миграция supabase/migrations/*.sql применяется без ошибок;
 *  • GameServer с PostgresStore проходит те же сценарии, что и с памятью;
 *  • защита строк (RLS): посторонний не видит чужие комнаты, телефоны не могут писать;
 *  • политика приватного канала комнаты пускает только участников;
 *  • HTTP-обработчик функции «game» отвечает в ожидаемом формате.
 * Схемы auth/realtime, которые в Supabase уже есть, здесь заменены заглушками.
 */
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { GameServer } from "../../supabase/functions/_shared/server/core.ts";
import { type Db, PostgresStore } from "../../supabase/functions/_shared/server/postgres-store.ts";
import { handleRequest } from "../../supabase/functions/_shared/server/handler.ts";
import { ApiError } from "../../supabase/functions/_shared/server/types.ts";
import { buildTurnGraph, type Dice, type Move } from "../../supabase/functions/_shared/engine/index.ts";

const HOST = "11111111-1111-4111-8111-111111111111";
const GUEST = "22222222-2222-4222-8222-222222222222";
const STRANGER = "33333333-3333-4333-8333-333333333333";

const SUPABASE_STUBS = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create schema realtime;
  create table realtime.messages (id bigserial primary key, topic text, extension text);
  alter table realtime.messages enable row level security;
  create function realtime.topic() returns text language sql stable as
    $$ select current_setting('realtime.topic', true) $$;
  create publication supabase_realtime;
`;

let pg: PGlite;
let db: Db;
let store: PostgresStore;

before(async () => {
  pg = new PGlite();
  await pg.exec(SUPABASE_STUBS);
  const dir = new URL("../../supabase/migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(new URL(f, dir), "utf8"));
  }
  // В Supabase роли по умолчанию получают доступ к таблицам public; RLS ограничивает строки.
  await pg.exec(`
    grant usage on schema public, auth, realtime to authenticated, anon;
    grant all on all tables in schema public to authenticated, anon;
    revoke insert, update, delete on public.rooms, public.games, public.game_actions, public.messages from anon, authenticated;
    grant select on realtime.messages to authenticated;
    grant execute on function auth.uid(), realtime.topic() to authenticated;
    insert into auth.users values ('${HOST}'), ('${GUEST}'), ('${STRANGER}');
  `);
  db = { query: async (text, params = []) => (await pg.query(text, params as unknown[])).rows as never[] };
  store = new PostgresStore(db);
});

after(async () => {
  await pg?.close();
});

let n = 0;
const aid = () => `pg-action-${++n}-xxxx`;
const code = (c: string) => (e: unknown) => e instanceof ApiError && e.code === c;

function serverWith(dice: Dice[] = []) {
  return new GameServer({ store, dice: () => dice.shift() ?? [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)] });
}

function anyTurn(game: { state: any }): Move[] {
  const s = game.state;
  const g = buildTurnGraph(s.position, s.turn, s.dice, !s.hasMoved[s.turn], s.headRule);
  const moves: Move[] = [];
  let node = 0;
  while (!g.nodes[node].terminal) {
    const [from, to, die, next] = g.nodes[node].edges[Math.floor(Math.random() * g.nodes[node].edges.length)];
    moves.push({ from, to, die });
    node = next;
  }
  return moves;
}

async function asUser<T>(uid: string | null, fn: () => Promise<T>): Promise<T> {
  await pg.exec(`set role authenticated; set request.jwt.claim.sub = '${uid ?? ""}';`);
  try {
    return await fn();
  } finally {
    await pg.exec(`reset role; reset request.jwt.claim.sub;`);
  }
}

describe("Postgres: сценарии сервера", () => {
  test("комната, приглашение, третий лишний", async () => {
    const s = serverWith();
    const created = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host", headRule: "any_double" });
    const again = await store.getRoomByToken(created.room.inviteToken);
    assert.equal(again?.id, created.room.id);
    const joined = await s.joinRoom(GUEST, created.room.inviteToken, "Борис");
    assert.equal(joined.room.status, "active");
    assert.equal(joined.game?.state.headRule, "any_double");
    await assert.rejects(s.joinRoom(STRANGER, created.room.inviteToken, "Вера"), code("room_full"));
    await assert.rejects(s.getState(STRANGER, created.room.id), code("room_not_found"));
    await assert.rejects(s.getState(HOST, "не-uuid"), code("room_not_found"));
  });

  test("бросок, повтор запроса, конфликт версий, ход, сдача, история", async () => {
    const s = serverWith([[6, 5], [2, 3]]);
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host" });
    const { game } = await s.joinRoom(GUEST, room.inviteToken, "Борис");
    const id = aid();
    const rolled = await s.roll(HOST, game!.id, game!.version, id);
    assert.deepEqual(rolled.state.dice, [6, 5]);
    const repeat = await s.roll(HOST, game!.id, game!.version, id);
    assert.deepEqual(repeat.state.dice, [6, 5], "повтор не перебрасывает");
    await assert.rejects(s.roll(HOST, game!.id, game!.version, aid()), code("version_conflict"));
    await assert.rejects(
      s.submitTurn(HOST, game!.id, rolled.version, aid(), [{ from: 24, to: 18, die: 6 }]),
      code("incomplete_turn"),
    );
    const moved = await s.submitTurn(HOST, game!.id, rolled.version, aid(), [
      { from: 24, to: 18, die: 6 },
      { from: 18, to: 13, die: 5 },
    ]);
    assert.equal(moved.state.turn, "black");
    const fromDb = await store.getGame(game!.id);
    assert.equal(fromDb?.version, moved.version);
    const resigned = await s.resign(GUEST, game!.id, moved.version, aid());
    assert.equal(resigned.state.winner, "white");
    const hist = await s.history(HOST);
    assert.ok(hist.some((h) => h.gameId === game!.id && h.won));
    const roomAfter = await store.getRoom(room.id);
    assert.equal(roomAfter?.wins[HOST], 1);
  });

  test("одновременные ходы: из двух одинаковых запросов проходит один", async () => {
    const s = serverWith([[4, 1], [4, 1]]);
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host" });
    const { game } = await s.joinRoom(GUEST, room.inviteToken, "Борис");
    const results = await Promise.allSettled([
      s.roll(HOST, game!.id, game!.version, aid()),
      s.roll(HOST, game!.id, game!.version, aid()),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal((await store.getGame(game!.id))?.version, 2);
  });

  test("чат: сохранение, повтор, порядок, лимит", async () => {
    const s = serverWith();
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host" });
    await s.joinRoom(GUEST, room.inviteToken, "Борис");
    const a = await s.sendMessage(HOST, room.id, "text", "Привет!", "cm-0000001");
    const b = await s.sendMessage(HOST, room.id, "text", "Привет!", "cm-0000001");
    assert.equal(a.id, b.id);
    await s.sendMessage(GUEST, room.id, "emoji", "🎲", "cm-0000002");
    const snap = await s.getState(GUEST, room.id);
    assert.deepEqual(snap.messages.map((m) => m.body), ["Привет!", "🎲"]);
    assert.ok(Math.abs(snap.messages[0].createdAt - Date.now()) < 60_000);
  });

  test("реванш в Postgres: новая партия, цвета поменялись", async () => {
    const s = serverWith();
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host" });
    const { game } = await s.joinRoom(GUEST, room.inviteToken, "Борис");
    await s.resign(HOST, game!.id, game!.version, aid());
    await s.rematch(HOST, room.id);
    const r = await s.rematch(GUEST, room.id);
    assert.equal(r.game?.whiteId, GUEST);
    assert.equal(r.room.gameCount, 2);
  });

  test("полная партия до конца через Postgres", async () => {
    const s = serverWith();
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "random", firstPlayer: "roll" });
    let g = (await s.joinRoom(GUEST, room.inviteToken, "Борис")).game!;
    while (g.state.phase !== "finished") {
      const who = g.state.turn === "white" ? g.whiteId : g.blackId;
      g = await s.roll(who, g.id, g.version, aid());
      if (g.state.phase === "moving") g = await s.submitTurn(who, g.id, g.version, aid(), anyTurn(g));
    }
    assert.ok(g.finishedAt);
    assert.equal((await store.getGame(g.id))?.state.phase, "finished");
  });
});

describe("Postgres: защита строк (RLS)", () => {
  test("участники видят свою комнату, партию и чат; посторонний — ничего", async () => {
    const s = serverWith();
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host" });
    await s.joinRoom(GUEST, room.inviteToken, "Борис");
    await s.sendMessage(HOST, room.id, "text", "секрет", "cm-rls-001");
    const count = (uid: string | null, table: string) =>
      asUser(uid, async () =>
        Number((await pg.query<{ n: number }>(`select count(*)::int as n from public.${table} where ${table === "rooms" ? "id" : "room_id"} = $1`, [room.id])).rows[0].n)
      );
    assert.equal(await count(HOST, "rooms"), 1);
    assert.equal(await count(GUEST, "games"), 1);
    assert.equal(await count(GUEST, "messages"), 1);
    assert.equal(await count(STRANGER, "rooms"), 0);
    assert.equal(await count(STRANGER, "games"), 0);
    assert.equal(await count(STRANGER, "messages"), 0);
    assert.equal(await count(null, "rooms"), 0);
  });

  test("телефон не может писать в таблицы и вызывать commit_game напрямую", async () => {
    await asUser(HOST, async () => {
      await assert.rejects(pg.query(`update public.games set version = 999`), /permission denied/);
      await assert.rejects(
        pg.query(`insert into public.messages (id, room_id, sender_id, kind, body, client_msg_id)
                  values (gen_random_uuid(), gen_random_uuid(), '${HOST}', 'text', 'x', 'y')`),
        /permission denied/,
      );
      await assert.rejects(
        pg.query(`select public.commit_game(gen_random_uuid(), 1, 2, null, '{}'::jsonb, 'a', '${HOST}', 'roll', null)`),
        /permission denied/,
      );
    });
  });

  test("приватный канал room:<id> доступен только участникам", async () => {
    const s = serverWith();
    const { room } = await s.createRoom(HOST, { nickname: "Аня", color: "white", firstPlayer: "host" });
    await pg.exec(`insert into realtime.messages (topic, extension) values ('room:${room.id}', 'presence')`);
    const canRead = (uid: string, topic: string) =>
      asUser(uid, async () => {
        await pg.exec(`set realtime.topic = '${topic}'`);
        const r = await pg.query<{ n: number }>(`select count(*)::int as n from realtime.messages`);
        await pg.exec(`reset realtime.topic`);
        return Number(r.rows[0].n) > 0;
      });
    assert.equal(await canRead(HOST, `room:${room.id}`), true);
    assert.equal(await canRead(STRANGER, `room:${room.id}`), false);
    assert.equal(await canRead(HOST, `other:${room.id}`), false);
  });
});

describe("HTTP-обработчик функции game", () => {
  const call = (body: unknown, user: string | null = HOST, method = "POST") =>
    handleRequest(
      new Request("https://x/functions/v1/game", { method, body: method === "POST" ? JSON.stringify(body) : undefined }),
      { store, authenticate: async () => user },
    );

  test("CORS-предзапрос и запрет без входа", async () => {
    const opt = await call(null, HOST, "OPTIONS");
    assert.equal(opt.status, 200);
    assert.equal(opt.headers.get("Access-Control-Allow-Origin"), "*");
    const r = await call({ action: "history" }, null);
    assert.equal(r.status, 401);
  });

  test("создание комнаты и понятные ошибки", async () => {
    const ok = await (await call({ action: "create_room", nickname: "Аня", color: "white", firstPlayer: "roll" })).json();
    assert.equal(ok.ok.room.hostName, "Аня");
    const bad = await (await call({ action: "join_room", token: "NoSuchToken12345", nickname: "Б" }, GUEST)).json();
    assert.equal(bad.error.code, "room_not_found");
    const unknown = await (await call({ action: "взлом" })).json();
    assert.equal(unknown.error.code, "bad_request");
    const garbage = await handleRequest(new Request("https://x", { method: "POST", body: "{нет" }), {
      store,
      authenticate: async () => HOST,
    });
    assert.equal(garbage.status, 400);
  });
});
