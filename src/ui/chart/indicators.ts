import type { Bar } from '../../worker/protocol';
import { type Group, Series } from './candles';

/**
 * Чистые расчёты. Результат пишется в готовые массивы начиная с места from: всё до него уже верно.
 * Пока данных не хватает, в массиве NaN, и линия не рисуется.
 */
type Src = readonly number[];

export function sma(src: Src, n: number, out: number[], from = 0): void {
  for (let i = from; i < src.length; i++) {
    let sum = 0;
    if (i < n - 1) sum = NaN;
    else for (let j = i - n + 1; j <= i; j++) sum += src[j] ?? NaN;
    out[i] = sum / n;
  }
}

/** Экспоненциальная средняя. Первое значение — простая средняя первых n. start — где в src начинаются данные. */
export function ema(src: Src, n: number, out: number[], from = 0, start = 0): void {
  const k = 2 / (n + 1);
  const seed = start + n - 1;
  for (let i = from; i < src.length; i++) {
    if (i < seed) out[i] = NaN;
    else if (i === seed) {
      let sum = 0;
      for (let j = start; j <= i; j++) sum += src[j] ?? NaN;
      out[i] = sum / n;
    } else {
      const prev = out[i - 1] ?? NaN;
      out[i] = prev + k * ((src[i] ?? NaN) - prev);
    }
  }
}

/** Полосы Боллинджера: средняя ± k стандартных отклонений (по всей выборке, как в оригинале). */
export function bollinger(src: Src, n: number, k: number, mid: number[], up: number[], lo: number[], from = 0): void {
  sma(src, n, mid, from);
  for (let i = from; i < src.length; i++) {
    const m = mid[i] ?? NaN;
    let sq = 0;
    if (i >= n - 1) for (let j = i - n + 1; j <= i; j++) sq += ((src[j] ?? NaN) - m) ** 2;
    const d = k * Math.sqrt(sq / n);
    up[i] = m + d;
    lo[i] = m - d;
  }
}

/** RSI Уайлдера: первое среднее простое, дальше сглаживание 1/n. */
export function rsi(src: Src, n: number, out: number[], gain: number[], loss: number[], from = 0): void {
  for (let i = from; i < src.length; i++) {
    const d = i > 0 ? (src[i] ?? NaN) - (src[i - 1] ?? NaN) : 0;
    let g = NaN;
    let l = NaN;
    if (i === n) {
      g = l = 0;
      for (let j = 1; j <= n; j++) {
        const c = (src[j] ?? NaN) - (src[j - 1] ?? NaN);
        if (c > 0) g += c;
        else l -= c;
      }
      g /= n;
      l /= n;
    } else if (i > n) {
      g = ((gain[i - 1] ?? NaN) * (n - 1) + Math.max(0, d)) / n;
      l = ((loss[i - 1] ?? NaN) * (n - 1) + Math.max(0, -d)) / n;
    }
    gain[i] = g;
    loss[i] = l;
    // Цена не менялась вовсе: ни силы, ни слабости.
    out[i] = l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l);
  }
}

export interface MacdCols {
  readonly fast: number[];
  readonly slow: number[];
  readonly line: number[];
  readonly signal: number[];
  readonly hist: number[];
}
export const MACD = { fast: 12, slow: 26, signal: 9 } as const;

export function macd(src: Src, c: MacdCols, from = 0, p: { fast: number; slow: number; signal: number } = MACD): void {
  ema(src, p.fast, c.fast, from);
  ema(src, p.slow, c.slow, from);
  for (let i = from; i < src.length; i++) c.line[i] = (c.fast[i] ?? NaN) - (c.slow[i] ?? NaN);
  ema(c.line, p.signal, c.signal, from, p.slow - 1);
  for (let i = from; i < src.length; i++) c.hist[i] = (c.line[i] ?? NaN) - (c.signal[i] ?? NaN);
}

/** Heikin Ashi: сглаженные свечи. Открытие — середина прошлого тела, закрытие — среднее четырёх цен. */
export function heikin(g: readonly Group[], open: number[], high: number[], low: number[], close: number[], from = 0): void {
  for (let i = from; i < g.length; i++) {
    const b = g[i];
    if (!b) continue;
    const c = (b.open + b.high + b.low + b.close) / 4;
    const o = i === 0 ? (b.open + b.close) / 2 : ((open[i - 1] ?? NaN) + (close[i - 1] ?? NaN)) / 2;
    open[i] = o;
    close[i] = c;
    high[i] = Math.max(b.high, o, c);
    low[i] = Math.min(b.low, o, c);
  }
}

/**
 * VWAP с начала истории: сколько денег прошло / сколько акций. Считается по барам, поэтому одинаков
 * на всех интервалах; суммы не теряются, когда рынок забывает старые бары.
 */
export class Vwap {
  private first = 0;
  private readonly money: number[] = [];
  private readonly volume: number[] = [];

  sync(bars: readonly Bar[]): void {
    const { money, volume } = this;
    const head = bars[0]?.i ?? 0;
    if (money.length === 0) this.first = head;
    else if (head > this.first) {
      const gone = Math.min(money.length, head - this.first);
      // Последняя сумма нужна как начало, даже если забыто всё.
      const keepM = money.at(-1) ?? 0;
      const keepV = volume.at(-1) ?? 0;
      money.splice(0, gone);
      volume.splice(0, gone);
      this.first = head;
      if (money.length === 0 && bars[0]) this.push(bars[0], keepM, keepV);
    }
    for (let n = money.length; n < bars.length; n++) {
      const b = bars[n];
      if (b) this.push(b, money.at(-1) ?? 0, volume.at(-1) ?? 0);
    }
  }

  private push(b: Bar, m: number, v: number): void {
    this.money.push(m + ((b.high + b.low + b.close) / 3) * b.volume);
    this.volume.push(v + b.volume);
  }

  /** Значение после бара i; current — ещё не закрытый бар. */
  at(i: number, current: Bar | null): number {
    const n = Math.min(i - this.first, this.money.length - 1);
    if (i < this.first) return NaN;
    let m = this.money[n] ?? 0;
    let v = this.volume[n] ?? 0;
    if (current && i >= current.i) {
      m += ((current.high + current.low + current.close) / 3) * current.volume;
      v += current.volume;
    }
    return v > 0 ? m / v : NaN;
  }
}

export interface Study {
  readonly cols: readonly number[][];
  run(from: number): void;
}

/** Свечи одного интервала и всё, что посчитано по ним. Досчитывает только хвост. */
export class Calc {
  readonly series: Series;
  readonly closes: number[] = [];
  private current: Bar | null = null;
  private readonly studies = new Map<string, Study>();

  constructor(
    per: number,
    private readonly vwapSums: Vwap,
  ) {
    this.series = new Series(per);
  }

  sync(bars: readonly Bar[], current: Bar | null): void {
    const { series, closes } = this;
    this.vwapSums.sync(bars);
    this.current = current;
    const from = series.sync(bars, current);
    if (series.cut > 0) {
      closes.splice(0, series.cut);
      for (const s of this.studies.values()) for (const c of s.cols) c.splice(0, series.cut);
    }
    for (let i = from; i < series.groups.length; i++) closes[i] = series.groups[i]?.close ?? NaN;
    for (const s of this.studies.values()) s.run(from);
  }

  /** Набор индикаторов изменился. */
  forget(): void {
    this.studies.clear();
  }

  private study(key: string, count: number, run: (cols: number[][], from: number) => void): readonly number[][] {
    let s = this.studies.get(key);
    if (!s) {
      const cols = Array.from({ length: count }, (): number[] => []);
      s = { cols, run: (from) => run(cols, from) };
      s.run(0);
      this.studies.set(key, s);
    }
    return s.cols;
  }

  sma(n: number): readonly number[][] {
    return this.study(`sma${n}`, 1, ([a = []], from) => sma(this.closes, n, a, from));
  }
  ema(n: number): readonly number[][] {
    return this.study(`ema${n}`, 1, ([a = []], from) => ema(this.closes, n, a, from));
  }
  /** Средняя, верхняя, нижняя. */
  bollinger(n: number): readonly number[][] {
    return this.study(`boll${n}`, 3, ([m = [], u = [], l = []], from) => bollinger(this.closes, n, 2, m, u, l, from));
  }
  rsi(n: number): readonly number[][] {
    return this.study(`rsi${n}`, 3, ([a = [], g = [], l = []], from) => rsi(this.closes, n, a, g, l, from));
  }
  /** Линия, сигнал, гистограмма. */
  macd(): readonly number[][] {
    return this.study('macd', 5, ([line = [], signal = [], hist = [], fast = [], slow = []], from) =>
      macd(this.closes, { fast, slow, line, signal, hist }, from),
    );
  }
  /** Открытие, максимум, минимум, закрытие. */
  heikin(): readonly number[][] {
    return this.study('ha', 4, ([o = [], h = [], l = [], c = []], from) => heikin(this.series.groups, o, h, l, c, from));
  }
  vwap(): readonly number[][] {
    return this.study('vwap', 1, ([a = []], from) => {
      const { groups, per } = this.series;
      for (let i = from; i < groups.length; i++) a[i] = this.vwapSums.at(((groups[i]?.key ?? 0) + 1) * per - 1, this.current);
    });
  }
}
