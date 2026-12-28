import type { Bar } from '../../worker/protocol';

export interface Group {
  /** Номер свечи на выбранном интервале. */
  key: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Номер первого бара свечи. */
  first: number;
}

/**
 * Свечи по per баров, старые в начале. Растут вместе с историей: новые бары дописываются,
 * последняя свеча обновляется, уже закрытые не пересчитываются. Номера свечей идут подряд.
 */
export class Series {
  readonly groups: Group[] = [];
  /** Сколько свечей ушло слева при последнем sync: рынок хранит не всю историю. */
  cut = 0;
  private seen = -1;
  /** Последняя свеча без ещё не закрытого бара. */
  private readonly base: Group = { key: 0, open: 0, high: 0, low: 0, close: 0, volume: 0, first: 0 };
  private live: 'none' | 'merged' | 'own' = 'none';

  constructor(readonly per: number) {}

  /** Возвращает место первой изменившейся свечи. */
  sync(bars: readonly Bar[], current: Bar | null): number {
    const { groups, base } = this;
    const tail = groups.at(-1);
    if (tail && this.live === 'merged') Object.assign(tail, base);
    else if (this.live === 'own') groups.pop();
    this.live = 'none';
    const from = Math.max(0, groups.length - 1);

    let n = bars.length;
    while (n > 0 && (bars[n - 1]?.i ?? -1) > this.seen) n--;
    for (; n < bars.length; n++) {
      const b = bars[n];
      if (!b) continue;
      this.add(b);
      this.seen = b.i;
    }

    const head = Math.floor((bars[0]?.i ?? 0) / this.per);
    this.cut = 0;
    while ((groups[this.cut]?.key ?? head) < head) this.cut++;
    if (this.cut > 0) groups.splice(0, this.cut);

    if (current && current.i > this.seen) {
      const last = groups.at(-1);
      if (last) Object.assign(base, last);
      this.live = this.add(current) ? 'own' : 'merged';
    }
    return Math.max(0, from - this.cut);
  }

  /** true — бар начал новую свечу. */
  private add(b: Bar): boolean {
    const key = Math.floor(b.i / this.per);
    const g = this.groups.at(-1);
    if (!g || g.key !== key) {
      this.groups.push({ key, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, first: b.i });
      return true;
    }
    if (b.high > g.high) g.high = b.high;
    if (b.low < g.low) g.low = b.low;
    g.close = b.close;
    g.volume += b.volume;
    return false;
  }

  at(key: number): Group | undefined {
    return this.groups[key - (this.groups[0]?.key ?? 0)];
  }
}
