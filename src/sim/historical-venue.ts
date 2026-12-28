import { type Account, createAccount, feeOf, freeCash, freeShares, maxAffordable } from '../core/account';
import type { DepthLevel, Fees, LimitOptions, Order, PlaceResult, RejectReason, Side } from '../core/exchange';
import type { QuoteSource } from '../bots/public-market';
import type { Venue } from './bot-desk';

export interface Candle {
  readonly unix: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly buyVolume: number;
}

export interface VenueFill {
  readonly owner: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  readonly fee: number;
  readonly maker: boolean;
}

const reject = (reason: RejectReason): PlaceResult => ({ ok: false, orderId: 0, filled: 0, reason });

/** Спред в реплее — модель: в свечах его нет. База плюс доля от размаха последней свечи. */
const BASE_SPREAD = 0.0004;
const RANGE_SHARE = 0.03;

/**
 * Рынок по историческим ценам. Заявки исполняет внешний контрагент, поэтому цену они не двигают.
 * Рыночная заявка исполняется по цене закрытия последней показанной свечи ± половина спреда.
 * Стоящая лимитка исполняется, только если следующая свеча прошла строго сквозь её цену.
 */
export class HistoricalVenue implements Venue, QuoteSource {
  now = 0;
  lastPrice: number;
  /** Внешний контрагент: его остатки замыкают баланс системы. */
  readonly outside = { cash: 0, shares: 0 };
  feesCollected = 0;
  private half: number;
  private lastVolume: number;
  private readonly accounts = new Map<number, Account>();
  private readonly orders = new Map<number, Order>();
  private readonly byOwner = new Map<number, Set<Order>>();
  private readonly listeners: ((f: VenueFill) => void)[] = [];
  private nextId = 1;

  constructor(
    first: Candle,
    private fees: Fees,
  ) {
    this.lastPrice = first.close;
    this.lastVolume = first.volume;
    this.half = HistoricalVenue.halfSpread(first);
  }

  private static halfSpread(c: Candle): number {
    const share = BASE_SPREAD + RANGE_SHARE * ((c.high - c.low) / c.close);
    return Math.max(1, Math.round((c.close * share) / 2));
  }

  onFill(fn: (f: VenueFill) => void): void {
    this.listeners.push(fn);
  }

  open(id: number, cash: number, shares: number): Account {
    const a = createAccount(id, cash, shares);
    this.accounts.set(id, a);
    this.byOwner.set(id, new Set());
    return a;
  }

  account(id: number): Account {
    const a = this.accounts.get(id);
    if (!a) throw new Error(`Счёт ${id} не найден`);
    return a;
  }

  getFees(): Readonly<Fees> {
    return this.fees;
  }
  setFees(f: Fees): void {
    this.fees = f;
  }
  get bestBid(): number {
    return Math.max(1, this.lastPrice - this.half);
  }
  get bestAsk(): number {
    return this.lastPrice + this.half;
  }

  depth(side: Side): DepthLevel[] {
    return [{ price: side === 'buy' ? this.bestBid : this.bestAsk, qty: Math.max(1, Math.round(this.lastVolume / 200)), orders: 1 }];
  }

  ordersOf(id: number): Readonly<Order>[] {
    return [...(this.byOwner.get(id) ?? [])];
  }

  limit(id: number, side: Side, price: number, qty: number, opts: LimitOptions = {}): PlaceResult {
    if (!Number.isSafeInteger(qty) || qty <= 0) return reject('bad-qty');
    if (!Number.isSafeInteger(price) || price <= 0) return reject('bad-price');
    const crosses = side === 'buy' ? price >= this.bestAsk : price <= this.bestBid;
    if (crosses) {
      if (opts.postOnly) return reject('would-cross');
      return this.market(id, side, qty);
    }
    if (opts.ioc) return reject('no-liquidity');
    const a = this.account(id);
    const ppm = Math.max(this.fees.takerPpm, this.fees.makerPpm);
    const need = side === 'buy' ? price * qty + feeOf(price * qty, ppm) : qty;
    if (need > (side === 'buy' ? freeCash(a) : freeShares(a))) return reject(side === 'buy' ? 'no-cash' : 'no-shares');
    const o: Order = {
      id: this.nextId++,
      owner: id,
      side,
      price,
      qty,
      time: this.now,
      takerPpm: this.fees.takerPpm,
      makerPpm: this.fees.makerPpm,
      remaining: qty,
      reserved: need,
    };
    if (side === 'buy') a.reservedCash += need;
    else a.reservedShares += need;
    this.orders.set(o.id, o);
    this.byOwner.get(id)?.add(o);
    return { ok: true, orderId: o.id, filled: 0 };
  }

  market(id: number, side: Side, qty: number): PlaceResult {
    if (!Number.isSafeInteger(qty) || qty <= 0) return reject('bad-qty');
    const a = this.account(id);
    const price = side === 'buy' ? this.bestAsk : this.bestBid;
    const can = side === 'buy' ? maxAffordable(freeCash(a), price, this.fees.takerPpm) : freeShares(a);
    const n = Math.min(qty, can);
    if (n <= 0) return reject(side === 'buy' ? 'no-cash' : 'no-shares');
    this.settle(a, side, price, n, this.fees.takerPpm, false);
    return { ok: true, orderId: 0, filled: n };
  }

  cancel(id: number, orderId: number): boolean {
    const o = this.orders.get(orderId);
    if (!o || o.owner !== id) return false;
    this.drop(o);
    return true;
  }

  cancelAll(id: number, side?: Side): number {
    let n = 0;
    for (const o of this.ordersOf(id)) if ((!side || o.side === side) && this.cancel(id, o.id)) n++;
    return n;
  }

  private drop(o: Order): void {
    const a = this.account(o.owner);
    if (o.side === 'buy') a.reservedCash -= o.reserved;
    else a.reservedShares -= o.reserved;
    this.orders.delete(o.id);
    this.byOwner.get(o.owner)?.delete(o);
  }

  private settle(a: Account, side: Side, price: number, qty: number, ppm: number, maker: boolean): void {
    const notional = price * qty;
    const fee = feeOf(notional, ppm);
    const dir = side === 'buy' ? 1 : -1;
    a.cash -= dir * notional + fee;
    a.shares += dir * qty;
    this.outside.cash += dir * notional;
    this.outside.shares -= dir * qty;
    this.feesCollected += fee;
    a.feesPaid += fee;
    a.tradeCount++;
    a.volume += qty;
    for (const fn of this.listeners) fn({ owner: a.id, side, price, qty, fee, maker });
  }

  /** Пришла новая закрытая свеча: сначала исполняются стоявшие лимитки, потом меняется цена. */
  advance(c: Candle): void {
    for (const o of [...this.orders.values()]) {
      if (o.side === 'buy' ? c.low < o.price : c.high > o.price) {
        this.drop(o);
        this.settle(this.account(o.owner), o.side, o.price, o.qty, o.makerPpm, true);
      }
    }
    this.lastPrice = c.close;
    this.lastVolume = c.volume;
    this.half = HistoricalVenue.halfSpread(c);
  }

  /** Сумма по всем счетам, включая внешнего контрагента и биржу. */
  audit(): { cash: number; shares: number } {
    let cash = this.outside.cash + this.feesCollected;
    let shares = this.outside.shares;
    for (const a of this.accounts.values()) {
      if (a.cash < 0 || a.shares < 0 || freeCash(a) < 0 || freeShares(a) < 0) throw new Error(`Минус на счёте ${a.id}`);
      if (!Number.isSafeInteger(a.cash)) throw new Error(`Нецелый баланс ${a.id}`);
      cash += a.cash;
      shares += a.shares;
    }
    return { cash, shares };
  }
}
