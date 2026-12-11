/**
 * Игровая доска: фон-картинка, подсветка допустимых ходов, шашки, кубики.
 * Шашки — HTML-элементы с постоянными id, поэтому перемещения анимируются.
 */
import type { Color } from "../../../supabase/functions/_shared/engine/index.ts";
import { BOARD, FIELD, pointSlot, stackCenter, TRAY } from "../game/layout.ts";
import type { GameController } from "../state/game-controller.ts";
import { boardImageUrl } from "./board-art.ts";
import { Dice } from "./Dice.tsx";

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

export function Board({ c }: { c: GameController }) {
  const viewer = c.myColor;
  const sprites = c.sprites();
  const sources = c.rolling ? new Set<number>() : c.sources;
  const targets = c.targets;
  const pos = c.displayPosition;
  const dv = c.diceView;
  const myTurn = c.isMyTurn;

  const counts = (abs: number) => (pos ? Math.abs(pos.points[abs - 1]) : 0);

  return (
    <div class="board" style={{ aspectRatio: `${BOARD.W} / ${BOARD.H}` }}>
      <img class="board-art" src={boardImageUrl()} alt="" draggable={false} />

      {/* Подсветка и области нажатия */}
      <svg class="board-overlay" viewBox={`0 0 ${BOARD.W} ${BOARD.H}`} aria-hidden="true">
        <defs>
          <radialGradient id="srcGlow" cx=".5" cy=".5" r=".5">
            <stop offset="0" stop-color="#F3D48C" stop-opacity=".75" />
            <stop offset="1" stop-color="#F3D48C" stop-opacity="0" />
          </radialGradient>
        </defs>
        {[...targets.keys()].filter((t) => t !== 0).map((abs) => {
          const { row, x } = pointSlot(viewer, abs);
          const n = counts(abs);
          const land = stackCenter(viewer, abs, n, n + 1);
          const h = BOARD.rowH * 0.86;
          const base = row === "top" ? FIELD.top : FIELD.bottom;
          const tip = row === "top" ? FIELD.top + h : FIELD.bottom - h;
          return (
            <g key={`t${abs}`} class="target" data-point={abs}>
              <path d={`M${x - BOARD.pw / 2 + 3} ${base} L${x} ${tip} L${x + BOARD.pw / 2 - 3} ${base} Z`} />
              <circle class="land" cx={land.x} cy={land.y} r={BOARD.r - 3} />
            </g>
          );
        })}
        {targets.has(0) && (
          <rect class="target-tray" data-point={0} x={TRAY.x + 3} y={BOARD.H / 2 + 6} width={TRAY.w - 6} height={FIELD.bottom - BOARD.H / 2 - 9} rx="7" />
        )}
        {[...sources].map((abs) => {
          const n = counts(abs);
          const top = stackCenter(viewer, abs, Math.max(0, n - 1), n);
          const sel = c.selected === abs;
          return <circle key={`s${abs}`} data-point={abs} class={sel ? "source selected" : "source"} cx={top.x} cy={top.y} r={BOARD.r + (sel ? 9 : 7)} />;
        })}
        {/* области нажатия: весь «столбик» пункта */}
        {Array.from({ length: 24 }, (_, i) => i + 1).map((abs) => {
          const { row, x } = pointSlot(viewer, abs);
          const y = row === "top" ? FIELD.top : BOARD.H / 2;
          return (
            <rect
              key={`h${abs}`}
              class="hit"
              data-hit={abs}
              x={x - BOARD.pw / 2}
              y={y}
              width={BOARD.pw}
              height={BOARD.H / 2 - FIELD.top}
              onClick={() => c.tap(abs)}
            />
          );
        })}
        <rect class="hit" data-hit={0} x={TRAY.x} y={BOARD.H / 2} width={TRAY.w} height={FIELD.bottom - BOARD.H / 2} onClick={() => c.tap(0)} />
      </svg>

      {/* Шашки */}
      <div class="checkers">
        {sprites.map((s) => {
          const size = pct(BOARD.r * 2, BOARD.W);
          const showCount = !s.off && s.count > 5 && s.index === s.count - 1;
          const z = s.id === c.lastMovedId ? 60 : s.off ? 1 + s.index : 2 + s.index;
          return s.off ? (
            <div
              key={s.id}
              class={`slab ${s.color}`}
              style={{
                left: pct(s.x - (TRAY.w / 2 - 8), BOARD.W),
                top: pct(s.y - 6, BOARD.H),
                width: pct(TRAY.w - 16, BOARD.W),
                height: pct(12, BOARD.H),
                zIndex: z,
              }}
            />
          ) : (
            <div
              key={s.id}
              class={`checker ${s.color}`}
              style={{ left: pct(s.x - BOARD.r, BOARD.W), top: pct(s.y - BOARD.r, BOARD.H), width: size, zIndex: z }}
            >
              {showCount && <span class="count">{s.count}</span>}
            </div>
          );
        })}
      </div>

      {dv && (
        <div class={`dice-tray ${dv.mine ? "mine" : "theirs"}`} aria-label={`Кубики: ${dv.dice[0]} и ${dv.dice[1]}`}>
          <Dice value={dv.dice[0]} used={dv.used[0]} rolling={c.rolling} seed={c.game!.version * 2} />
          <Dice value={dv.dice[1]} used={dv.used[1]} rolling={c.rolling} seed={c.game!.version * 2 + 1} />
          {c.doubleLeft !== null && c.doubleLeft > 0 && !c.rolling && <span class="double-left">×{c.doubleLeft}</span>}
        </div>
      )}
      {!dv && myTurn && c.game?.state.phase === "awaiting_roll" && (
        <button class="roll-on-board" onClick={() => c.roll()} disabled={!c.canRoll} aria-label="Бросить кубики">
          <span class="die-icon" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function CheckerDot({ color }: { color: Color }) {
  return <span class={`checker-dot ${color}`} aria-hidden="true" />;
}
