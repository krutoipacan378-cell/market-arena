import { Exchange, type Fees, type Side, type Trade } from '../core/exchange';
import { MarketData, BAR_MS, type Bar } from '../core/market-data';
import { Rng } from '../core/rng';
import { PublicMarket } from '../bots/public-market';
import { isFund, openWatch, type QuantWatch } from '../bots/quant-watch';
import { strategy } from '../bots/registry';
import type { MarketView, NewsItem } from '../bots/types';
import { BotDesk, type BotSpec, type Conditions } from './bot-desk';
import { type EventId, eventSpec } from './events/catalog';
import { EventEngine } from './events/engine';
import { Gate } from './gate';
import { League } from './corp/league';
import { type Draft, NewsDesk } from './news-wire';
import type { NewsTemplate } from './news/templates';
import { buildPopulation } from './population';
import { Tides } from './tides';

/** Шаг рынка, мс рыночного времени. */
export const TICK_MS = 100;

/** Столько секунд без сделок ещё обычная пауза. */
const QUIET_S = 5;

export interface SimConfig {
  readonly seed: number | string;
  readonly population: readonly BotSpec[];
  readonly fees: Fees;
  /** Цена размещения: ориентир до первой сделки, центы. */
  readonly startPrice: number;
  /** Средний капитал бота, центы. */
  readonly baseEquity: number;
  /** Среднее время между новостями, мс; 0 — без новостей. */
  readonly newsEveryMs: number;
  /** Зрители: счета с деньгами, которые выходят на рынок только по событию «Нашествие новичков». */
  readonly spectators?: number;
  /** Приливы капитала: рынок ходит и без игрока. */
  readonly tides?: boolean;
}

export const DEFAULTS = {
  fees: { takerPpm: 500, makerPpm: 100 },
  startPrice: 10_000,
  baseEquity: 5_000_000,
  newsEveryMs: 80_000,
} as const;

/** Событие «Бога». Сила 0.1…1 и длительность в секундах необязательны: есть значения из каталога. */
export type GodEvent =
  | { readonly type: EventId; readonly power?: number; readonly seconds?: number }
  | { readonly type: 'news'; readonly good: boolean }
  | { readonly type: 'whale'; readonly side: Side };

/** Живой рынок: биржа, боты, новости. Не знает ни об экране, ни о времени компьютера. */
export class Simulation {
  readonly exchange: Exchange;
  readonly data: MarketData;
  readonly market: MarketView;
  readonly desk: BotDesk;
  readonly news: NewsItem[] = [];
  readonly gate: Gate;
  readonly events: EventEngine;
  /** Модели квант-фондов. null — на этом рынке их нет. */
  readonly quant: QuantWatch | null;
  /** Гонка квант-фирм за деньги вкладчиков. Начинается, когда её откроют. */
  readonly league: League | null;
  /** Приливы капитала. null — на этом рынке их нет. */
  readonly tides: Tides | null;
  /** Ползунки «Бога»; события добавляются к ним. */
  readonly base: Partial<Conditions> = {};
  /** Полуширина коридора цен, доля. */
  bandWidth = 0.08;
  private fees: Fees;
  private extraFee = 0;
  private readonly editor: NewsDesk;
  /** Новости по заказу событий. Отдельно, чтобы обычное расписание от них не менялось. */
  private readonly special: NewsDesk;
  private readonly wire: ReturnType<typeof PublicMarket.create>;
  private readonly rng: Rng;
  private readonly newsRng: Rng;
  private nextNews: number;
  private nextNewsId = 1;
  private ticks = 0;
  /** Сколько секунд подряд нет ни одной сделки. */
  private silence = 0;
  private readonly barListeners: ((b: Bar) => void)[] = [];
  readonly totals: { cash: number; shares: number };

  constructor(readonly config: SimConfig) {
    this.rng = new Rng(config.seed);
    this.newsRng = this.rng.fork('news');
    const eventRng = this.rng.fork('events');
    this.exchange = new Exchange(config.startPrice, config.fees);
    this.data = new MarketData(config.startPrice);
    this.wire = PublicMarket.create(this.exchange, this.data);
    this.market = this.wire.view;
    this.quant = config.population.some((b) => isFund(b.strategyId)) ? openWatch(this.market) : null;
    this.gate = new Gate(this.exchange, eventRng.fork('gate'));
    this.desk = new BotDesk(this.gate, this.market, this.rng.fork('desk'));
    this.editor = new NewsDesk(this.newsRng.fork('texts'));
    this.special = new NewsDesk(eventRng.fork('texts'));
    this.events = new EventEngine(this, eventRng);
    this.fees = { ...config.fees };
    this.nextNews = config.newsEveryMs > 0 ? 20_000 + this.newsRng.exp(config.newsEveryMs) : Infinity;

    this.exchange.onTrade((t) => this.onTrade(t));
    this.totals = { cash: 0, shares: 0 };
    this.populate();
    this.tides = config.tides ? new Tides(this, new Rng(`${config.seed}:tides`)) : null;
    this.league = this.quant ? new League(this, this.quant) : null;
  }

  private populate(): void {
    const { startPrice, baseEquity, seed, spectators = 0 } = this.config;
    const active = this.config.population.length;
    const population = [...this.config.population, ...(spectators > 0 ? buildPopulation({ newbie: 1 }, `${seed}:guests`, spectators) : [])];
    const rng = this.rng.fork('wealth');
    const count = new Map<string, number>();
    population.forEach((spec, id) => {
      const def = strategy(spec.strategyId);
      const n = (count.get(def.id) ?? 0) + 1;
      count.set(def.id, n);
      const equity = spec.contender || spec.wealth ? baseEquity * (spec.wealth ?? 1) : baseEquity * def.capital * Math.exp(rng.gauss() * 0.45 - 0.1);
      const exposure = spec.contender || spec.wealth ? 0.5 : def.startExposure;
      const shares = Math.max(0, Math.round((equity * exposure) / startPrice));
      const cash = Math.max(0, Math.round(equity - shares * startPrice));
      this.join(id, cash, shares);
      this.desk.add(id, isFund(def.id) ? def.name : `${def.name} ${n}`, spec, startPrice);
      const slot = this.desk.slot(id);
      if (slot && id >= active) slot.out = 'dormant';
    });
  }

  /** Открыть счёт участнику (боту или игроку). Учитывается в контрольных суммах. */
  join(id: number, cash: number, shares: number): void {
    this.exchange.open(id, cash, shares);
    this.totals.cash += cash;
    this.totals.shares += shares;
  }

  get now(): number {
    return this.exchange.now;
  }

  onBar(fn: (b: Bar) => void): void {
    this.barListeners.push(fn);
  }

  private onTrade(t: Trade): void {
    this.data.trade(t.price, t.qty, t.taker);
    this.wire.publishTrade({ time: t.time, price: t.price, qty: t.qty, taker: t.taker });
    this.desk.recordFill(t.buyer, {
      time: t.time,
      side: 'buy',
      price: t.price,
      qty: t.qty,
      maker: t.taker === 'sell',
    });
    this.desk.recordFill(t.seller, {
      time: t.time,
      side: 'sell',
      price: t.price,
      qty: t.qty,
      maker: t.taker === 'buy',
    });
  }

  step(): void {
    this.ticks++;
    this.exchange.now = this.ticks * TICK_MS;
    if (this.now % BAR_MS === 0) {
      const bar = this.data.roll();
      for (const fn of this.barListeners) fn(bar);
      this.wire.expireNews();
      this.quant?.second(this.market);
      this.league?.second();
      this.tides?.second();
      this.corridor(bar);
    }
    if (this.now >= this.nextNews) {
      this.nextNews = this.now + 15_000 + this.newsRng.exp(this.config.newsEveryMs);
      this.air(this.editor, this.editor.next());
    }
    for (const d of [this.editor, this.special]) for (const n of d.due(this.now, this.exchange.lastPrice)) this.publish(n.draft, n.about);
    this.events.step();
    if (this.exchange.halted) return;
    this.gate.deliver();
    this.desk.run();
  }

  /**
   * Коридор стоит вокруг средней цены сделок. Но если весь стакан ушёл за его край, сделок нет, средняя
   * не меняется, и рынок замер бы навсегда. Поэтому в тишине коридор сам идёт к заявкам и понемногу
   * расширяется. Цену он не назначает: она изменится только с первой сделкой.
   */
  private corridor(bar: Bar): void {
    const { exchange, bandWidth } = this;
    if (bar.volume > 0) this.silence = 0;
    else if (!exchange.halted) this.silence++;
    let ref = this.market.ema(20);
    let width = bandWidth;
    if (this.silence > QUIET_S) {
      const t = this.silence - QUIET_S;
      const { bestBid: bid, bestAsk: ask } = exchange;
      const near = bid !== null && bid > ref ? bid : ask !== null && ask < ref ? ask : ref;
      const reach = 0.02 * t;
      ref *= 1 + Math.min(reach, Math.max(-reach, near / ref - 1));
      width = Math.min(0.5, bandWidth + 0.01 * Math.max(0, t - QUIET_S));
    }
    exchange.setBand(ref * (1 - width), ref * (1 + width));
  }

  publish(draft: Draft, about?: number): NewsItem {
    const item: NewsItem = { id: this.nextNewsId++, time: this.now, ...draft, ...(about === undefined ? {} : { about }) };
    this.news.push(item);
    if (this.news.length > 100) this.news.shift();
    this.wire.publishNews(item);
    return item;
  }

  /** Новость из шаблона; за слухом потянется развязка. */
  private air(from: NewsDesk, t: NewsTemplate, size?: number): NewsItem {
    const { draft, follow } = from.write(t, size);
    const item = this.publish(draft);
    follow(item.id, this.now, this.exchange.lastPrice);
    return item;
  }

  /** Заказать новость: направление и сила заданы, текст выберет редакция. */
  report(dir: 1 | -1, size: number, rumor = false): NewsItem {
    return this.air(this.special, this.special.choose(dir, rumor), size);
  }

  /**
   * Событие режима «Бог». Цену не трогает: см. events/engine.ts.
   * Возвращает фразу о том, что произошло.
   */
  trigger(e: GodEvent): string {
    const id: EventId = e.type === 'news' ? ((e as { good: boolean }).good ? 'good-news' : 'bad-news') : e.type === 'whale' ? `whale-${(e as { side: Side }).side}` : e.type;
    const spec = eventSpec(id);
    const o = e as { power?: number; seconds?: number };
    return this.events.trigger(id, o.power ?? spec.power, o.seconds ?? spec.seconds);
  }

  /** Ползунки страха, жадности и ликвидности. */
  setClimate(c: Partial<Conditions>): void {
    Object.assign(this.base, c);
    this.events.apply();
  }

  setFees(fees: Fees): void {
    this.fees = { ...fees };
    this.surcharge(this.extraFee);
  }

  /** Налог поверх обычной комиссии. */
  surcharge(ppm: number): void {
    this.extraFee = ppm;
    const cap = (v: number): number => Math.min(50_000, Math.round(v));
    this.exchange.setFees({ takerPpm: cap(this.fees.takerPpm + ppm), makerPpm: cap(this.fees.makerPpm + ppm / 5) });
  }

  audit(): void {
    this.exchange.audit(this.totals.cash, this.totals.shares);
  }
}
