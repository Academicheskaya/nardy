/**
 * Точка входа веб-приложения «Нарды».
 */
import { render } from "preact";
import { SUPABASE_KEY, SUPABASE_URL, TEST_MODE } from "./config.ts";
import { LocalBackend } from "./net/local-backend.ts";
import { SupabaseBackend } from "./net/supabase-backend.ts";
import type { Backend } from "./net/protocol.ts";
import { useSessionStorage } from "./state/settings.ts";
import { unlockAudio } from "./state/sound.ts";
import { BackendContext, useRoute } from "./ui/app-context.ts";
import { RoomScreen } from "./ui/Room.tsx";
import { HistoryScreen, Home, Joining, JoinByLink, NewGame, SettingsScreen } from "./ui/screens.tsx";
import "./ui/styles.css";

// Настоящий сервер Supabase — если он настроен (см. config.ts);
// иначе тестовый режим: «сервер» внутри браузера, второй игрок — вторая вкладка.
const backend: Backend = TEST_MODE ? new LocalBackend() : new SupabaseBackend(SUPABASE_URL, SUPABASE_KEY);
if (backend.kind === "local") useSessionStorage();

function App() {
  const [page, arg] = useRoute();
  let screen;
  switch (page) {
    case "new":
      screen = <NewGame />;
      break;
    case "join":
      screen = arg ? <Joining key={arg} token={arg} /> : <JoinByLink />;
      break;
    case "room":
      screen = arg ? <RoomScreen key={arg} roomId={arg} /> : <Home />;
      break;
    case "settings":
      screen = <SettingsScreen />;
      break;
    case "history":
      screen = <HistoryScreen />;
      break;
    default:
      screen = <Home />;
  }
  return <BackendContext.Provider value={backend}>{screen}</BackendContext.Provider>;
}

// Ссылка вида …/?t=КОД (для будущей страницы-приглашения) → экран присоединения.
const t = new URLSearchParams(location.search).get("t");
if (t && /^[A-Za-z0-9]{10,40}$/.test(t)) {
  history.replaceState(null, "", location.pathname + `#/join/${t}`);
}

addEventListener("pointerdown", unlockAudio, { once: true });
render(<App />, document.getElementById("app")!);

// Офлайн-кэш — только для настоящего сайта (не внутри чужих страниц-превью).
if ("serviceWorker" in navigator && location.protocol === "https:" && window.top === window.self) {
  navigator.serviceWorker.register("./sw.js").catch(() => {});
}
