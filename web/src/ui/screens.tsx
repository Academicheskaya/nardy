/**
 * Экраны вне партии: главный, новая игра, присоединение, настройки, история.
 */
import { useEffect, useState } from "preact/hooks";
import type { ColorChoice, FirstPlayerMode, HeadRule, HistoryEntry } from "../net/protocol.ts";
import { ApiError } from "../net/protocol.ts";
import { lastRoom, settings } from "../state/settings.ts";
import { navigate, useBackend, useSettings } from "./app-context.ts";

/** Закрытый кейс нард — главный образ приложения. */
export function Case({ small = false }: { small?: boolean }) {
  return (
    <div class={`case ${small ? "small" : ""}`} aria-hidden="true">
      <div class="case-lid">
        <div class="case-panel">
          <span class="case-title">Нарды</span>
        </div>
      </div>
      <div class="case-latch" />
    </div>
  );
}

export function TestModeNote() {
  const backend = useBackend();
  if (backend.kind !== "local") return null;
  return (
    <p class="test-note">
      Тестовый режим без сервера. Второй игрок — другая вкладка этого же браузера: откройте в ней ссылку-приглашение.
    </p>
  );
}

export function Home() {
  const resume = lastRoom.get();
  return (
    <main class="screen home">
      <Case />
      <nav class="actions">
        {resume && (
          <button class="btn primary" onClick={() => navigate(`/room/${resume}`)}>
            Продолжить игру
          </button>
        )}
        <button class={`btn ${resume ? "secondary" : "primary"}`} onClick={() => navigate("/new")}>
          Новая игра
        </button>
        <button class="btn secondary" onClick={() => navigate("/join")}>
          Присоединиться по ссылке
        </button>
        <div class="actions-row">
          <button class="btn quiet" onClick={() => navigate("/history")}>История</button>
          <button class="btn quiet" onClick={() => navigate("/settings")}>Настройки</button>
        </div>
      </nav>
      <TestModeNote />
    </main>
  );
}

export function BackIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>;
}

function Header({ title }: { title: string }) {
  return (
    <header class="screen-header">
      <button class="icon-btn" onClick={() => navigate("/", true)} aria-label="На главную">
        <BackIcon />
      </button>
      <h1>{title}</h1>
      <span class="icon-btn-spacer" />
    </header>
  );
}

function NameField({ value, onInput }: { value: string; onInput: (v: string) => void }) {
  return (
    <label class="field">
      <span>Ваше имя в игре</span>
      <input
        value={value}
        maxLength={24}
        autoComplete="nickname"
        enterKeyHint="done"
        placeholder="Например, Аня"
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
      />
    </label>
  );
}

function Segmented<T extends string>(
  { label, value, options, onChange }: {
    label: string;
    value: T;
    options: Array<[T, string]>;
    onChange: (v: T) => void;
  },
) {
  return (
    <fieldset class="segmented">
      <legend>{label}</legend>
      <div class="seg-row">
        {options.map(([v, text]) => (
          <button type="button" key={v} class={v === value ? "seg on" : "seg"} aria-pressed={v === value} onClick={() => onChange(v)}>
            {v === "white" && <span class="checker-dot white" />}
            {v === "black" && <span class="checker-dot black" />}
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function NewGame() {
  const backend = useBackend();
  const s = useSettings();
  const [name, setName] = useState(s.nickname);
  const [color, setColor] = useState<ColorChoice>("white");
  const [first, setFirst] = useState<FirstPlayerMode>("roll");
  const [headRule, setHeadRule] = useState<HeadRule>("classic");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async (e: Event) => {
    e.preventDefault();
    if (!name.trim()) return setError("Введите имя — его увидит соперник.");
    setBusy(true);
    setError(null);
    settings.set({ nickname: name.trim() });
    try {
      const snap = await backend.createRoom({ nickname: name, color, firstPlayer: first, headRule });
      lastRoom.set(snap.room.id);
      navigate(`/room/${snap.room.id}`, true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Не удалось создать игру. Проверьте интернет.");
      setBusy(false);
    }
  };

  return (
    <main class="screen form-screen">
      <Header title="Новая игра" />
      <form class="sheet-card" onSubmit={create}>
        <NameField value={name} onInput={setName} />
        <Segmented
          label="Мой цвет"
          value={color}
          onChange={setColor}
          options={[["white", "Белые"], ["black", "Чёрные"], ["random", "Случайно"]]}
        />
        <Segmented
          label="Кто ходит первым"
          value={first}
          onChange={setFirst}
          options={[["roll", "Бросок кубика"], ["host", "Я"], ["guest", "Соперник"]]}
        />
        <Segmented
          label="Первый дубль: две шашки с головы"
          value={headRule}
          onChange={setHeadRule}
          options={[["classic", "6‑6, 4‑4, 3‑3"], ["any_double", "Любой"]]}
        />
        {error && <p class="form-error">{error}</p>}
        <button class="btn primary" type="submit" disabled={busy}>
          {busy ? "Создаю…" : "Создать игру"}
        </button>
      </form>
    </main>
  );
}

/** Достаёт код приглашения из ссылки или возвращает сам код. */
export function parseInvite(input: string): string | null {
  const s = input.trim();
  const m = s.match(/join\/([A-Za-z0-9]{10,40})/) ?? s.match(/[?&]t=([A-Za-z0-9]{10,40})/) ??
    s.match(/^([A-Za-z0-9]{10,40})$/);
  return m ? m[1] : null;
}

export function JoinByLink() {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const go = (e: Event) => {
    e.preventDefault();
    const token = parseInvite(link);
    if (!token) return setError("Не похоже на приглашение. Скопируйте ссылку целиком.");
    navigate(`/join/${token}`, true);
  };
  const paste = async () => {
    try {
      setLink(await navigator.clipboard.readText());
      setError(null);
    } catch {
      setError("Не удалось вставить автоматически. Нажмите на поле и выберите «Вставить».");
    }
  };
  return (
    <main class="screen form-screen">
      <Header title="По ссылке" />
      <form class="sheet-card" onSubmit={go}>
        <label class="field">
          <span>Ссылка-приглашение от друга</span>
          <input
            value={link}
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="Вставьте ссылку"
            onInput={(e) => setLink((e.target as HTMLInputElement).value)}
          />
        </label>
        {typeof navigator.clipboard?.readText === "function" && (
          <button type="button" class="btn secondary on-light" onClick={paste}>Вставить из буфера</button>
        )}
        {error && <p class="form-error">{error}</p>}
        <button class="btn primary" type="submit">Присоединиться</button>
      </form>
    </main>
  );
}

/** Открыта ссылка-приглашение: спрашиваем имя (если нужно) и входим в комнату. */
export function Joining({ token }: { token: string }) {
  const backend = useBackend();
  const s = useSettings();
  const [name, setName] = useState(s.nickname);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  const [busy, setBusy] = useState(!!s.nickname);

  const join = async (nickname: string) => {
    setBusy(true);
    setError(null);
    try {
      const snap = await backend.joinRoom(token, nickname);
      lastRoom.set(snap.room.id);
      navigate(`/room/${snap.room.id}`, true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? { code: err.code, text: err.message }
          : { code: "network", text: "Нет соединения. Проверьте интернет и попробуйте ещё раз." },
      );
      setBusy(false);
    }
  };

  useEffect(() => {
    if (s.nickname) void join(s.nickname);
  }, [token]);

  if (error && error.code !== "bad_nickname") {
    const startNew = ["room_closed", "room_expired", "room_full"].includes(error.code);
    return (
      <main class="screen form-screen">
        <Header title="Приглашение" />
        <div class="sheet-card">
          <p class="lead">{error.text}</p>
          {startNew ? (
            <button class="btn primary" onClick={() => navigate("/new", true)}>Создать новую игру</button>
          ) : (
            <button class="btn primary" onClick={() => join(name || s.nickname)}>Попробовать ещё раз</button>
          )}
          <button class="btn secondary on-light" onClick={() => navigate("/", true)}>На главную</button>
        </div>
      </main>
    );
  }

  if (busy) {
    return (
      <main class="screen center">
        <Case small />
        <p class="status-line">Подключаюсь к игре…</p>
      </main>
    );
  }

  return (
    <main class="screen form-screen">
      <Header title="Вас пригласили" />
      <form
        class="sheet-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError({ code: "bad_nickname", text: "Введите имя — его увидит соперник." });
          settings.set({ nickname: name.trim() });
          void join(name.trim());
        }}
      >
        <p class="lead">Друг зовёт сыграть в длинные нарды. Как вас представить?</p>
        <NameField value={name} onInput={setName} />
        {error && <p class="form-error">{error.text}</p>}
        <button class="btn primary" type="submit">Присоединиться</button>
      </form>
    </main>
  );
}

export function SettingsScreen() {
  const s = useSettings();
  const backend = useBackend();
  return (
    <main class="screen form-screen">
      <Header title="Настройки" />
      <div class="sheet-card">
        <NameField value={s.nickname} onInput={(v) => settings.set({ nickname: v })} />
        <p class="hint">Новое имя появится в следующих играх.</p>
        <Toggle label="Звуки игры" hint="Кубики, шашки, победа" on={s.sound} onChange={(v) => settings.set({ sound: v })} />
        <Toggle label="Звук сообщений" hint="Когда соперник пишет в чат" on={s.chatSound} onChange={(v) => settings.set({ chatSound: v })} />
        {backend.kind === "local" && <p class="hint">В тестовом режиме у каждой вкладки свои настройки.</p>}
      </div>
    </main>
  );
}

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" class="toggle-row" role="switch" aria-checked={on} onClick={() => onChange(!on)}>
      <span class="toggle-text">
        <span>{label}</span>
        <small>{hint}</small>
      </span>
      <span class={on ? "switch on" : "switch"} />
    </button>
  );
}

export function HistoryScreen() {
  const backend = useBackend();
  const [items, setItems] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    backend.history().then(setItems).catch(() => setError("Не удалось загрузить историю. Проверьте интернет."));
  }, []);
  const wins = items?.filter((i) => i.won).length ?? 0;
  const losses = items ? items.length - wins : 0;
  const fmt = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  return (
    <main class="screen form-screen">
      <Header title="История" />
      <div class="sheet-card">
        {error && <p class="form-error">{error}</p>}
        {!items && !error && <p class="hint">Загружаю…</p>}
        {items && (
          <div class="tally">
            <div><strong>{wins}</strong><span>{plural(wins, "победа", "победы", "побед")}</span></div>
            <div><strong>{losses}</strong><span>{plural(losses, "поражение", "поражения", "поражений")}</span></div>
          </div>
        )}
        {items && !items.length && <p class="hint">Здесь появятся ваши партии. Сыграйте первую!</p>}
        <ul class="history">
          {items?.map((h) => (
            <li key={h.gameId}>
              <span class={h.won ? "result win" : "result loss"}>{h.won ? "Победа" : "Поражение"}</span>
              <span class="who">{h.opponentName}</span>
              <span class="meta">
                {h.points === 2 ? "марс" : "ойн"}, {fmt.format(h.finishedAt)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

export function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
