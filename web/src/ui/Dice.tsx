/**
 * Объёмный кубик (CSS 3D). При броске кубик кувыркается и встаёт
 * нужной гранью вверх; каждый новый бросок крутит его дальше, поэтому
 * анимация всегда видна.
 */
const FACE_ROT: Record<number, [number, number]> = {
  1: [0, 0],
  2: [0, -90],
  3: [-90, 0],
  4: [90, 0],
  5: [0, 90],
  6: [0, 180],
};

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function Face({ n, cls }: { n: number; cls: string }) {
  return (
    <div class={`face ${cls}`}>
      {Array.from({ length: 9 }, (_, i) => <i key={i} class={PIPS[n].includes(i) ? "pip" : ""} />)}
    </div>
  );
}

export function Dice({ value, used, rolling, seed }: { value: number; used: boolean; rolling: boolean; seed: number }) {
  const [rx, ry] = FACE_ROT[value] ?? [0, 0];
  // Много оборотов + конечная грань; seed делает каждый бросок разным.
  const spinX = rx - 360 * (2 + (seed % 3));
  const spinY = ry + 360 * (1 + ((seed * 7) % 3));
  return (
    <div class={`die ${used ? "used" : ""} ${rolling ? "tossing" : ""}`}>
      <div class="cube" style={{ transform: `rotateX(${spinX}deg) rotateY(${spinY}deg)` }}>
        <Face n={1} cls="f1" />
        <Face n={2} cls="f2" />
        <Face n={3} cls="f3" />
        <Face n={4} cls="f4" />
        <Face n={5} cls="f5" />
        <Face n={6} cls="f6" />
      </div>
    </div>
  );
}
