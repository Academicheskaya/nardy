/**
 * Supabase Edge Function «game» — игровой сервер нард.
 *
 * Вся логика — в _shared/server (GameServer + движок правил). Здесь только
 * подключение к базе и проверка входа игрока.
 *
 * Переменные окружения Supabase подставляет сам:
 *   SUPABASE_URL, SUPABASE_DB_URL (+ ключи API).
 */
import postgres from "npm:postgres@3.4.5";
import { handleRequest } from "../_shared/server/handler.ts";
import { type Db, PostgresStore } from "../_shared/server/postgres-store.ts";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  prepare: false, // совместимо с пулом соединений Supabase
  max: Number(Deno.env.get("DB_POOL_MAX") ?? 3),
  idle_timeout: 20,
});

const db: Db = {
  query: (text, params = []) => sql.unsafe(text, params as never[]) as never,
};
const store = new PostgresStore(db);

/** Ключ API для обращения к сервису авторизации. */
function apiKey(req: Request): string {
  const fromRequest = req.headers.get("apikey");
  if (fromRequest) return fromRequest;
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (anon) return anon;
  try {
    return JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}").default ?? "";
  } catch {
    return "";
  }
}

/** Проверяем токен игрока у сервиса авторизации Supabase и получаем его id. */
async function authenticate(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return null;
  const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: auth, apikey: apiKey(req) },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return typeof user?.id === "string" ? user.id : null;
}

Deno.serve((req) => handleRequest(req, { store, authenticate }));
