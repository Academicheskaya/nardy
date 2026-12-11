/**
 * Настройки игрока и «последняя комната» — хранятся только на телефоне.
 * В тестовом режиме хранятся в sessionStorage, чтобы у двух вкладок
 * были разные имена и разные «продолжить игру».
 */
export interface Settings {
  nickname: string;
  sound: boolean;
  chatSound: boolean;
}

const DEFAULTS: Settings = { nickname: "", sound: true, chatSound: true };

let area: "local" | "session" = "local";
export function useSessionStorage() {
  area = "session";
}

const storage = (): Storage => (area === "session" ? sessionStorage : localStorage);

function read<T>(key: string, fallback: T): T {
  try {
    const raw = storage().getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    /* недоступно — ничего страшного */
  }
}

type Listener = () => void;
const listeners = new Set<Listener>();
let cache: Settings | null = null;

export const settings = {
  get(): Settings {
    return (cache ??= read("nardy.settings", DEFAULTS));
  },
  set(patch: Partial<Settings>) {
    cache = { ...settings.get(), ...patch };
    write("nardy.settings", cache);
    listeners.forEach((l) => l());
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

/** Незавершённая комната, в которую можно вернуться с главного экрана. */
export const lastRoom = {
  get(): string | null {
    return read<{ id: string | null }>("nardy.lastRoom", { id: null }).id;
  },
  set(id: string | null) {
    write("nardy.lastRoom", { id });
  },
};

/** Сколько сообщений чата прочитано в комнате (для счётчика непрочитанных). */
export const readMarks = {
  get(roomId: string): number {
    return read<Record<string, number>>("nardy.readMarks", {})[roomId] ?? 0;
  },
  set(roomId: string, count: number) {
    const all = read<Record<string, number>>("nardy.readMarks", {});
    all[roomId] = count;
    write("nardy.readMarks", all);
  },
};
