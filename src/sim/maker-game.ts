import { freeCash, freeShares, maxAffordable, type Account } from '../core/account';
import type { Trade } from '../core/exchange';
import { Rng } from '../core/rng';
import { BAR_MS } from '../core/market-data';
import { buildDebrief, type Debrief, type DebriefCore, type FillRecord } from './debrief';
import { LEVELS, type LevelSpec } from './mixes';
import type { GoalMetric, GoalState, RoundSpec } from './rounds';
import { type Simulation, TICK_MS } from './simulation';

export const ROUND_MS = 300_000;

export interface Quote {
  bid: number;
  ask: number;
  size: number;
}

/** Раунд маркет-мейкера: котировки игрока, учёт прибыли и риска. */
export class MakerGame {
  readonly t0: number;
  readonly end: number;
  readonly startEquity: number;
  readonly startShares: number;
  readonly fills: FillRecord[] = [];
  readonly account: Account;
  /** Капитал ботов на старте раунда: место игрока считается за то же время. */
  readonly botBase: ReadonlyMap<number, { readonly equity: number; readonly shares: number }>;
  private readonly startMark: number;
  follow = false;
  spread = 0;
  inventory = 0;
  hold = 0;
  /** Части inventory: лишние акции и недостающие относительно старта. */
  surplus = 0;
  shortage = 0;
  /** Середина рынка без учёта заявок игрока: по ней оценивается запас. */
  mark: number;
  private offBid = 0;
  private offAsk = 0;
  private size = 0;
  private nextFollow = 0;
  private bothTicks = 0;
  private ticks = 0;
  private readonly mids: number[] = [];
  private readonly curve: { t: number; pnl: number; price: number; shares: number }[] = [];
  private readonly orderMid = new Map<number, number>();
  private readonly crashAt: number;
  private readonly round: RoundSpec | null;
  private readonly plan: RoundSpec['events'][number][];
  private readonly quotes: { t: number; bid: number | null; ask: number | null }[] = [];
  private peak = 0;
  drawdown = 0;

  constructor(
    readonly sim: Simulation,
    readonly level: LevelSpec | RoundSpec,
    readonly id: number,
    seed: string,
  ) {
    this.round = 'goals' in level ? level : null;
    this.plan = [...(this.round?.events ?? [])];
    this.t0 = sim.now;
    this.end = sim.now + (this.round?.durationMs ?? ROUND_MS);
    sim.join(id, level.cash, level.shares);
    this.account = sim.exchange.account(id);
    this.startShares = level.shares;
    this.mark = this.outsideMid();
    this.startEquity = level.cash + level.shares * this.mark;
    this.startMark = this.mark;
    this.mids.push(this.mark);
    this.botBase = new Map(sim.desk.slots.map((s) => [s.id, { equity: s.account.cash + s.account.shares * this.mark, shares: s.account.shares }]));
    const rng = new Rng(`round:${seed}`);
    this.crashAt = rng.chance(level.crashChance) ? this.t0 + rng.range(90_000, 220_000) : Infinity;
    sim.exchange.onTrade((t) => this.onTrade(t));
    this.sample();
  }

  private outsideMid(): number {
    const x = this.sim.exchange;
    const b = x.bestExcluding('buy', this.id);
    const a = x.bestExcluding('sell', this.id);
    return a !== null && b !== null ? (a + b) / 2 : x.lastPrice;
  }

  get done(): boolean {
    return this.sim.now >= this.end;
  }

  get equity(): number {
    return this.account.cash + this.account.shares * this.mark;
  }

  get pnl(): number {
    return this.equity - this.startEquity;
  }

  /**
   * Заработано игрой. Цена стартовых акций меняется и без участия игрока,
   * поэтому в результат, место и рекорд она не входит.
   */
  get result(): number {
    return this.pnl - this.hold;
  }

  /** Доход бота за раунд тоже без стартовых акций: так место честное. */
  botGain(id: number, cash: number, shares: number): number {
    const b = this.botBase.get(id);
    if (!b || b.equity <= 0) return 0;
    return (cash + shares * this.mark - b.equity - b.shares * (this.mark - this.startMark)) / b.equity;
  }

  /** Выставить обе цены. Возвращает пояснение, если что-то пришлось поправить. */
  quote(q: Quote): string | null {
    if (![q.bid, q.ask, q.size].every((v) => Number.isSafeInteger(v) && v > 0)) {
      return 'Цены и объём должны быть больше нуля.';
    }
    if (q.bid >= q.ask) return 'Цена покупки должна быть ниже цены продажи.';
    const note = this.place(q.bid, q.ask, q.size);
    const mid = this.outsideMid();
    this.offBid = mid - q.bid;
    this.offAsk = q.ask - mid;
    this.size = q.size;
    this.nextFollow = this.sim.now + this.level.followMs;
    return note;
  }

  private place(rawBid: number, rawAsk: number, size: number): string | null {
    const x = this.sim.exchange;
    x.cancelAll(this.id);
    const notes: string[] = [];
    // Заявка маркет-мейкера не должна исполняться сразу: подвигаем к краю стакана.
    const topAsk = x.bestExcluding('sell', this.id);
    const topBid = x.bestExcluding('buy', this.id);
    const bid = topAsk !== null ? Math.min(rawBid, topAsk - 1) : rawBid;
    const ask = topBid !== null ? Math.max(rawAsk, topBid + 1) : rawAsk;
    if (bid !== rawBid) notes.push('Покупка подвинута: по такой цене она исполнилась бы сразу.');
    if (ask !== rawAsk) notes.push('Продажа подвинута: по такой цене она исполнилась бы сразу.');
    const f = x.getFees();
    const canBuy = maxAffordable(freeCash(this.account), bid, Math.max(f.takerPpm, f.makerPpm));
    const canSell = freeShares(this.account);
    if (canBuy < size) notes.push(canBuy > 0 ? `Денег хватило на покупку ${canBuy} шт.` : 'На покупку нет денег.');
    if (canSell < size) notes.push(canSell > 0 ? `На продажу есть только ${canSell} шт.` : 'Продавать нечего.');
    for (const [side, price, qty] of [
      ['buy', bid, Math.min(size, canBuy)],
      ['sell', ask, Math.min(size, canSell)],
    ] as const) {
      if (qty <= 0 || price <= 0) continue;
      const r = x.limit(this.id, side, price, qty, { postOnly: true });
      if (!r.ok) notes.push(side === 'buy' ? 'Биржа не приняла цену покупки.' : 'Биржа не приняла цену продажи.');
      if (r.orderId) this.orderMid.set(r.orderId, this.outsideMid());
    }
    return notes.length > 0 ? notes.join(' ') : null;
  }

  cancel(): void {
    this.sim.exchange.cancelAll(this.id);
    this.follow = false;
  }

  setFollow(on: boolean): string | null {
    if (on && this.size === 0) return 'Сначала выставь цены, потом включай следование.';
    this.follow = on;
    this.nextFollow = this.sim.now;
    return null;
  }

  /** Вернуть запас к стартовому рыночной заявкой. */
  flatten(): string {
    const x = this.sim.exchange;
    const diff = this.account.shares - this.startShares;
    if (diff === 0) return 'Запас и так равен стартовому.';
    x.cancelAll(this.id);
    const r = x.market(this.id, diff > 0 ? 'sell' : 'buy', Math.abs(diff));
    if (this.follow) this.nextFollow = this.sim.now + TICK_MS;
    if (r.filled === 0) return 'Не вышло: в стакане нет встречных заявок.';
    const verb = diff > 0 ? 'Продано' : 'Куплено';
    return `${verb} ${r.filled} шт. по рынку${r.filled < Math.abs(diff) ? ', на остальное не хватило заявок или денег' : ''}.`;
  }

  /** Один шаг рынка. */
  step(): void {
    if (this.done) return;
    const { sim } = this;
    if (sim.now >= this.crashAt && sim.now < this.crashAt + TICK_MS) sim.trigger({ type: 'crash' });
    for (const e of this.plan.filter((p) => this.t0 + p.at * 1000 <= sim.now)) {
      this.plan.splice(this.plan.indexOf(e), 1);
      sim.trigger({ type: e.event, power: e.power, seconds: e.seconds });
    }
    sim.step();
    this.reprice();
    this.peak = Math.max(this.peak, this.result);
    this.drawdown = Math.max(this.drawdown, this.peak - this.result);
    if (this.follow && sim.now >= this.nextFollow) {
      this.nextFollow = sim.now + this.level.followMs;
      this.place(Math.max(1, Math.round(this.mark - this.offBid)), Math.round(this.mark + this.offAsk), this.size);
    }
    this.ticks++;
    const sides = new Set(sim.exchange.ordersOf(this.id).map((o) => o.side));
    if (sides.size === 2) this.bothTicks++;
    if (sim.now % 1000 === 0) this.sample();
  }

  private reprice(): void {
    const next = this.outsideMid();
    const move = next - this.mark;
    this.hold += this.startShares * move;
    const extra = this.account.shares - this.startShares;
    this.inventory += extra * move;
    if (extra > 0) this.surplus += extra * move;
    else this.shortage += extra * move;
    this.mark = next;
    this.mids.push(next);
  }

  private sample(): void {
    const mine = this.sim.exchange.ordersOf(this.id);
    this.quotes.push({ t: this.sim.now - this.t0, bid: mine.find((o) => o.side === 'buy')?.price ?? null, ask: mine.find((o) => o.side === 'sell')?.price ?? null });
    this.curve.push({ t: this.sim.now - this.t0, pnl: this.result, price: this.mark, shares: this.account.shares });
  }

  private onTrade(t: Trade): void {
    if (t.buyer !== this.id && t.seller !== this.id) return;
    const side = t.buyer === this.id ? 'buy' : 'sell';
    const maker = t.taker !== side;
    const botId = side === 'buy' ? t.seller : t.buyer;
    const bot = this.sim.desk.slot(botId);
    const orderId = side === 'buy' ? t.buyOrder : t.sellOrder;
    this.spread += (side === 'buy' ? this.mark - t.price : t.price - this.mark) * t.qty;
    this.fills.push({
      id: t.id,
      time: t.time,
      side,
      price: t.price,
      qty: t.qty,
      fee: side === 'buy' ? t.buyerFee : t.sellerFee,
      mid: this.mark,
      quoteAge: maker ? t.time - t.makerTime : 0,
      quoteMid: this.orderMid.get(orderId) ?? this.mark,
      maker,
      botId,
      botName: bot?.name ?? 'Бот',
      strategyId: bot?.def.id ?? 'noise',
      strategyName: bot?.def.name ?? 'Бот',
      bar: this.sim.data.current.i,
    });
  }

  private rank(): { place: number; total: number } {
    const mine = this.result / this.startEquity;
    const rets = this.sim.desk.slots.filter((s) => s.out !== 'dormant').map((s) => this.botGain(s.id, s.account.cash, s.account.shares));
    return { place: 1 + rets.filter((r) => r > mine).length, total: rets.length + 1 };
  }

  /** Доход босса за раунд; у толпы средний. */
  private bossGain(): number {
    const id = this.round?.boss?.strategyId;
    const list = this.sim.desk.slots.filter((s) => s.def.id === id);
    return list.length > 0 ? list.reduce((x, s) => x + this.botGain(s.id, s.account.cash, s.account.shares), 0) / list.length : 0;
  }

  /** Условия раунда и как они выполняются прямо сейчас. */
  goals(): GoalState[] {
    const read: Record<GoalMetric, () => number> = {
      result: () => this.result,
      fills: () => this.fills.length,
      uptime: () => (this.ticks > 0 ? this.bothTicks / this.ticks : 0),
      drawdown: () => this.drawdown,
      stock: () => Math.abs(this.account.shares - this.startShares),
      rank: () => this.rank().place,
      boss: () => this.result / this.startEquity - this.bossGain(),
    };
    return (this.round?.goals ?? []).map((g) => {
      const value = read[g.metric]();
      // Обогнать босса значит заработать строго больше.
      const done = g.metric === 'boss' ? value > g.target : g.better === 'more' ? value >= g.target : value <= g.target;
      return { ...g, value, done };
    });
  }

  private extras(): Omit<Debrief, keyof DebriefCore> {
    const { t0, round, sim } = this;
    const goals = this.goals();
    const boss = round?.boss;
    return {
      full: this.done,
      durationMs: this.end - t0,
      drawdown: this.drawdown,
      startShares: this.startShares,
      endShares: this.account.shares,
      ret: this.result / this.startEquity,
      replay: {
        bars: sim.data.bars.filter((b) => b.i * BAR_MS >= t0).map((b) => ({ ...b })),
        quotes: this.quotes,
        news: sim.news.filter((n) => n.time >= t0).map((n) => ({ t: n.time - t0, headline: n.headline, sentiment: n.sentiment })),
        events: sim.events.history.filter((e) => e.startedAt >= t0).map((e) => ({ t: e.startedAt - t0, id: e.id, until: e.until - t0 })),
      },
      ...(round
        ? {
            round: {
              id: round.id,
              goals,
              passed: this.done && goals.every((g) => g.done),
              ...(boss ? { boss: { name: round.name, strategyId: boss.strategyId, ret: this.bossGain() } } : {}),
            },
          }
        : {}),
    };
  }

  debrief(): Debrief {
    const { place, total } = this.rank();
    const core = buildDebrief({
      t0: this.t0,
      end: this.sim.now,
      fills: this.fills,
      mids: this.mids,
      tickMs: TICK_MS,
      news: this.sim.news,
      totals: {
        startEquity: this.startEquity,
        equity: this.equity,
        pnl: this.pnl,
        result: this.result,
        spread: this.spread,
        inventory: this.inventory,
        hold: this.hold,
        fees: this.account.feesPaid,
      },
      surplus: this.surplus,
      shortage: this.shortage,
      hardest: this.level === LEVELS.hard,
      // Последняя точка графика равна итогу, даже если раунд закончен между секундами.
      curve: [...this.curve, { t: this.sim.now - this.t0, pnl: this.result, price: this.mark, shares: this.account.shares }],
      uptime: this.ticks > 0 ? this.bothTicks / this.ticks : 0,
      rank: place,
      total,
    });
    return { ...core, ...this.extras() };
  }
}
