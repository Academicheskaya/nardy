/**
 * Неподвижная часть доски — рисуется один раз как SVG-картинка:
 * ореховая рама, поле из светлого дуба с текстурой, пункты (тёмно-зелёные
 * и бежевые), петли посередине, лоток для выброшенных шашек.
 * Картинка не перерисовывается во время анимации — это бережёт батарею.
 */
import { BOARD, FIELD, TRAY } from "../game/layout.ts";

const C = {
  walnut: "#4A2D1A",
  walnutLight: "#6B4228",
  oak: "#B7854F",
  oakLight: "#C99A62",
  green: "#22503C",
  greenEdge: "#173A2B",
  beige: "#E9D9BC",
  beigeEdge: "#CDB894",
  brass: "#C8A25A",
};

function triangles(): string {
  const out: string[] = [];
  const h = BOARD.rowH * 0.86;
  for (let col = 0; col < 12; col++) {
    const x0 = FIELD.left + col * BOARD.pw + (col >= 6 ? BOARD.bar : 0);
    const x1 = x0 + BOARD.pw;
    const cx = (x0 + x1) / 2;
    const inset = 3;
    // верх: острие вниз; низ: острие вверх. Цвета чередуются и напротив — разные.
    const topGreen = col % 2 === 0;
    for (const row of ["top", "bottom"] as const) {
      const green = row === "top" ? topGreen : !topGreen;
      const base = row === "top" ? FIELD.top : FIELD.bottom;
      const tip = row === "top" ? FIELD.top + h : FIELD.bottom - h;
      const fill = green ? "url(#ptGreen)" : "url(#ptBeige)";
      const edge = green ? C.greenEdge : C.beigeEdge;
      out.push(
        `<path d="M${x0 + inset} ${base} L${cx} ${tip} L${x1 - inset} ${base} Z" fill="${fill}" stroke="${edge}" stroke-width="1.5" stroke-linejoin="round"/>`,
        // тонкая инкрустация по центру пункта
        `<path d="M${cx} ${base + (row === "top" ? 10 : -10)} L${cx} ${tip + (row === "top" ? -34 : 34)}" stroke="${green ? "#2E6A50" : "#F4E9D4"}" stroke-width="1.2" opacity=".55"/>`,
      );
    }
  }
  return out.join("");
}

function hinge(y: number): string {
  const x = FIELD.left + 6 * BOARD.pw;
  return `<g>
    <rect x="${x + 6}" y="${y}" width="${BOARD.bar - 12}" height="70" rx="5" fill="url(#brass)" stroke="#8E6E33" stroke-width="1.5"/>
    <rect x="${x + 6}" y="${y + 33}" width="${BOARD.bar - 12}" height="4" fill="#8E6E33" opacity=".6"/>
    <circle cx="${x + BOARD.bar / 2}" cy="${y + 14}" r="3.4" fill="#7A5B26"/>
    <circle cx="${x + BOARD.bar / 2}" cy="${y + 56}" r="3.4" fill="#7A5B26"/>
  </g>`;
}

export function boardSvg(): string {
  const { W, H, frame } = BOARD;
  const barX = FIELD.left + 6 * BOARD.pw;
  const fieldW = FIELD.right - FIELD.left;
  const fieldH = FIELD.bottom - FIELD.top;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 2}" height="${H * 2}">
  <defs>
    <linearGradient id="frameG" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${C.walnutLight}"/><stop offset=".5" stop-color="${C.walnut}"/><stop offset="1" stop-color="#3A2213"/>
    </linearGradient>
    <linearGradient id="fieldG" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${C.oakLight}"/><stop offset=".55" stop-color="${C.oak}"/><stop offset="1" stop-color="#A9773F"/>
    </linearGradient>
    <linearGradient id="ptGreen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2A5E47"/><stop offset="1" stop-color="${C.green}"/>
    </linearGradient>
    <linearGradient id="ptBeige" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#F0E3C9"/><stop offset="1" stop-color="${C.beige}"/>
    </linearGradient>
    <linearGradient id="brass" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#9C7A3C"/><stop offset=".45" stop-color="#E2C27E"/><stop offset="1" stop-color="#A9853F"/>
    </linearGradient>
    <linearGradient id="trayG" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#2D1A0E"/><stop offset=".3" stop-color="#3E2515"/><stop offset="1" stop-color="#2D1A0E"/>
    </linearGradient>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.0035 0.16" numOctaves="3" seed="11" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.22  0 0 0 0 0.12  0 0 0 0 0.05  0 0 0 1.25 -0.42"/>
    </filter>
    <filter id="grainFine" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.01 0.35" numOctaves="2" seed="4" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.3  0 0 0 0 0.17  0 0 0 0 0.07  0 0 0 0.9 -0.36"/>
    </filter>
    <radialGradient id="vignette" cx=".5" cy=".5" r=".75">
      <stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/>
    </radialGradient>
    <linearGradient id="innerShadeTop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity=".28"/><stop offset="1" stop-color="#000" stop-opacity="0"/>
    </linearGradient>
  </defs>

  <!-- рама -->
  <rect x="0" y="0" width="${W}" height="${H}" rx="22" fill="url(#frameG)"/>
  <rect x="0" y="0" width="${W}" height="${H}" rx="22" filter="url(#grain)" opacity=".9"/>
  <rect x="3" y="3" width="${W - 6}" height="${H - 6}" rx="20" fill="none" stroke="#7B4D2E" stroke-width="2" opacity=".7"/>

  <!-- игровое поле -->
  <rect x="${FIELD.left}" y="${FIELD.top}" width="${fieldW}" height="${fieldH}" fill="url(#fieldG)"/>
  <rect x="${FIELD.left}" y="${FIELD.top}" width="${fieldW}" height="${fieldH}" filter="url(#grainFine)" opacity=".75"/>
  ${triangles()}

  <!-- петли посередине -->
  <rect x="${barX}" y="${FIELD.top}" width="${BOARD.bar}" height="${fieldH}" fill="url(#frameG)"/>
  <rect x="${barX}" y="${FIELD.top}" width="${BOARD.bar}" height="${fieldH}" filter="url(#grain)" opacity=".8"/>
  <rect x="${barX + 1}" y="${FIELD.top}" width="2" height="${fieldH}" fill="#000" opacity=".25"/>
  <rect x="${barX + BOARD.bar - 3}" y="${FIELD.top}" width="2" height="${fieldH}" fill="#000" opacity=".25"/>
  ${hinge(FIELD.top + 90)}
  ${hinge(FIELD.bottom - 160)}

  <!-- тень по краю поля: поле утоплено в раму -->
  <rect x="${FIELD.left}" y="${FIELD.top}" width="${fieldW}" height="14" fill="url(#innerShadeTop)"/>
  <rect x="${FIELD.left}" y="${FIELD.top}" width="${fieldW}" height="${fieldH}" fill="url(#vignette)"/>
  <rect x="${FIELD.left - 1}" y="${FIELD.top - 1}" width="${fieldW + 2}" height="${fieldH + 2}" fill="none" stroke="#2A170B" stroke-width="2.5" opacity=".7"/>

  <!-- лоток выброшенных шашек -->
  <rect x="${TRAY.x}" y="${FIELD.top}" width="${TRAY.w}" height="${fieldH}" rx="8" fill="url(#trayG)"/>
  <rect x="${TRAY.x}" y="${FIELD.top}" width="${TRAY.w}" height="${fieldH}" rx="8" filter="url(#grain)" opacity=".5"/>
  <rect x="${TRAY.x + 1}" y="${FIELD.top + 1}" width="${TRAY.w - 2}" height="${fieldH - 2}" rx="7" fill="none" stroke="#000" stroke-width="3" opacity=".35"/>
  <line x1="${TRAY.x + 10}" y1="${H / 2}" x2="${TRAY.x + TRAY.w - 10}" y2="${H / 2}" stroke="${C.brass}" stroke-width="1.5" opacity=".6"/>
</svg>`;
}

let cached: string | null = null;
export function boardImageUrl(): string {
  return (cached ??= "data:image/svg+xml;charset=utf-8," + encodeURIComponent(boardSvg()));
}
