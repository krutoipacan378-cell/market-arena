import type { Exchange, Trade } from '../core/exchange';
import type { BookRow, LabData, LabStrategy } from '../worker/protocol';
import type { BotSlot } from './bot-desk';

const ROWS = 120;
const BINS = 64;
const FLOW_MS = 60_000;
const PAIRS = 160;
const RISK_SEC = 5;
const RISK_SAMPLES = 120;

/** Копит то, что показывает 3D-лаборатория: снимки стакана, сделки за минуту, риск стратегий. */
export class LabFeed {
  private readonly rows: BookRow[] = [];
  private sent = 0;
  private total = 0;
  private trades: Trade[] = [];
  private readonly prev = new Map<number, number>();
  private readonly gains = new Map<string, number[]>();
  private seconds = 0;
  /** Ширина корзины стакана, тики: десятая доля процента цены. */
  private step = 0;
  on = false;

  constructor(
    private readonly slots: readonly BotSlot[],
    /** Денежных единиц в одном долларе. */
    private readonly unit: number,
    private readonly x: Exchange | null,
    private readonly playerId: number,
  ) {}

  trade(t: Trade): void {
    this.trades.push(t);
  }

  open(on: boolean): void {
    this.on = on;
    // Открывшему лабораторию нужна вся накопленная история стакана.
    if (on) this.sent = this.total - this.rows.length;
  }

  /** Раз в бар. */
  second(now: number, price: number, mid: number): void {
    if (this.x) {
      this.rows.push(this.snapshot(this.x, now, mid));
      this.total++;
      if (this.rows.length > ROWS) this.rows.shift();
      const from = this.trades.findIndex((t) => t.time > now - FLOW_MS);
      this.trades = from < 0 ? [] : this.trades.slice(from);
    }
    if (++this.seconds % RISK_SEC === 0) this.sample(price);
  }

  private snapshot(x: Exchange, now: number, mid: number): BookRow {
    // Ширина выбирается один раз, иначе соседние снимки не совпали бы.
    if (this.step === 0) this.step = Math.max(1, Math.round(mid / 1000));
    const { step } = this;
    const lo = (Math.round(mid / step) - BINS / 2) * step;
    const side = (s: 'buy' | 'sell'): number[] => {
      const out = new Array<number>(BINS).fill(0);
      for (const l of x.depth(s, 1000)) {
        const i = Math.floor((l.price - lo) / step);
        if (i >= 0 && i < BINS) out[i] = (out[i] as number) + l.qty;
      }
      return out;
    };
    return { time: now, mid, lo, step, bids: side('buy'), asks: side('sell') };
  }

  /** Средний прирост капитала стратегии за 5 баров. Боты сравниваются сами с собой, поэтому смена стратегии не даёт скачка. */
  private sample(price: number): void {
    const agg = new Map<string, { n: number; sum: number }>();
    for (const s of this.slots) {
      const eq = s.account.cash + s.account.shares * price;
      const before = this.prev.get(s.id);
      this.prev.set(s.id, eq);
      if (!before || s.out) continue;
      const a = agg.get(s.def.id) ?? { n: 0, sum: 0 };
      a.n++;
      a.sum += eq / before - 1;
      agg.set(s.def.id, a);
    }
    for (const [id, a] of agg) {
      const list = this.gains.get(id) ?? [];
      list.push(a.sum / a.n);
      if (list.length > RISK_SAMPLES) list.shift();
      this.gains.set(id, list);
    }
  }

  private risk(id: string): number {
    const g = this.gains.get(id) ?? [];
    if (g.length < 2) return 0;
    const mean = g.reduce((s, v) => s + v, 0) / g.length;
    return Math.sqrt(g.reduce((s, v) => s + (v - mean) ** 2, 0) / (g.length - 1));
  }

  private strategies(price: number): LabStrategy[] {
    const agg = new Map<string, { n: number; ret: number; trades: number; equity: number }>();
    for (const s of this.slots) {
      if (s.out === 'dormant') continue;
      const eq = s.account.cash + s.account.shares * price;
      const a = agg.get(s.def.id) ?? { n: 0, ret: 0, trades: 0, equity: 0 };
      a.n++;
      a.ret += s.startEquity > 0 ? eq / s.startEquity - 1 : 0;
      a.trades += s.account.tradeCount;
      a.equity += eq / this.unit;
      agg.set(s.def.id, a);
    }
    return [...agg].map(([strategyId, a]) => ({
      strategyId,
      count: a.n,
      ret: a.ret / a.n,
      risk: this.risk(strategyId),
      trades: a.trades,
      equity: a.equity / a.n,
    }));
  }

  data(now: number, price: number): LabData {
    const strategies = this.strategies(price);
    const kind = new Map(this.slots.map((s) => [s.id, s.def.id]));
    kind.set(this.playerId, 'player');
    const recent = this.trades.filter((t) => t.time > now - FLOW_MS);
    const ids = strategies.map((s) => s.strategyId);
    for (const t of recent) for (const id of [t.buyer, t.seller]) if (!ids.includes(kind.get(id) ?? '')) ids.push(kind.get(id) ?? '');
    const at = new Map(ids.map((id, i) => [id, i]));
    const flow = new Array<number>(ids.length ** 2).fill(0);
    const pairs = new Map<number, { a: number; b: number; money: number }>();
    for (const t of recent) {
      const money = (t.price * t.qty) / this.unit;
      const k = (at.get(kind.get(t.buyer) ?? '') as number) * ids.length + (at.get(kind.get(t.seller) ?? '') as number);
      flow[k] = (flow[k] as number) + money;
      const a = Math.min(t.buyer, t.seller);
      const b = Math.max(t.buyer, t.seller);
      const p = pairs.get(a * 10_000 + b);
      if (p) p.money += money;
      else pairs.set(a * 10_000 + b, { a, b, money });
    }
    const fresh = Math.min(this.rows.length, this.total - this.sent);
    this.sent = this.total;
    return {
      book: fresh > 0 ? this.rows.slice(-fresh) : [],
      pairs: [...pairs.values()].sort((p, q) => q.money - p.money).slice(0, PAIRS),
      ids,
      flow,
      strategies,
    };
  }
}
