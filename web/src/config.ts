/**
 * Адрес сервера Supabase.
 *
 * Значения подставляются при сборке из переменных окружения:
 *   VITE_SUPABASE_URL  — адрес проекта, например https://abcdefgh.supabase.co
 *   VITE_SUPABASE_KEY  — публичный ключ (publishable / anon). Он не секретный:
 *                        данные защищены правилами доступа в базе.
 * На GitHub их задают в настройках репозитория (Variables), на компьютере —
 * в файле web/.env.local. Если адрес не задан или открыта ссылка с «?test»,
 * приложение работает в тестовом режиме без сервера.
 */
export const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL ?? "").trim();
export const SUPABASE_KEY = String(import.meta.env.VITE_SUPABASE_KEY ?? "").trim();

export const TEST_MODE = !SUPABASE_URL || !SUPABASE_KEY || new URLSearchParams(location.search).has("test");
