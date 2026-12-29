import { type Account, createAccount, feeOf, freeCash, freeShares, maxAffordable, PPM } from './account';

export type Side = 'buy' | 'sell';

export interface Fees {
  /** Комиссия того, кто забирает чужую заявку, ppm. */
  takerPpm: number;
  /** Комиссия того, чья заявка стояла в стакане, ppm. */
  makerPpm: number;
}

export interface Order {
  readonly id: number;
  readonly owner: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  readonly time: number;
  /** Ставки фиксируются при постановке: смена комиссии не ломает резерв. */
  readonly takerPpm: number;
  readonly makerPpm: number;
  remaining: number;
  reserved: number;
}

export interface Trade {
  readonly id: number;
  readonly time: number;
  readonly price: number;
  readonly qty: number;
  readonly buyer: number;
  readonly seller: number;
  /** Кто проявил инициативу. */
  readonly taker: Side;
  readonly buyOrder: number;
  readonly sellOrder: number;
  readonly buyerFee: number;
  readonly sellerFee: number;
  /** Когда была поставлена стоявшая в стакане заявка. */
  readonly makerTime: number;
}

export type RejectReason =
  | 'bad-qty'
  | 'bad-price'
  | 'no-cash'
  | 'no-shares'
  | 'would-cross'
  | 'no-liquidity'
  | 'halted';

export interface PlaceResult {
  readonly ok: boolean;
  /** id заявки, если она осталась в стакане; иначе 0. */
  readonly orderId: number;
  readonly filled: number;
  readonly reason?: RejectReason;
}

export interface LimitOptions {
  /** Отклонить, если заявка исполнилась бы сразу. */
  postOnly?: boolean;
  /** Не оставлять остаток в стакане. */
  ioc?: boolean;
}

export interface DepthLevel {
  readonly price: number;
  readonly qty: number;
  readonly orders: number;
}

interface Level {
  readonly price: number;
  /** Очередь по времени: первым исполняется самый старый. */
  readonly queue: Order[];
  qty: number;
}

/** Одна сторона стакана: уровни отсортированы от худшей цены к лучшей (лучшая — в конце). */
class BookSide {
  readonly levels: Level[] = [];

  constructor(private readonly side: Side) {}

  private rank(price: number): number {
    return this.side === 'buy' ? price : -price;
  }

  private locate(price: number): number {
    const key = this.rank(price);
    let lo = 0;
    let hi = this.levels.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.rank((this.levels[mid] as Level).price) < key) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  best(): Level | undefined {
    return this.levels[this.levels.length - 1];
  }

  add(order: Order): void {
    const i = this.locate(order.price);
    let level = this.levels[i];
    if (!level || level.price !== order.price) {
      level = { price: order.price, queue: [], qty: 0 };
      this.levels.splice(i, 0, level);
    }
    level.queue.push(order);
    level.qty += order.remaining;
  }

  remove(order: Order): void {
    const i = this.locate(order.price);
    const level = this.levels[i];
    if (!level || level.price !== order.price) throw new Error('Уровень не найден');
    const j = level.queue.indexOf(order);
    if (j < 0) throw new Error('Заявка не найдена на уровне');
    level.queue.splice(j, 1);
    level.qty -= order.remaining;
    if (level.queue.length === 0) this.levels.splice(i, 1);
  }

  depth(n: number): DepthLevel[] {
    const out: DepthLevel[] = [];
    for (let i = this.levels.length - 1; i >= 0 && out.length < n; i--) {
      const l = this.levels[i] as Level;
      out.push({ price: l.price, qty: l.qty, orders: l.queue.length });
    }
    return out;
  }
}

const reject = (reason: RejectReason): PlaceResult => ({ ok: false, orderId: 0, filled: 0, reason });

const MAX_PRICE = 100_000_000;
const MAX_QTY = 100_000_000;

/**
 * Биржа с непрерывным двойным аукционом: приоритет цена-время, частичное исполнение,
 * резервирование денег и акций, комиссии на отдельном счёте. Плеча нет, для шорта акции занимают по-настоящему (lend).
 */
export class Exchange {
  readonly accounts = new Map<number, Account>();
  /** Счёт биржи: сюда поступают все комиссии. */
  feesCollected = 0;
  lastPrice: number;
  now = 0;
  /** Торги остановлены: новые заявки не принимаются, снять свои можно. */
  halted = false;

  private readonly bids = new BookSide('buy');
  private readonly asks = new BookSide('sell');
  private readonly orders = new Map<number, Order>();
  private readonly byOwner = new Map<number, Map<number, Order>>();
  private readonly listeners: ((t: Trade) => void)[] = [];
  /**
   * Ценовой коридор (как limit up / limit down на настоящих биржах): сделки за его
   * пределами не проходят, остаток агрессивной заявки снимается.
   */
  private band: { lo: number; hi: number } = { lo: 0, hi: Infinity };
  private fees: Fees;
  private nextOrderId = 1;
  private nextTradeId = 1;

  /**
   * @param collar защита рыночных заявок: максимальное отклонение от лучшей цены
   *               в момент постановки (доля). Остаток заявки снимается.
   */
  constructor(
    readonly referencePrice: number,
    fees: Fees,
    private readonly collar = 0.05,
  ) {
    this.lastPrice = referencePrice;
    this.fees = Exchange.validFees(fees);
  }

  private static validFees(f: Fees): Fees {
    for (const v of [f.takerPpm, f.makerPpm]) {
      if (!Number.isInteger(v) || v < 0 || v > PPM / 10) throw new Error(`Некорректная комиссия: ${v}`);
    }
    return { takerPpm: f.takerPpm, makerPpm: f.makerPpm };
  }

  setFees(fees: Fees): void {
    this.fees = Exchange.validFees(fees);
  }

  getFees(): Readonly<Fees> {
    return this.fees;
  }

  setBand(lo: number, hi: number): void {
    this.band = { lo, hi };
  }

  onTrade(fn: (t: Trade) => void): void {
    this.listeners.push(fn);
  }

  open(id: number, cash: number, shares: number): Account {
    if (this.accounts.has(id)) throw new Error(`Счёт ${id} уже открыт`);
    const a = createAccount(id, cash, shares);
    this.accounts.set(id, a);
    this.byOwner.set(id, new Map());
    return a;
  }

  account(id: number): Account {
    const a = this.accounts.get(id);
    if (!a) throw new Error(`Счёт ${id} не найден`);
    return a;
  }

  get bestBid(): number | null {
    return this.bids.best()?.price ?? null;
  }

  get bestAsk(): number | null {
    return this.asks.best()?.price ?? null;
  }

  depth(side: Side, n: number): DepthLevel[] {
    return (side === 'buy' ? this.bids : this.asks).depth(n);
  }

  /** Лучшая цена стороны без учёта заявок участника: чтобы он не ориентировался на самого себя. */
  bestExcluding(side: Side, owner: number): number | null {
    const levels = (side === 'buy' ? this.bids : this.asks).levels;
    for (let i = levels.length - 1; i >= 0; i--) {
      const l = levels[i] as Level;
      if (l.queue.some((o) => o.owner !== owner)) return l.price;
    }
    return null;
  }

  get orderCount(): number {
    return this.orders.size;
  }

  order(id: number): Readonly<Order> | undefined {
    return this.orders.get(id);
  }

  ordersOf(owner: number): Readonly<Order>[] {
    const m = this.byOwner.get(owner);
    return m ? [...m.values()] : [];
  }

  limit(owner: number, side: Side, price: number, qty: number, opts: LimitOptions = {}): PlaceResult {
    if (this.halted) return reject('halted');
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > MAX_QTY) return reject('bad-qty');
    if (!Number.isSafeInteger(price) || price <= 0 || price > MAX_PRICE) return reject('bad-price');
    const acc = this.account(owner);
    if (opts.postOnly && this.crosses(side, price, owner)) return reject('would-cross');

    const { takerPpm, makerPpm } = this.fees;
    const order: Order = {
      id: this.nextOrderId,
      owner,
      side,
      price,
      qty,
      time: this.now,
      takerPpm,
      makerPpm,
      remaining: qty,
      reserved: 0,
    };
    const need = side === 'buy' ? this.reserveFor(order, qty) : qty;
    if (side === 'buy' && need > freeCash(acc)) return reject('no-cash');
    if (side === 'sell' && need > freeShares(acc)) return reject('no-shares');
    this.nextOrderId++;

    // Резерв ставится до исполнения, поэтому баланс не может уйти в минус ни на одном шаге.
    this.setReserve(acc, order, need);
    this.match(acc, order, price);
    const filled = qty - order.remaining;

    // Коридор мог остановить исполнение: пересекающий остаток в стакан не ставим.
    if (order.remaining > 0 && !opts.ioc && !this.crosses(side, price, owner)) {
      this.dropOwnAcross(side, price, owner);
      (side === 'buy' ? this.bids : this.asks).add(order);
      this.orders.set(order.id, order);
      (this.byOwner.get(owner) as Map<number, Order>).set(order.id, order);
      return { ok: true, orderId: order.id, filled };
    }
    this.setReserve(acc, order, 0);
    return { ok: true, orderId: 0, filled };
  }

  /** Рыночная заявка: исполняется по стакану, остаток снимается. Потратить больше, чем есть, нельзя. */
  market(owner: number, side: Side, qty: number): PlaceResult {
    if (this.halted) return reject('halted');
    if (!Number.isSafeInteger(qty) || qty <= 0 || qty > MAX_QTY) return reject('bad-qty');
    const acc = this.account(owner);
    const best = (side === 'buy' ? this.asks : this.bids).best();
    if (!best) return reject('no-liquidity');
    const worst =
      side === 'buy'
        ? Math.min(MAX_PRICE, Math.ceil(best.price * (1 + this.collar)))
        : Math.max(1, Math.floor(best.price * (1 - this.collar)));
    if (side === 'sell' && freeShares(acc) < qty) return reject('no-shares');
    if (side === 'buy' && maxAffordable(freeCash(acc), best.price, this.fees.takerPpm) < 1) return reject('no-cash');

    const order: Order = {
      id: this.nextOrderId++,
      owner,
      side,
      price: worst,
      qty,
      time: this.now,
      takerPpm: this.fees.takerPpm,
      makerPpm: this.fees.makerPpm,
      remaining: qty,
      reserved: 0,
    };
    if (side === 'sell') this.setReserve(acc, order, qty);
    this.match(acc, order, worst, side === 'buy');
    this.setReserve(acc, order, 0);
    const filled = qty - order.remaining;
    return filled > 0 ? { ok: true, orderId: 0, filled } : reject('no-liquidity');
  }

  /**
   * Внебиржевой блок: двое договорились о цене напрямую. Стакан и последняя цена не меняются,
   * комиссии нет, деньги и акции переходят со счёта на счёт. false — у кого-то не хватает свободного.
   */
  block(buyer: number, seller: number, price: number, qty: number): boolean {
    if (buyer === seller || !Number.isSafeInteger(price) || !Number.isSafeInteger(qty) || price <= 0 || qty <= 0) return false;
    const b = this.account(buyer);
    const s = this.account(seller);
    const money = price * qty;
    if (freeCash(b) < money || freeShares(s) < qty) return false;
    b.cash -= money;
    s.cash += money;
    s.shares -= qty;
    b.shares += qty;
    return true;
  }

  /** Перевод денег со счёта на счёт: гонорар, штраф, взнос. Сделки нет, общая сумма не меняется. */
  transfer(from: number, to: number, money: number): boolean {
    if (from === to || !Number.isSafeInteger(money) || money <= 0) return false;
    const a = this.account(from);
    if (freeCash(a) < money) return false;
    a.cash -= money;
    this.account(to).cash += money;
    return true;
  }

  /** Передать свободные акции со счёта на счёт: заём под шорт и его возврат. Сделки нет, сумма не меняется. */
  lend(from: number, to: number, qty: number): boolean {
    if (from === to || !Number.isSafeInteger(qty) || qty <= 0) return false;
    const a = this.account(from);
    if (freeShares(a) < qty) return false;
    a.shares -= qty;
    this.account(to).shares += qty;
    return true;
  }

  cancel(owner: number, orderId: number): boolean {
    const o = this.orders.get(orderId);
    if (!o || o.owner !== owner) return false;
    this.drop(o);
    return true;
  }

  cancelAll(owner: number, side?: Side): number {
    let n = 0;
    for (const o of this.ordersOf(owner)) {
      if (side && o.side !== side) continue;
      if (this.cancel(owner, o.id)) n++;
    }
    return n;
  }

  private crosses(side: Side, price: number, owner: number): boolean {
    const top = (side === 'buy' ? this.asks : this.bids).best();
    if (!top || (side === 'buy' ? top.price > price : top.price < price)) return false;
    const levels = (side === 'buy' ? this.asks : this.bids).levels;
    for (let i = levels.length - 1; i >= 0; i--) {
      const l = levels[i] as Level;
      if (side === 'buy' ? l.price > price : l.price < price) return false;
      if (l.queue.some((o) => o.owner !== owner)) return true;
    }
    return false;
  }

  /** Свои встречные заявки за коридором: до них не дошло исполнение, но стакан они пересекли бы. */
  private dropOwnAcross(side: Side, price: number, owner: number): void {
    for (const o of this.ordersOf(owner)) {
      if (o.side !== side && (side === 'buy' ? o.price <= price : o.price >= price)) this.cancel(owner, o.id);
    }
  }

  private reserveFor(o: Order, qty: number): number {
    const n = o.price * qty;
    return n + feeOf(n, Math.max(o.takerPpm, o.makerPpm));
  }

  private setReserve(acc: Account, o: Order, value: number): void {
    if (o.side === 'buy') acc.reservedCash += value - o.reserved;
    else acc.reservedShares += value - o.reserved;
    o.reserved = value;
  }

  private drop(o: Order): void {
    (o.side === 'buy' ? this.bids : this.asks).remove(o);
    this.orders.delete(o.id);
    this.byOwner.get(o.owner)?.delete(o.id);
    this.setReserve(this.account(o.owner), o, 0);
  }

  private match(acc: Account, taker: Order, limit: number, budgeted = false): void {
    const book = taker.side === 'buy' ? this.asks : this.bids;
    while (taker.remaining > 0) {
      const level = book.best();
      if (!level) return;
      if (taker.side === 'buy' ? level.price > limit : level.price < limit) return;
      if (level.price < this.band.lo || level.price > this.band.hi) return;
      const maker = level.queue[0] as Order;
      // Сделка с самим собой запрещена: снимаем свою старую заявку и идём дальше.
      if (maker.owner === taker.owner) {
        this.drop(maker);
        continue;
      }
      let qty = Math.min(taker.remaining, maker.remaining);
      if (budgeted) {
        qty = Math.min(qty, maxAffordable(freeCash(acc), level.price, taker.takerPpm));
        if (qty <= 0) return;
      }
      this.execute(taker, maker, level, qty);
    }
  }

  private execute(taker: Order, maker: Order, level: Level, qty: number): void {
    const price = level.price;
    const notional = price * qty;
    const buyOrder = taker.side === 'buy' ? taker : maker;
    const sellOrder = taker.side === 'buy' ? maker : taker;
    const buyer = this.account(buyOrder.owner);
    const seller = this.account(sellOrder.owner);
    const takerFee = feeOf(notional, taker.takerPpm);
    const makerFee = feeOf(notional, maker.makerPpm);
    const buyerFee = taker.side === 'buy' ? takerFee : makerFee;
    const sellerFee = taker.side === 'buy' ? makerFee : takerFee;

    taker.remaining -= qty;
    maker.remaining -= qty;
    level.qty -= qty;

    if (buyOrder.reserved > 0) this.setReserve(buyer, buyOrder, this.reserveFor(buyOrder, buyOrder.remaining));
    this.setReserve(seller, sellOrder, sellOrder.remaining);

    buyer.cash -= notional + buyerFee;
    buyer.shares += qty;
    seller.cash += notional - sellerFee;
    seller.shares -= qty;
    this.feesCollected += buyerFee + sellerFee;
    for (const [a, fee] of [
      [buyer, buyerFee],
      [seller, sellerFee],
    ] as const) {
      a.feesPaid += fee;
      a.tradeCount++;
      a.volume += qty;
    }

    if (maker.remaining === 0) this.drop(maker);

    this.lastPrice = price;
    const trade: Trade = {
      id: this.nextTradeId++,
      time: this.now,
      price,
      qty,
      buyer: buyer.id,
      seller: seller.id,
      taker: taker.side,
      buyOrder: buyOrder.id,
      sellOrder: sellOrder.id,
      buyerFee,
      sellerFee,
      makerTime: maker.time,
    };
    for (const fn of this.listeners) fn(trade);
  }

  /** Полная сверка: бросает исключение при любом нарушении. */
  audit(expectedCash?: number, expectedShares?: number): { cash: number; shares: number } {
    let cash = this.feesCollected;
    let shares = 0;
    const resCash = new Map<number, number>();
    const resShares = new Map<number, number>();
    for (const o of this.orders.values()) {
      if (o.remaining <= 0) throw new Error(`Пустая заявка ${o.id} в стакане`);
      const m = o.side === 'buy' ? resCash : resShares;
      m.set(o.owner, (m.get(o.owner) ?? 0) + o.reserved);
    }
    for (const a of this.accounts.values()) {
      cash += a.cash;
      shares += a.shares;
      if (!Number.isSafeInteger(a.cash) || !Number.isSafeInteger(a.shares)) throw new Error(`Нецелый баланс ${a.id}`);
      if (a.cash < 0 || a.shares < 0) throw new Error(`Отрицательный баланс ${a.id}`);
      if (freeCash(a) < 0 || freeShares(a) < 0) throw new Error(`Резерв больше баланса ${a.id}`);
      if (a.reservedCash !== (resCash.get(a.id) ?? 0)) throw new Error(`Резерв денег не сходится ${a.id}`);
      if (a.reservedShares !== (resShares.get(a.id) ?? 0)) throw new Error(`Резерв акций не сходится ${a.id}`);
    }
    for (const side of [this.bids, this.asks]) {
      for (const l of side.levels) {
        if (l.qty !== l.queue.reduce((s, o) => s + o.remaining, 0)) throw new Error(`Объём уровня ${l.price}`);
      }
    }
    const b = this.bestBid;
    const s = this.bestAsk;
    if (b !== null && s !== null && b >= s) throw new Error(`Стакан пересёкся: ${b} >= ${s}`);
    if (expectedCash !== undefined && cash !== expectedCash) throw new Error(`Деньги: ${cash} != ${expectedCash}`);
    if (expectedShares !== undefined && shares !== expectedShares)
      throw new Error(`Акции: ${shares} != ${expectedShares}`);
    return { cash, shares };
  }
}
