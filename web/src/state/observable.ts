import { useEffect, useState } from "preact/hooks";

/** Минимальный «наблюдаемый» объект: экраны перерисовываются при changed(). */
export class Observable {
  private subs = new Set<() => void>();
  subscribe(fn: () => void) {
    this.subs.add(fn);
    return () => {
      this.subs.delete(fn);
    };
  }
  protected changed() {
    this.subs.forEach((fn) => fn());
  }
}

/** Хук: перерисовать компонент, когда объект сообщил об изменении. */
export function useObservable<T extends Observable>(obj: T | null): T | null {
  const [, setTick] = useState(0);
  useEffect(() => obj?.subscribe(() => setTick((t) => t + 1)), [obj]);
  return obj;
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
