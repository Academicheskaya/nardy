/**
 * Звуки синтезируются на лету (Web Audio) — никаких файлов и загрузок.
 * iPhone разрешает звук только после первого касания экрана, поэтому
 * контекст «будится» при первом нажатии.
 */
import { settings } from "./settings.ts";

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

export function unlockAudio() {
  audio();
}

/** Короткий щелчок дерева о дерево. */
function knock(a: AudioContext, at: number, freq: number, gain: number, length = 0.07) {
  const osc = a.createOscillator();
  const g = a.createGain();
  const filter = a.createBiquadFilter();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq, at);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.55, at + length);
  filter.type = "bandpass";
  filter.frequency.value = freq * 1.6;
  filter.Q.value = 2.5;
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(gain, at + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(filter).connect(g).connect(a.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

function noiseBurst(a: AudioContext, at: number, gain: number, length: number) {
  const buf = a.createBuffer(1, Math.ceil(a.sampleRate * length), a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  const src = a.createBufferSource();
  const filter = a.createBiquadFilter();
  const g = a.createGain();
  filter.type = "bandpass";
  filter.frequency.value = 1800 + Math.random() * 900;
  filter.Q.value = 1.2;
  g.gain.value = gain;
  src.buffer = buf;
  src.connect(filter).connect(g).connect(a.destination);
  src.start(at);
}

export const sound = {
  checker() {
    if (!settings.get().sound) return;
    const a = audio();
    if (a) knock(a, a.currentTime, 520 + Math.random() * 60, 0.35);
  },
  dice() {
    if (!settings.get().sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    for (let i = 0; i < 7; i++) {
      const at = t + i * 0.055 + Math.random() * 0.03;
      noiseBurst(a, at, 0.22 - i * 0.02, 0.035);
      knock(a, at, 900 + Math.random() * 500, 0.12 - i * 0.012, 0.04);
    }
  },
  message() {
    if (!settings.get().chatSound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    knock(a, t, 1320, 0.12, 0.12);
    knock(a, t + 0.09, 1760, 0.1, 0.16);
  },
  win() {
    if (!settings.get().sound) return;
    const a = audio();
    if (!a) return;
    const t = a.currentTime;
    [523, 659, 784, 1046].forEach((f, i) => knock(a, t + i * 0.12, f, 0.18, 0.35));
  },
  turn() {
    if (!settings.get().sound) return;
    const a = audio();
    if (a) knock(a, a.currentTime, 740, 0.12, 0.1);
  },
};
