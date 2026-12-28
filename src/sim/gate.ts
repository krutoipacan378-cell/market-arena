import type { LimitOptions, Order, PlaceResult, Side } from '../core/exchange';
import type { Exchange } from '../core/exchange';
import type { Fees } from '../core/exchange';
import { type Account, freeShares, maxAffordable } from '../core/account';
import type { Rng } from '../core/rng';
import type { Venue } from './bot-desk';

const lost: PlaceResult = { ok: false, orderId: 0, filled: 0, reason: 'halted' };
const sent: PlaceResult = { ok: true, orderId: 0, filled: 0 };

/**
 * Связь ботов с биржей. Обычно прозрачна. При сбое теряет часть приказов, при задержке
 * доставляет их позже: к этому моменту цена и счёт могли измениться, и биржа проверит всё заново.
 */
export class Gate implements Venue {
  /** Доля потерянных приказов, 0…1. */
  loss = 0;
  /** Задержка доставки, мс. */
  delay = 0;
  private readonly queue: { at: number; run: () => void }[] = [];

  constructor(
    private readonly x: Exchange,
    private readonly rng: Rng,
  ) {}

  get now(): number {
    return this.x.now;
  }
  get lastPrice(): number {
    return this.x.lastPrice;
  }
  getFees(): Readonly<Fees> {
    return this.x.getFees();
  }
  account(id: number): Account {
    return this.x.account(id);
  }
  ordersOf(id: number): Readonly<Order>[] {
    return this.x.ordersOf(id);
  }

  get waiting(): number {
    return this.queue.length;
  }

  /** Доставить приказы, которым пора. */
  deliver(): void {
    while (this.queue[0] && (this.queue[0].at <= this.now || this.delay === 0)) this.queue.shift()?.run();
  }

  private post(run: () => void): PlaceResult {
    this.queue.push({ at: this.now + this.delay, run });
    return sent;
  }

  private drop(): boolean {
    return this.loss > 0 && this.rng.chance(this.loss);
  }

  limit(id: number, side: Side, price: number, qty: number, opts?: LimitOptions): PlaceResult {
    if (this.drop()) return lost;
    if (this.delay === 0 && this.queue.length === 0) return this.x.limit(id, side, price, qty, opts);
    return this.post(() => {
      const a = this.x.account(id);
      const f = this.x.getFees();
      const q = Math.min(qty, side === 'sell' ? freeShares(a) : maxAffordable(a.cash - a.reservedCash, price, Math.max(f.takerPpm, f.makerPpm)));
      if (q > 0) this.x.limit(id, side, price, q, opts);
    });
  }

  market(id: number, side: Side, qty: number): PlaceResult {
    if (this.drop()) return lost;
    if (this.delay === 0 && this.queue.length === 0) return this.x.market(id, side, qty);
    return this.post(() => {
      const q = side === 'sell' ? Math.min(qty, freeShares(this.x.account(id))) : qty;
      if (q > 0) this.x.market(id, side, q);
    });
  }

  cancel(id: number, orderId: number): boolean {
    if (this.drop()) return false;
    if (this.delay === 0 && this.queue.length === 0) return this.x.cancel(id, orderId);
    this.post(() => void this.x.cancel(id, orderId));
    return true;
  }

  cancelAll(id: number, side?: Side): number {
    if (this.drop()) return 0;
    if (this.delay === 0 && this.queue.length === 0) return this.x.cancelAll(id, side);
    this.post(() => void this.x.cancelAll(id, side));
    return 0;
  }
}
