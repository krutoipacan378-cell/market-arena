import { type Account, freeCash, freeShares, maxAffordable } from '../core/account';
import type { LimitOptions, Order, PlaceResult, Side } from '../core/exchange';
import type { Fees } from '../core/exchange';
import { Rng } from '../core/rng';
import { strategy } from '../bots/registry';
import type { Bot, BotContext, Fill, MarketView, OwnAccount, OwnOrder, Params, StrategyDef } from '../bots/types';

/** Площадка, на которой торгует бот: живая биржа или исторический рынок. */
export interface Venue {
  readonly now: number;
  readonly lastPrice: number;
  getFees(): Readonly<Fees>;
  account(id: number): Account;
  ordersOf(id: number): Readonly<Order>[];
  limit(id: number, side: Side, price: number, qty: number, opts?: LimitOptions): PlaceResult;
  market(id: number, side: Side, qty: number): PlaceResult;
  cancel(id: number, orderId: number): boolean;
  cancelAll(id: number, side?: Side): number;
}

export interface BotSpec {
  readonly strategyId: string;
  readonly params: Params;
  /** Участник турнира: капитал одинаковый у всех, половина в акциях. */
  readonly contender?: boolean;
  /** Капитал задан точно, в долях baseEquity; половина в акциях. */
  readonly wealth?: number;
}

/**
 * Временное состояние поверх стратегии: пока оно действует, бот не думает сам.
 * idle — ничего не делает, hacked и cat — торгуют наугад, close — продаёт всё перед закрытием счёта.
 */
export type DirectiveKind = 'panic' | 'forced' | 'whale' | 'greed' | 'idle' | 'hacked' | 'cat' | 'close';

export interface Directive {
  readonly kind: DirectiveKind;
  readonly side: Side | 'random';
  readonly startAt: number;
  readonly until: number;
  readonly everyMs: number;
  readonly slice: number;
  left: number;
  nextAt: number;
}

/** Настроение и условия, в которых работают все боты. Меняется ползунками и событиями. */
export interface Conditions {
  /** 0…1 */
  fear: number;
  greed: number;
  /** Множитель объёма стоящих заявок. */
  liquidity: number;
  /** Во сколько раз маркет-мейкеры раздвигают цены. */
  spread: number;
  /** Во сколько раз чаще думают случайные трейдеры. */
  moon: number;
}

export const NORMAL: Readonly<Conditions> = { fear: 0, greed: 0, liquidity: 1, spread: 1, moon: 1 };
/** Те, кто держит стакан. */
export const QUOTERS: ReadonlySet<string> = new Set(['maker', 'grid', 'scalper']);

export interface BotSlot {
  readonly id: number;
  name: string;
  def: StrategyDef;
  params: Params;
  readonly account: Account;
  readonly startEquity: number;
  readonly fills: Fill[];
  avgCost: number;
  directive: Directive | null;
  /** dormant — зритель, ещё не вышел на рынок; closed — фонд закрыт. Такие не торгуют. */
  out: 'dormant' | 'closed' | null;
  /** Сколько раз стратегия бросила исключение. В норме 0. */
  errors: number;
}

interface Runtime extends BotSlot {
  bot: Bot;
  readonly rng: Rng;
  readonly ctx: BotContext;
  readonly pending: Fill[];
  nextThink: number;
}

const FILL_MEMORY = 24;
const none = (reason: PlaceResult['reason']): PlaceResult => ({ ok: false, orderId: 0, filled: 0, reason });

/** Обычная комиссия, к которой боты привыкли. Выше неё они торгуют рыночными заявками реже. */
const USUAL_TAKER_PPM = 500;

/** Запускает ботов: каждый видит только публичный рынок и собственный счёт. */
export class BotDesk {
  private readonly runtimes: Runtime[] = [];
  private readonly index = new Map<number, Runtime>();
  private readonly rng: Rng;
  lastError: string | null = null;
  readonly mood: Conditions = { ...NORMAL };

  constructor(
    private readonly venue: Venue,
    private readonly market: MarketView,
    rng: Rng,
  ) {
    this.rng = rng;
  }

  get slots(): readonly BotSlot[] {
    return this.runtimes;
  }

  slot(id: number): BotSlot | undefined {
    return this.index.get(id);
  }

  add(id: number, name: string, spec: BotSpec, price: number): void {
    const def = strategy(spec.strategyId);
    const account = this.venue.account(id);
    const rng = this.rng.fork(id);
    const params = Object.freeze({ ...spec.params });
    const base = {
      id,
      name,
      def,
      params,
      account,
      startEquity: account.cash + account.shares * price,
      fills: [] as Fill[],
      avgCost: price,
      directive: null as Directive | null,
      out: null as BotSlot['out'],
      errors: 0,
      bot: def.create(params, rng.fork('bot')),
      rng,
      pending: [] as Fill[],
      nextThink: this.venue.now + rng.range(0, def.thinkMs[1]),
    };
    const rt: Runtime = Object.assign(base, { ctx: this.context(id, account, base, rng) });
    this.runtimes.push(rt);
    this.index.set(id, rt);
  }

  private context(
    id: number,
    account: Account,
    slot: { readonly startEquity: number; readonly avgCost: number; readonly def: StrategyDef },
    rng: Rng,
  ): BotContext {
    const { venue, market, mood } = this;
    const me: OwnAccount = Object.freeze({
      get cash() {
        return account.cash;
      },
      get shares() {
        return account.shares;
      },
      get freeCash() {
        return freeCash(account);
      },
      get freeShares() {
        return freeShares(account);
      },
      get equity() {
        return account.cash + account.shares * venue.lastPrice;
      },
      get startEquity() {
        return slot.startEquity;
      },
      get exposure() {
        const eq = account.cash + account.shares * venue.lastPrice;
        return eq > 0 ? (account.shares * venue.lastPrice) / eq : 0;
      },
      get avgCost() {
        return slot.avgCost;
      },
      get orders(): readonly OwnOrder[] {
        return venue
          .ordersOf(id)
          .map((o) => ({ id: o.id, side: o.side, price: o.price, remaining: o.remaining, time: o.time }));
      },
    });

    /** Чем выше комиссия, тем реже бот готов платить за срочность. */
    const tooExpensive = (): boolean => {
      const extra = venue.getFees().takerPpm - USUAL_TAKER_PPM;
      return extra > 0 && rng.chance(1 - Math.exp(-extra / 4000));
    };

    const limit = (side: Side, rawPrice: number, rawQty: number, opts?: LimitOptions): PlaceResult => {
      let want = rawPrice;
      // Сговор: маркет-мейкеры отодвигают цены от середины.
      if (mood.spread !== 1 && QUOTERS.has(slot.def.id)) want = market.mid + (rawPrice - market.mid) * mood.spread;
      const price = Math.round(want);
      let qty = Math.round(rawQty * mood.liquidity * (1 - 0.5 * mood.fear));
      if (side === 'sell' && mood.greed > 0 && !QUOTERS.has(slot.def.id) && rng.chance(mood.greed * 0.6)) return none('no-shares');
      if (!(price > 0) || !(qty > 0)) return none(price > 0 ? 'bad-qty' : 'bad-price');
      const fees = venue.getFees();
      qty = Math.min(
        qty,
        side === 'buy'
          ? maxAffordable(freeCash(account), price, Math.max(fees.takerPpm, fees.makerPpm))
          : freeShares(account),
      );
      return qty > 0 ? venue.limit(id, side, price, qty, opts) : none(side === 'buy' ? 'no-cash' : 'no-shares');
    };

    const take = (side: Side, rawQty: number): PlaceResult => {
      let qty = Math.round(rawQty);
      if (!(qty > 0)) return none('bad-qty');
      if (tooExpensive()) return none('no-liquidity');
      if (side === 'sell' && mood.greed > 0 && rng.chance(mood.greed * 0.6)) return none('no-shares');
      if (side === 'sell') qty = Math.min(qty, freeShares(account));
      return qty > 0 ? venue.market(id, side, qty) : none('no-shares');
    };

    return Object.freeze({
      market,
      me,
      rng,
      buyLimit: (p: number, q: number, o?: LimitOptions) => limit('buy', p, q, o),
      sellLimit: (p: number, q: number, o?: LimitOptions) => limit('sell', p, q, o),
      buyMarket: (q: number) => take('buy', q),
      sellMarket: (q: number) => take('sell', q),
      cancel: (orderId: number) => venue.cancel(id, orderId),
      cancelAll: (side?: Side) => venue.cancelAll(id, side),
      size: (f: number) => Math.max(1, Math.round((me.equity * f) / Math.max(1, venue.lastPrice))),
    });
  }

  /** Учесть сделку бота. Бот узнает о ней перед следующим think. */
  recordFill(id: number, fill: Fill): void {
    const s = this.index.get(id);
    if (!s) return;
    if (fill.side === 'buy') {
      const after = s.account.shares;
      if (after > 0) s.avgCost = (s.avgCost * (after - fill.qty) + fill.price * fill.qty) / after;
    }
    s.fills.push(fill);
    if (s.fills.length > FILL_MEMORY) s.fills.shift();
    s.pending.push(fill);
    if (s.pending.length > 200) s.pending.shift();
  }

  setDirective(id: number, d: Omit<Directive, 'nextAt'> | null): void {
    const s = this.index.get(id);
    if (s) s.directive = d && { ...d, nextAt: d.startAt };
  }

  nameOf(strategyId: string): string {
    return strategy(strategyId).name;
  }

  /** Бот меняет стратегию. Счёт, имя владельца денег и история сделок остаются. */
  convert(id: number, spec: BotSpec, name: string): void {
    const s = this.index.get(id);
    if (!s) return;
    const def = strategy(spec.strategyId);
    this.venue.cancelAll(id);
    s.def = def;
    s.name = name;
    s.params = Object.freeze({ ...spec.params });
    s.bot = def.create(s.params, s.rng.fork('bot'));
    s.pending.length = 0;
    s.nextThink = this.venue.now + s.rng.range(0, def.thinkMs[1]);
  }

  /** Страх и жадность: бот поддаётся настроению вместо того, чтобы думать. */
  private swayed(s: Runtime): boolean {
    const { fear, greed } = this.mood;
    if (fear > 0 && s.account.shares > 0 && s.rng.chance(fear * (0.04 + 0.3 * s.def.panicProne))) {
      s.ctx.cancelAll();
      s.ctx.sellMarket(Math.ceil(s.account.shares * s.rng.range(0.03, 0.12)));
      return true;
    }
    if (greed > 0 && !QUOTERS.has(s.def.id) && s.rng.chance(greed * (0.04 + 0.2 * s.def.panicProne))) {
      s.ctx.buyMarket(s.ctx.size(s.rng.range(0.02, 0.08)));
      return true;
    }
    return false;
  }

  /** Один шаг рынка. Порядок ботов каждый раз новый, чтобы ни у кого не было вечного преимущества. */
  run(): void {
    const now = this.venue.now;
    const due: Runtime[] = [];
    for (const s of this.runtimes) if (!s.out && (s.nextThink <= now || (s.directive && s.directive.nextAt <= now))) due.push(s);
    this.rng.shuffle(due);
    for (const s of due) {
      try {
        if (s.directive && now >= s.directive.startAt) this.follow(s, s.directive);
        else if (s.nextThink <= now) {
          for (const f of s.pending.splice(0)) s.bot.onFill?.(f, s.ctx);
          if (!this.swayed(s)) s.bot.think(s.ctx);
        }
      } catch (e) {
        s.errors++;
        this.lastError = `${s.name}: ${e instanceof Error ? e.message : String(e)}`;
      }
      if (s.nextThink <= now) s.nextThink = now + s.rng.range(s.def.thinkMs[0], s.def.thinkMs[1]) / (s.def.id === 'noise' ? this.mood.moon : 1);
    }
  }

  private follow(s: Runtime, d: Directive): void {
    const now = this.venue.now;
    if (d.kind === 'close' && s.account.shares === 0) {
      // Всё продано: счёт закрыт, деньги остаются на нём.
      this.venue.cancelAll(s.id);
      s.directive = null;
      s.out = 'closed';
      return;
    }
    if (now >= d.until || d.left <= 0) {
      s.directive = null;
      return;
    }
    if (now < d.nextAt) return;
    d.nextAt = now + d.everyMs * s.rng.range(0.7, 1.3);
    this.venue.cancelAll(s.id);
    if (d.kind === 'idle') return;
    if (d.side === 'random') {
      const side = s.rng.chance(0.5) ? 'buy' : 'sell';
      const q = Math.ceil(d.slice * s.rng.range(0.2, 1.8));
      this.venue.market(s.id, side, side === 'sell' ? Math.max(1, Math.min(q, s.account.shares)) : q);
      return;
    }
    const qty = Math.min(d.left, d.slice, d.side === 'sell' ? s.account.shares : d.left);
    if (qty <= 0) {
      s.directive = null;
      return;
    }
    // Событие действует через обычную рыночную заявку со счёта этого бота.
    const r = this.venue.market(s.id, d.side, qty);
    d.left -= r.filled;
    if (r.reason === 'no-cash') s.directive = null;
  }
}
