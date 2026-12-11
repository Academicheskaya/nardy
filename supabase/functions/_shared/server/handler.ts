/**
 * HTTP-обработчик серверной функции «game».
 *
 * Принимает POST с JSON { action: "...", ...параметры } и токеном игрока
 * в заголовке Authorization. Отвечает JSON:
 *   { ok: результат }                         — успех;
 *   { error: { code, message } }              — понятная игроку ошибка (HTTP 200);
 *   { error: { code: "unauthorized", ... } }  — нет входа (HTTP 401).
 * Не зависит от Deno — поэтому проверяется автотестами в Node.
 */
import { GameServer } from "./core.ts";
import { ApiError, type Store } from "./types.ts";

export interface HandlerDeps {
  store: Store;
  /** Проверить токен из запроса и вернуть id игрока (или null). */
  authenticate(req: Request): Promise<string | null>;
  now?: () => number;
}

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const MAX_BODY = 16 * 1024;

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : NaN);

export async function handleRequest(req: Request, deps: HandlerDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return reply(405, { error: { code: "method", message: "Только POST" } });

  const userId = await deps.authenticate(req).catch(() => null);
  if (!userId) return reply(401, { error: { code: "unauthorized", message: "Нужно войти заново" } });

  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) throw new Error("too big");
    body = JSON.parse(text);
    if (!body || typeof body !== "object") throw new Error("not object");
  } catch {
    return reply(400, { error: { code: "bad_request", message: "Неверный запрос" } });
  }

  const server = new GameServer({ store: deps.store, now: deps.now });
  try {
    let result: unknown;
    switch (body.action) {
      case "create_room":
        result = await server.createRoom(userId, {
          nickname: str(body.nickname),
          color: str(body.color) as never,
          firstPlayer: str(body.firstPlayer) as never,
          headRule: (body.headRule === undefined ? undefined : str(body.headRule)) as never,
        });
        break;
      case "join_room":
        result = await server.joinRoom(userId, str(body.token), str(body.nickname));
        break;
      case "get_state":
        result = await server.getState(userId, str(body.roomId));
        break;
      case "leave_room":
        result = await server.leaveRoom(userId, str(body.roomId));
        break;
      case "rematch":
        result = await server.rematch(userId, str(body.roomId));
        break;
      case "roll":
        result = await server.roll(userId, str(body.gameId), int(body.expectedVersion), str(body.actionId));
        break;
      case "submit_turn":
        result = await server.submitTurn(userId, str(body.gameId), int(body.expectedVersion), str(body.actionId), body.moves);
        break;
      case "resign":
        result = await server.resign(userId, str(body.gameId), int(body.expectedVersion), str(body.actionId));
        break;
      case "send_message":
        result = await server.sendMessage(userId, str(body.roomId), str(body.kind) as never, str(body.body), str(body.clientMsgId));
        break;
      case "history":
        result = await server.history(userId);
        break;
      default:
        throw new ApiError("bad_request", "Неизвестное действие");
    }
    return reply(200, { ok: result });
  } catch (e) {
    if (e instanceof ApiError) return reply(200, { error: { code: e.code, message: e.message } });
    console.error("game function error:", e);
    return reply(500, { error: { code: "internal", message: "Ошибка сервера. Попробуйте ещё раз." } });
  }
}
