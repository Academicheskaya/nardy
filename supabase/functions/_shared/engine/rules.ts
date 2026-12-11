/**
 * Правила одного шага в длинных нардах.
 *
 * 1. Бить шашки нельзя: нельзя ставить шашку на пункт, где стоит хотя бы
 *    одна шашка соперника.
 * 2. С головы за ход снимается одна шашка. Исключение — первый бросок
 *    игрока: при 6-6, 4-4 или 3-3, если одиночная шашка с головы упирается
 *    в голову соперника и не может сыграть все четыре хода, можно снять
 *    вторую (см. headLimitFor).
 * 3. Запрещено строить блок из шести (и более) занятых подряд пунктов,
 *    если впереди блока нет ни одной шашки соперника — даже «пробегом»,
 *    то есть даже временно внутри хода.
 * 4. Выбрасывать шашки можно, только когда все 15 в доме. Шашку снимают
 *    с пункта, равного очку; большее очко позволяет снять шашку с
 *    наибольшего занятого пункта, если на пунктах выше шашек нет.
 */
import {
  allHome,
  applyStep,
  countAt,
  countAtAbs,
  opponent,
  toAbs,
  toRel,
} from "./board.ts";
import {
  type Color,
  HEAD_REL,
  OPPONENT_HEAD_REL,
  type Position,
  type HeadRule,
} from "./types.ts";

/** Стоит ли на относительном пункте rel игрока c хотя бы одна шашка соперника. */
export function blockedByOpponent(p: Position, c: Color, rel: number): boolean {
  return countAtAbs(p, opponent(c), toAbs(c, rel)) > 0;
}

/**
 * Сколько шашек игрок может снять с головы за этот ход.
 *
 * Исключение первого броска (6-6, 4-4, 3-3) действует, только если
 * одиночная шашка с головы упирается именно в голову соперника.
 * Так формулируют правила: «если одна шашка, которую только и можно снять
 * с головы, не проходит, то можно снять вторую» — и пример: после 5-5
 * белых чёрные при 4-4 снимают только одну шашку, потому что им мешает
 * не голова, а шашка белых (её поставил предыдущий ход).
 */
export function headLimitFor(
  p: Position,
  c: Color,
  dice: [number, number],
  isFirstTurn: boolean,
  headRule: HeadRule = "classic",
): number {
  const [a, b] = dice;
  // Домашний вариант: любой дубль на первом ходу разрешает две шашки.
  if (headRule === "any_double") return isFirstTurn && a === b ? 2 : 1;
  if (!isFirstTurn || a !== b || (a !== 3 && a !== 4 && a !== 6)) return 1;
  let rel = HEAD_REL;
  for (let step = 0; step < 4; step++) {
    const target = rel - a;
    if (target < 1) return 1;
    if (blockedByOpponent(p, c, target)) {
      return target === OPPONENT_HEAD_REL ? 2 : 1;
    }
    rel = target;
  }
  return 1; // одна шашка проходит все четыре хода — исключение не нужно
}

/**
 * Создаёт ли занятие пункта targetRel запрещённый блок из 6+ пунктов подряд.
 * «Впереди блока» — по ходу движения соперника: шашка соперника уже прошла
 * блок (или выброшена с доски).
 */
export function createsIllegalBlock(p: Position, c: Color, targetRel: number): boolean {
  const occupied = (rel: number) => rel >= 1 && rel <= 24 && countAt(p, c, rel) > 0;
  if (!occupied(targetRel)) return false;
  let lo = targetRel, hi = targetRel;
  while (occupied(lo - 1)) lo--;
  while (occupied(hi + 1)) hi++;
  if (hi - lo + 1 < 6) return false;

  const opp = opponent(c);
  if (p.off[opp] > 0) return false;

  // Пункт блока, до которого соперник доходит последним (минимум в его координатах).
  let minOppRel = 25;
  for (let rel = lo; rel <= hi; rel++) {
    minOppRel = Math.min(minOppRel, toRel(opp, toAbs(c, rel)));
  }
  for (let oppRel = 1; oppRel < minOppRel; oppRel++) {
    if (countAt(p, opp, oppRel) > 0) return false; // есть шашка впереди блока
  }
  return true;
}

export interface Step {
  from: number; // абсолютный
  to: number; // абсолютный, 0 — выброс
  die: number;
  result: Position;
}

/**
 * Все законные одиночные шаги игрока c из позиции p для кубика die.
 * headAllowed — можно ли ещё снимать шашку с головы в этом ходу.
 */
export function stepsForDie(
  p: Position,
  c: Color,
  die: number,
  headAllowed: boolean,
): Step[] {
  const steps: Step[] = [];
  const home = allHome(p, c);
  for (let rel = 24; rel >= 1; rel--) {
    if (countAt(p, c, rel) === 0) continue;
    if (rel === HEAD_REL && !headAllowed) continue;
    const target = rel - die;
    const from = toAbs(c, rel);
    if (target >= 1) {
      if (blockedByOpponent(p, c, target)) continue;
      const result = applyStep(p, c, from, toAbs(c, target));
      if (createsIllegalBlock(result, c, target)) continue;
      steps.push({ from, to: toAbs(c, target), die, result });
    } else {
      if (!home) continue;
      if (target < 0) {
        // Большим очком можно снять только с наивысшего занятого пункта дома.
        let higher = false;
        for (let r = rel + 1; r <= 6; r++) if (countAt(p, c, r) > 0) higher = true;
        if (higher) continue;
      }
      steps.push({ from, to: 0, die, result: applyStep(p, c, from, 0) });
    }
  }
  return steps;
}
