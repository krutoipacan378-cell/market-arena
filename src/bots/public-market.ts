import type { DepthLevel, Exchange, Fees, Side } from '../core/exchange';
import type { Bar, MarketData } from '../core/market-data';
import type { MarketView, NewsItem, PublicTrade } from './types';

/** Источник котировок: живой стакан или исторический рынок реплея. */
export interface QuoteSource {
  readonly now: number;
  readonly lastPrice: number;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
  getFees(): Readonly<Fees>;
  depth(side: Side, n: number): DepthLevel[];
}

const NEWS_TTL = 120_000;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Публичная сторона рынка. Единственное, что получают боты.
 * Внутренние ссылки приватны (#), добраться до биржи через этот объект нельзя.
 */
export class PublicMarket implements MarketView {
  readonly #src: QuoteSource;
  readonly #data: MarketData;
  readonly #news: NewsItem[] = [];
  readonly #tape: PublicTrade[] = [];
  readonly #cache = new Map<string, number>();
  readonly #emas = new Map<number, { version: number; value: number }>();
  #cacheVersion = -1;

  constructor(src: QuoteSource, data: MarketData) {
    this.#src = src;
    this.#data = data;
  }

  /** Возвращает функции записи отдельно, чтобы у ботов был только вид на чтение. */
  static create(src: QuoteSource | Exchange, data: MarketData) {
    const view = new PublicMarket(src, data);
    return {
      view: Object.freeze(view) as MarketView,
      publishNews: (n: NewsItem): void => {
        view.#news.push(Object.freeze(n));
      },
      publishTrade: (t: PublicTrade): void => {
        view.#tape.push(Object.freeze(t));
        if (view.#tape.length > 600) view.#tape.splice(0, 300);
      },
      expireNews: (): void => {
        while (view.#news[0] && view.#news[0].time < src.now - NEWS_TTL) view.#news.shift();
      },
    };
  }

  get now(): number {
    return this.#src.now;
  }
  get last(): number {
    return this.#src.lastPrice;
  }
  get bestBid(): number | null {
    return this.#src.bestBid;
  }
  get bestAsk(): number | null {
    return this.#src.bestAsk;
  }
  get mid(): number {
    const b = this.#src.bestBid;
    const a = this.#src.bestAsk;
    if (b !== null && a !== null) return (a + b) / 2;
    return this.#src.lastPrice;
  }
  get spread(): number | null {
    const b = this.#src.bestBid;
    const a = this.#src.bestAsk;
    return b !== null && a !== null ? (a - b) / ((a + b) / 2) : null;
  }
  get fees(): Readonly<Fees> {
    return { ...this.#src.getFees() };
  }
  get barCount(): number {
    return this.#data.bars.length;
  }
  get news(): readonly NewsItem[] {
    return this.#news.slice();
  }

  bars(n: number): readonly Readonly<Bar>[] {
    return this.#window(n).map((b) => ({ ...b }));
  }

  #window(n: number): Bar[] {
    const k = Math.max(1, Math.floor(n));
    return this.#data.bars.slice(-k);
  }

  #memo(key: string, n: number, compute: (w: Bar[]) => number): number {
    if (this.#cacheVersion !== this.#data.version) {
      this.#cache.clear();
      this.#cacheVersion = this.#data.version;
    }
    const k = Math.max(1, Math.floor(n));
    const id = key + k;
    let v = this.#cache.get(id);
    if (v === undefined) {
      const w = this.#window(k);
      v = w.length === 0 ? NaN : compute(w);
      this.#cache.set(id, v);
    }
    return v;
  }

  #or(v: number, fallback: number): number {
    return Number.isFinite(v) ? v : fallback;
  }

  sma(n: number): number {
    return this.#or(
      this.#memo('sma', n, (w) => w.reduce((s, b) => s + b.close, 0) / w.length),
      this.last,
    );
  }

  ema(n: number): number {
    const k = Math.max(1, Math.floor(n));
    const v = this.#data.version;
    const hit = this.#emas.get(k);
    if (hit && hit.version === v) return hit.value;
    const a = 2 / (k + 1);
    let value: number;
    if (hit && hit.version === v - 1) {
      value = hit.value + a * ((this.#data.bars.at(-1) as Bar).close - hit.value);
    } else {
      const w = this.#window(k * 4);
      if (w.length === 0) return this.last;
      value = (w[0] as Bar).close;
      for (const b of w) value += a * (b.close - value);
    }
    this.#emas.set(k, { version: v, value });
    return value;
  }

  std(n: number): number {
    return this.#or(
      this.#memo('std', n, (w) => {
        const m = w.reduce((s, b) => s + b.close, 0) / w.length;
        return Math.sqrt(w.reduce((s, b) => s + (b.close - m) ** 2, 0) / w.length);
      }),
      0,
    );
  }

  vol(n: number): number {
    return Math.max(
      0.00005,
      this.#or(
        this.#memo('vol', n + 1, (w) => {
          if (w.length < 3) return 0;
          let s = 0;
          for (let i = 1; i < w.length; i++) s += ((w[i] as Bar).close / (w[i - 1] as Bar).close - 1) ** 2;
          return Math.sqrt(s / (w.length - 1));
        }),
        0,
      ),
    );
  }

  ret(n: number): number {
    const base = this.#memo('back', n, (w) => (w[0] as Bar).close);
    return Number.isFinite(base) && base > 0 ? this.last / base - 1 : 0;
  }

  high(n: number): number {
    return this.#or(
      this.#memo('high', n, (w) => Math.max(...w.map((b) => b.high))),
      this.last,
    );
  }

  low(n: number): number {
    return this.#or(
      this.#memo('low', n, (w) => Math.min(...w.map((b) => b.low))),
      this.last,
    );
  }

  volume(n: number): number {
    return this.#or(
      this.#memo('volume', n, (w) => w.reduce((s, b) => s + b.volume, 0)),
      0,
    );
  }

  flow(n: number): number {
    return this.#or(
      this.#memo('flow', n, (w) => {
        const v = w.reduce((s, b) => s + b.volume, 0);
        if (v === 0) return 0;
        return clamp((2 * w.reduce((s, b) => s + b.buyVolume, 0)) / v - 1, -1, 1);
      }),
      0,
    );
  }

  depth(side: Side, levels: number): readonly DepthLevel[] {
    return this.#src.depth(side, Math.max(1, Math.floor(levels)));
  }

  imbalance(levels: number): number {
    const sum = (s: Side): number => this.depth(s, levels).reduce((x, l) => x + l.qty, 0);
    const b = sum('buy');
    const a = sum('sell');
    return a + b === 0 ? 0 : (b - a) / (a + b);
  }

  trades(n: number): readonly PublicTrade[] {
    return this.#tape.slice(-Math.max(1, Math.floor(n)));
  }
}
