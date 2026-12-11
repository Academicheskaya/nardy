/**
 * Комната: ожидание соперника (приглашение) и игровой экран.
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import { opponent } from "../../../supabase/functions/_shared/engine/index.ts";
import { LocalBackend } from "../net/local-backend.ts";
import { GameController } from "../state/game-controller.ts";
import { useObservable } from "../state/observable.ts";
import { navigate, useBackend } from "./app-context.ts";
import { Board, CheckerDot } from "./Board.tsx";
import { ChatSheet } from "./Chat.tsx";
import { BackIcon, Case, plural, TestModeNote } from "./screens.tsx";

export function RoomScreen({ roomId }: { roomId: string }) {
  const backend = useBackend();
  const controller = useMemo(() => new GameController(backend, roomId), [roomId]);
  useEffect(() => {
    void controller.start();
    return () => controller.stop();
  }, [controller]);
  const c = useObservable(controller)!;

  if (c.loading) {
    return (
      <main class="screen center">
        <Case small />
        <p class="status-line">Открываю игру…</p>
      </main>
    );
  }
  if (c.fatal || !c.room) {
    return (
      <main class="screen center">
        <div class="sheet-card narrow">
          <p class="lead">{c.fatal ?? "Комната не найдена"}</p>
          <button class="btn primary" onClick={() => navigate("/", true)}>На главную</button>
        </div>
      </main>
    );
  }
  if (c.room.status === "closed" && (!c.game || c.game.state.phase !== "finished")) {
    return (
      <main class="screen center">
        <div class="sheet-card narrow">
          <p class="lead">Эта игра завершена: один из игроков покинул комнату.</p>
          <button class="btn primary" onClick={() => navigate("/new", true)}>Новая игра</button>
          <button class="btn secondary on-light" onClick={() => navigate("/", true)}>На главную</button>
        </div>
      </main>
    );
  }
  if (!c.game) return <Lobby c={c} />;
  return <GameScreen c={c} />;
}

// ───────────── ожидание соперника ─────────────

function Lobby({ c }: { c: GameController }) {
  const backend = useBackend();
  const room = c.room!;
  const url = backend.inviteUrl(room.inviteToken);
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator.share === "function";

  const share = async () => {
    try {
      await navigator.share({ title: "Нарды", text: "Сыграем в длинные нарды? Нажми на ссылку:", url });
    } catch {
      /* пользователь закрыл меню */
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const colorText = room.hostColor === "random" ? "Цвет выпадет случайно" : room.hostColor === "white" ? "Вы играете белыми" : "Вы играете чёрными";
  const firstText = room.firstPlayerMode === "roll"
    ? "Первый ход разыграем броском кубика"
    : room.firstPlayerMode === "host"
    ? "Первый ход — ваш"
    : "Первый ход — за соперником";

  const headText = headRuleText(room.headRule);

  return (
    <main class="screen lobby">
      <header class="screen-header">
        <button class="icon-btn" onClick={() => navigate("/")} aria-label="На главную"><BackIcon /></button>
        <h1>Новая игра</h1>
        <span class="icon-btn-spacer" />
      </header>
      <Case small />
      <div class="sheet-card">
        <h2 class="waiting">Ждём соперника</h2>
        <p class="hint">Отправьте ссылку другу. Как только он её откроет, игра начнётся.</p>
        <div class="invite-link" onClick={copy}>{url}</div>
        {canShare && <button class="btn primary" onClick={share}>Пригласить игрока</button>}
        <button class={`btn ${canShare ? "secondary on-light" : "primary"}`} onClick={copy}>
          {copied ? "Ссылка скопирована" : "Скопировать ссылку"}
        </button>
        <ul class="room-facts">
          <li>{colorText}</li>
          <li>{firstText}</li>
          <li>{headText}</li>
        </ul>
      </div>
      <TestModeNote />
    </main>
  );
}

function headRuleText(rule: string | undefined) {
  return rule === "any_double"
    ? "Две шашки с головы на первом ходу — при любом дубле"
    : "Две шашки с головы на первом ходу — только при 6-6, 4-4, 3-3";
}

// ───────────── игровой экран ─────────────

function statusLine(c: GameController): string {
  const s = c.game!.state;
  if (s.phase === "finished") return s.winner === c.myColor ? "Победа!" : "Партия окончена";
  if (c.connection === "offline") return "Нет связи — переподключаюсь…";
  if (!c.isMyTurn) {
    return s.phase === "moving" ? `${c.opponentName} ходит` : `Ход соперника`;
  }
  if (s.phase === "awaiting_roll") return "Ваш ход — бросайте кубики";
  if (c.rolling) return "Бросок…";
  if (c.builder?.complete) return "Ход собран — нажмите «Готово»";
  return c.selected !== null ? "Куда поставить? Пункты подсвечены" : "Выберите шашку";
}

function PrimaryAction({ c, compact = false }: { c: GameController; compact?: boolean }) {
  const s = c.game!.state;
  if (s.phase === "finished") return null;
  if (c.isMyTurn && s.phase === "awaiting_roll") {
    return (
      <button class={`btn primary ${compact ? "small" : ""}`} onClick={() => c.roll()} disabled={!c.canRoll}>
        Бросить кубики
      </button>
    );
  }
  if (c.isMyTurn && s.phase === "moving") {
    return (
      <button class={`btn primary ${compact ? "small" : ""}`} onClick={() => c.confirm()} disabled={!c.canConfirm}>
        Готово
      </button>
    );
  }
  if (compact) return null;
  return <button class="btn primary" disabled>Ход соперника</button>;
}

function GameScreen({ c }: { c: GameController }) {
  const [menu, setMenu] = useState(false);
  const s = c.game!.state;
  const [mine, theirs] = c.score;
  const oppColor = opponent(c.myColor);
  const finished = s.phase === "finished";
  const oppTurn = !finished && s.turn === oppColor;

  return (
    <main class={`screen game ${c.chatOpen ? "chat-open" : ""}`}>
      <header class="game-top">
        <button class="icon-btn" onClick={() => navigate("/")} aria-label="В меню (партия сохранится)"><BackIcon /></button>
        <div class={`player-chip ${oppTurn ? "active" : ""}`}>
          <CheckerDot color={oppColor} />
          <span class="name">{c.opponentName}</span>
          <span class={`presence ${c.opponentOnline ? "on" : "off"}`}>{c.opponentOnline ? "в сети" : "не в сети"}</span>
        </div>
        <div class="score" aria-label={`Счёт: вы ${mine}, соперник ${theirs}`}>
          <span>{mine}</span>
          <i>:</i>
          <span>{theirs}</span>
        </div>
        <button class="icon-btn chat-btn" onClick={() => c.setChatOpen(!c.chatOpen)} aria-label={`Чат${c.unread ? `, новых: ${c.unread}` : ""}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg>
          {c.unread > 0 && <span class="badge">{c.unread > 9 ? "9+" : c.unread}</span>}
        </button>
        <button class="icon-btn" onClick={() => setMenu(true)} aria-label="Меню партии">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" class="fill" /><circle cx="12" cy="12" r="1.6" class="fill" /><circle cx="19" cy="12" r="1.6" class="fill" /></svg>
        </button>
      </header>
      {c.connection === "offline" && <div class="offline-strip">Нет связи. Партия сохранена на сервере — продолжим, когда сеть вернётся.</div>}

      <div class="board-wrap">
        <Board c={c} />
        {c.notice && <div class={`toast ${c.notice.tone}`} role="status">{c.notice.text}</div>}
        {c.startRollsFor === c.game!.id && c.game!.startRolls && <StartRolls c={c} />}
      </div>

      <section class="game-bottom">
        <div class={`player-chip me ${c.isMyTurn ? "active" : ""}`}>
          <CheckerDot color={c.myColor} />
          <span class="name">{c.myName}</span>
          <span class="status">{statusLine(c)}</span>
        </div>
        {finished ? (
          <GameOver c={c} />
        ) : (
          <div class="controls">
            <button class="btn secondary" onClick={() => c.undo()} disabled={!c.builder?.canUndo || c.busy}>
              Отменить
            </button>
            <PrimaryAction c={c} />
          </div>
        )}
      </section>

      {c.chatOpen && <ChatSheet c={c} action={<PrimaryAction c={c} compact />} />}
      {menu && <GameMenu c={c} onClose={() => setMenu(false)} />}
    </main>
  );
}

function StartRolls({ c }: { c: GameController }) {
  const rolls = c.game!.startRolls!;
  const last = rolls[rolls.length - 1];
  const mine = c.myColor === "white" ? last.white : last.black;
  const theirs = c.myColor === "white" ? last.black : last.white;
  const iStart = c.game!.state.firstPlayer === c.myColor;
  useEffect(() => {
    const t = setTimeout(() => c.dismissStartRolls(), 4500);
    return () => clearTimeout(t);
  }, []);
  return (
    <div class="board-card start-rolls" onClick={() => c.dismissStartRolls()}>
      <h3>Розыгрыш первого хода</h3>
      <p>
        У вас {mine}, у соперника {theirs}.
        {rolls.length > 1 && ` Перебрасывали ${rolls.length - 1} ${plural(rolls.length - 1, "раз", "раза", "раз")}.`}
      </p>
      <p class="strong">{iStart ? "Вы ходите первым." : "Первым ходит соперник."}</p>
    </div>
  );
}

function GameOver({ c }: { c: GameController }) {
  const s = c.game!.state;
  const won = s.winner === c.myColor;
  const voted = c.room!.rematchVotes.includes(c.me);
  const oppVoted = !!c.opponentId && c.room!.rematchVotes.includes(c.opponentId);
  const [mine, theirs] = c.score;
  const kind = s.resultPoints === 2 ? "Марс — 2 очка" : "Ойн — 1 очко";
  const roomClosed = c.room!.status === "closed";
  return (
    <div class={`game-over ${won ? "won" : "lost"}`}>
      <h3>{won ? "Победа!" : "Поражение"}</h3>
      <p>{kind}</p>
      <p class="tally-line">Счёт в этой комнате: {mine} : {theirs}</p>
      {roomClosed ? (
        <p class="hint">Соперник вышел из комнаты.</p>
      ) : voted ? (
        <p class="hint">Ждём согласия соперника…</p>
      ) : oppVoted ? (
        <p class="hint">{c.opponentName} хочет сыграть ещё.</p>
      ) : null}
      <div class="card-actions">
        {!roomClosed && !voted && <button class="btn primary" onClick={() => c.rematch()}>Сыграть ещё</button>}
        <button class="btn secondary on-light" onClick={() => c.setChatOpen(true)}>Чат</button>
        <button
          class="btn quiet dark"
          onClick={async () => {
            await c.leave();
            navigate("/new", true);
          }}
        >
          Новая партия с другим
        </button>
      </div>
    </div>
  );
}

function GameMenu({ c, onClose }: { c: GameController; onClose: () => void }) {
  const backend = useBackend();
  const [confirmResign, setConfirmResign] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const local = backend instanceof LocalBackend ? backend : null;
  const [offline, setOffline] = useState(local?.isOffline() ?? false);
  const finished = c.game!.state.phase === "finished";
  const remaining = 15 - c.game!.state.position.off[c.myColor];
  return (
    <div class="menu-backdrop" onClick={onClose}>
      <div class="menu-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Меню партии">
        <p class="menu-info">
          Вам осталось вывести {remaining} {plural(remaining, "шашку", "шашки", "шашек")}.
          <br />
          {headRuleText(c.game!.state.headRule)}.
        </p>
        {!finished && (
          confirmResign ? (
            <button class="menu-item danger" onClick={() => { void c.resign(); onClose(); }}>Да, сдаться</button>
          ) : (
            <button class="menu-item" onClick={() => setConfirmResign(true)}>Сдаться</button>
          )
        )}
        <button class="menu-item" onClick={() => navigate("/")}>Выйти в меню (партия сохранится)</button>
        {confirmLeave ? (
          <button
            class="menu-item danger"
            onClick={async () => {
              await c.leave();
              navigate("/", true);
            }}
          >
            Да, закрыть комнату навсегда
          </button>
        ) : (
          <button class="menu-item" onClick={() => setConfirmLeave(true)}>Покинуть комнату</button>
        )}
        {local && (
          <button
            class="menu-item test"
            onClick={() => {
              local.setOffline(!offline);
              setOffline(!offline);
            }}
          >
            {offline ? "Тест: включить сеть" : "Тест: отключить сеть"}
          </button>
        )}
        <button class="menu-item cancel" onClick={onClose}>Закрыть</button>
      </div>
    </div>
  );
}
