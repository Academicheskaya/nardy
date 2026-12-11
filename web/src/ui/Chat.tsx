/**
 * Чат — выдвижная панель снизу. Доска над ней остаётся видимой и
 * кликабельной; закрытие панели не трогает партию.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { GameController } from "../state/game-controller.ts";

export const QUICK_PHRASES = [
  "Привет!",
  "Удачной игры!",
  "Отличный ход!",
  "Красиво!",
  "Повезло!",
  "Сейчас отыграюсь!",
  "Твой ход!",
  "Подожди немного.",
  "Спасибо за игру!",
  "Сыграем ещё?",
];

const EMOJI = ["😀", "😂", "😉", "😎", "🤔", "😅", "😮", "😢", "😤", "👍", "👏", "🙏", "🔥", "🎲", "🍀", "☕", "🏆", "❤️"];

const time = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit" });

/** Высота экранной клавиатуры iPhone — чтобы поле ввода не пряталось под ней. */
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty("--kb", `${inset}px`);
    };
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    update();
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.documentElement.style.setProperty("--kb", "0px");
    };
  }, []);
}

export function ChatSheet({ c, action }: { c: GameController; action: preact.ComponentChildren }) {
  const [text, setText] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useKeyboardInset();

  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [c.messages.length, emojiOpen, expanded]);

  const send = (kind: "text" | "quick" | "emoji", body: string) => {
    void c.sendMessage(kind, body);
  };

  const submit = (e: Event) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    const onlyEmoji = /^(\p{Extended_Pictographic}|️|‍|\s)+$/u.test(body);
    send(onlyEmoji ? "emoji" : "text", body);
    setText("");
    input.current?.focus();
  };

  const noOpponent = !c.room?.guestId;

  return (
    <section class={`chat-sheet ${expanded ? "expanded" : ""}`} role="dialog" aria-label="Чат">
      <button class="sheet-grip" onClick={() => setExpanded(!expanded)} aria-label={expanded ? "Свернуть чат" : "Развернуть чат"}>
        <span />
      </button>
      <header class="chat-head">
        <div class="chat-title">
          <h2>Чат</h2>
          <span>{c.opponentName}</span>
        </div>
        <div class="chat-head-actions">
          {action}
          <button class="icon-btn dark" onClick={() => c.setChatOpen(false)} aria-label="Закрыть чат">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </header>

      <div class="messages" ref={list}>
        {!c.messages.length && <p class="chat-empty">Сообщений пока нет. Поздоровайтесь!</p>}
        {c.messages.map((m) => {
          const mine = m.senderId === c.me;
          return (
            <div key={m.id} class={`bubble ${mine ? "mine" : "theirs"} ${m.kind === "emoji" ? "emoji" : ""} ${m.id.startsWith("draft-") ? "sending" : ""}`}>
              <span class="body">{m.body}</span>
              <time>{time.format(m.createdAt)}</time>
            </div>
          );
        })}
      </div>

      <div class="quick" role="list">
        {QUICK_PHRASES.map((p) => (
          <button key={p} role="listitem" class="chip" disabled={noOpponent} onClick={() => send("quick", p)}>{p}</button>
        ))}
      </div>

      {emojiOpen && (
        <div class="emoji-grid">
          {EMOJI.map((e) => (
            <button key={e} class="emoji-btn" disabled={noOpponent} onClick={() => send("emoji", e)} aria-label={`Отправить ${e}`}>
              {e}
            </button>
          ))}
        </div>
      )}

      <form class="composer" onSubmit={submit}>
        <button type="button" class={`icon-btn dark ${emojiOpen ? "on" : ""}`} onClick={() => setEmojiOpen(!emojiOpen)} aria-label="Эмодзи">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M8.5 14.5c1.8 2 5.2 2 7 0" />
            <circle cx="9" cy="10" r=".6" class="fill" />
            <circle cx="15" cy="10" r=".6" class="fill" />
          </svg>
        </button>
        <input
          ref={input}
          value={text}
          maxLength={500}
          enterKeyHint="send"
          placeholder={noOpponent ? "Соперник ещё не подключился" : "Сообщение"}
          disabled={noOpponent}
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onFocus={() => setEmojiOpen(false)}
        />
        <button type="submit" class="send-btn" disabled={!text.trim()} aria-label="Отправить">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" /></svg>
        </button>
      </form>
    </section>
  );
}
