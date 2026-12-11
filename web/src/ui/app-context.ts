import { createContext } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import type { Backend } from "../net/protocol.ts";
import { settings, type Settings } from "../state/settings.ts";

export const BackendContext = createContext<Backend | null>(null);
export const useBackend = () => useContext(BackendContext)!;

/** Простой маршрутизатор на #адресах: работает и с главного экрана iPhone. */
export function navigate(path: string, replace = false) {
  const url = `#${path}`;
  try {
    if (replace) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
    dispatchEvent(new HashChangeEvent("hashchange"));
  } catch {
    // в некоторых встроенных окнах история недоступна — меняем адрес напрямую
    location.hash = path;
  }
}

export function useRoute(): string[] {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    addEventListener("hashchange", on);
    addEventListener("popstate", on);
    return () => {
      removeEventListener("hashchange", on);
      removeEventListener("popstate", on);
    };
  }, []);
  return route;
}

export function useSettings(): Settings {
  const [s, set] = useState(settings.get());
  useEffect(() => settings.subscribe(() => set(settings.get())), []);
  return s;
}
