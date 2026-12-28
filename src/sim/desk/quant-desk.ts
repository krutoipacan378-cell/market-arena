import { freeCash, freeShares, maxAffordable, type Account } from '../../core/account';
import type { Side, Trade } from '../../core/exchange';
import { Rng } from '../../core/rng';
import type { BotSpec } from '../bot-desk';
import { LIVE_MIX } from '../mixes';
import { buildPopulation } from '../population';
import { DEFAULTS, Simulation, TICK_MS } from '../simulation';
import { type ChatId, lots, WHALES, type WhaleId, whaleSpec } from './cast';
import { type Backtest, backtest, type BacktestSpec, HORIZON, type ModelId, MODELS, Signals } from './signals';
import { type Bonds, type ChatMsg, type Pending, type Rfq, WhaleDesk, type WhaleState } from './whales';

export const DAY_MS = 600_000;
/** Рынок до прихода игрока: на этих данных модели учатся. */
const WARMUP_MS = 1_800_000;
/** Альфа-робот: сглаживание цели, мёртвая зона в долях лимита и темп, лоты в секунду. */
const SMOOTH = 0.05;
const BAND = 0.15;
const PACE = 120;

/** Тариф крупного участника. */
const FEES = { takerPpm: 100, makerPpm: 20 };

/** Книга деска. 1 лот движка = 1000 акций, поэтому деньги на экране в тысячу раз больше. */
export const BOOK = {
  /** Центы движка: 300 млн $. */
  cash: 30_000_000,
  /** Лоты: 2 млн акций, около 200 млн $. */
  shares: 2000,
  /** Мягкий лимит отклонения от нейтральной позиции, лоты. */
  limit: 1000,
  /** Выше этого деск не пустит биржевая система. */
  hard: 1900,
  /** Дневной убыток, после которого роботы выключаются: 2 млн $. */
  stop: 200_000,
} as const;

/** Откуда взялась прибыль. */
export type Source = 'maker' | 'alpha' | 'block' | 'manual';
export const SOURCES: readonly Source[] = ['maker', 'alpha', 'block', 'manual'];

interface Ledger {
  /** Лоты относительно нуля. */
  pos: number;
  /** Деньги, центы движка. */
  cash: number;
  fees: number;
  fills: number;
  volume: number;
}

export interface MakerSettings {
  readonly on: boolean;
  /** Объём каждой стороны, лоты. */
  readonly size: number;
  /** Осторожность 0…1: превращается в γ, цену риска запаса. */
  readonly care: number;
  /** Во сколько раз шире расчётной ставить цены, 1…3. */
  readonly width: number;
}
export interface AlphaSettings {
  readonly on: boolean;
  /** Доля лимита, доверенная модели, 0…1. */
  readonly weights: Readonly<Record<ModelId, number>>;
}

export type DeskCommand =
  | { readonly k: 'order'; readonly side: Side; readonly qty: number; readonly price?: number }
  | { readonly k: 'cancel'; readonly id?: number }
  /** now — закрыть всё по рынку и остановить роботов; slow — раздать частями за минуту всё, кроме позиции альфа-робота. */
  | { readonly k: 'flatten'; readonly how: 'now' | 'slow' }
  | { readonly k: 'maker'; readonly set: Partial<MakerSettings> }
  | { readonly k: 'alpha'; readonly on?: boolean; readonly weights?: Partial<Record<ModelId, number>> }
  | { readonly k: 'chat'; readonly to: ChatId; readonly text: string }
  | { readonly k: 'quote'; readonly to: WhaleId; readonly bid: number; readonly ask: number }
  | { readonly k: 'backtest'; readonly spec: BacktestSpec };

export interface ModelState {
  readonly id: ModelId;
  readonly forecast: number;
  readonly feature: number;
  readonly conviction: number;
  readonly ic: number;
  readonly hit: number;
  readonly t: number;
  readonly n: number;
  /** Прибыль на бумаге с начала дня: 1000 лотов × убеждённость, без издержек. */
  readonly paper: number;
}

export interface LedgerState {
  readonly source: Source;
  readonly pnl: number;
  readonly pos: number;
  readonly fees: number;
  readonly fills: number;
  readonly volume: number;
}

export interface DeskState {
  readonly position: number;
  /** Средняя цена позиции, тики; 0 — позиции нет. */
  readonly avg: number;
  readonly ledgers: readonly LedgerState[];
  readonly maker: MakerSettings & { readonly bid: number | null; readonly ask: number | null; readonly fair: number; readonly half: number; readonly gamma: number; readonly kappa: number };
  readonly alpha: AlphaSettings & { readonly forecast: number; readonly target: number };
  readonly models: readonly ModelState[];
  /** Размах цены за секунду, доля. */
  readonly sigma: number;
  /** Сколько можно потерять за минуту в худшем случае из ста. */
  readonly risk: number;
  readonly drawdown: number;
  readonly stopped: boolean;
  readonly unwinding: number;
  readonly whales: readonly WhaleState[];
  readonly rfq: Rfq | null;
  readonly pending: Pending | null;
}

export interface DeskReport {
  readonly full: boolean;
  readonly pnl: number;
  readonly drawdown: number;
  readonly maxPosition: number;
  readonly maxRisk: number;
  readonly endPosition: number;
  readonly ledgers: readonly LedgerState[];
  readonly models: readonly ModelState[];
  readonly whales: readonly WhaleState[];
  readonly bonds: Bonds;
  readonly curve: readonly { readonly t: number; readonly pnl: number; readonly price: number; readonly pos: number }[];
  readonly volume: number;
}

export interface DeskFill {
  readonly id: number;
  readonly time: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  readonly fee: number;
  readonly who: string;
  readonly bar: number;
}


const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Рабочий день кванта: книга, модели, роботы и киты в чате. */
export class QuantDesk {
  readonly sim: Simulation;
  readonly signals = new Signals();
  readonly whales: WhaleDesk;
  readonly account: Account;
  readonly t0: number;
  readonly end: number;
  readonly fills: DeskFill[] = [];
  readonly startEquity: number;
  maker: MakerSettings = { on: false, size: 100, care: 0.5, width: 1.6 };
  alpha: AlphaSettings = { on: false, weights: { book: 0.3, flow: 0, revert: 0.3, trend: 0, words: 0 } };
  /** Середина рынка без заявок деска. */
  mark: number;
  private readonly ledgers = Object.fromEntries(SOURCES.map((s) => [s, { pos: 0, cash: 0, fees: 0, fills: 0, volume: 0 }])) as Record<Source, Ledger>;
  private readonly tags = new Map<number, Source>();
  /** Чья заявка исполняется прямо сейчас. */
  private acting: Source = 'manual';
  private avg = 0;
  private net = 0;
  private pressure = 0;
  /** Обратная средняя дальность сделок от середины, 1/тик. */
  private kappa = 0.3;
  private quotes: { bid: number | null; ask: number | null; fair: number; half: number; gamma: number } = { bid: null, ask: null, fair: 0, half: 0, gamma: 0 };
  private unwind: { left: number; dir: 1 | -1; until: number; tag: Source; /** Позицию альфа-робота не трогать. */ spare: boolean } | null = null;
  private target = 0;
  private readonly paper = Object.fromEntries(MODELS.map((m) => [m.id, 0])) as Record<ModelId, number>;
  private readonly curve: { t: number; pnl: number; price: number; pos: number }[] = [];
  private peak = 0;
  private drawdown = 0;
  private maxPosition = 0;
  private maxRisk = 0;
  private stopped = false;
  private warned = 0;
  private overSince = 0;
  private lastBar = { buy: 0, sell: 0 };

  constructor(
    readonly id: number,
    seed: string,
    bonds: Bonds = {},
  ) {
    const { whale: _, ...crowd } = LIVE_MIX;
    const small = buildPopulation(crowd, seed, 295);
    const big: BotSpec[] = WHALES.map((w) => ({ strategyId: 'whale', params: {}, wealth: (w.wealth * 100) / DEFAULTS.baseEquity }));
    this.sim = new Simulation({ ...DEFAULTS, fees: FEES, seed, population: [...small, ...big] });
    const bots = Object.fromEntries(WHALES.map((w, i) => [w.id, small.length + i])) as Record<WhaleId, number>;
    for (const w of WHALES) {
      const slot = this.sim.desk.slot(bots[w.id]);
      if (slot) slot.name = w.name;
    }
    const self = this;
    this.whales = new WhaleDesk(
      this.sim,
      bots,
      new Rng(`whales:${seed}`),
      {
        position: () => self.net,
        hard: () => self.hard,
        pressure: () => self.pressure,
        suggest: (qty) => self.suggest(qty),
        settle: (w, side, price, qty) => self.settle(w, side, price, qty),
      },
      bonds,
    );
    this.sim.onBar((b) => {
      this.lastBar = { buy: b.buyVolume, sell: b.volume - b.buyVolume };
    });
    this.sim.exchange.onTrade((t) => {
      this.kappa = clamp(1 / (1 / this.kappa + (Math.abs(t.price - this.mark) - 1 / this.kappa) * 0.002), 0.05, 1);
      this.onTrade(t);
    });
    this.mark = DEFAULTS.startPrice;
    while (this.sim.now < WARMUP_MS) {
      this.sim.step();
      this.mark = this.sim.market.mid;
      this.whales.warm();
      if (this.sim.now % 1000 === 0) this.learn();
    }
    this.sim.join(id, BOOK.cash, BOOK.shares);
    this.account = this.sim.exchange.account(id);
    this.t0 = this.sim.now;
    this.end = this.t0 + DAY_MS;
    this.startEquity = BOOK.cash + BOOK.shares * this.mark;
    this.sample();
    this.whales.open();
    this.whales.post('risk', 'risk', `Лимит позиции ${lots(BOOK.limit)} акций, дневной стоп −2 млн $. Нейтральный запас ${lots(BOOK.shares)} акций в риск не входит.`);
  }

  /** Больше этого биржевая система деска не пропустит. После дневного стопа планка ниже. */
  get hard(): number {
    return this.stopped ? BOOK.limit / 2 : BOOK.hard;
  }

  get done(): boolean {
    return this.sim.now >= this.end;
  }

  /** Заработано за день. Цена нейтрального запаса сюда не входит: он не решение игрока. */
  get pnl(): number {
    return SOURCES.reduce((s, k) => s + this.value(this.ledgers[k]), 0);
  }

  private value(l: Ledger): number {
    return l.cash + l.pos * this.mark;
  }

  get position(): number {
    return this.net;
  }

  private outsideMid(): number {
    const x = this.sim.exchange;
    const b = x.bestExcluding('buy', this.id);
    const a = x.bestExcluding('sell', this.id);
    return a !== null && b !== null ? (a + b) / 2 : x.lastPrice;
  }

  /** Объём пяти лучших цен без заявок деска. */
  private depth(side: Side): number {
    const x = this.sim.exchange;
    let sum = 0;
    const top = x.depth(side, 5);
    for (const l of top) sum += l.qty;
    const far = top.at(-1)?.price;
    if (far !== undefined && this.account) for (const o of x.ordersOf(this.id)) if (o.side === side && (side === 'buy' ? o.price >= far : o.price <= far)) sum -= o.remaining;
    return Math.max(0, sum);
  }

  private learn(): void {
    this.signals.second({ mid: this.mark, bidQty: this.depth('buy'), askQty: this.depth('sell'), buyVolume: this.lastBar.buy, sellVolume: this.lastBar.sell, words: this.account ? this.whales.words() : 0 });
  }

  // Шаг рынка

  step(): void {
    if (this.done) return;
    this.sim.step();
    this.mark = this.outsideMid();
    this.whales.step();
    const { now } = this.sim;
    if (now % 1000 === 0) this.second();
    this.trim();
    this.makeMarket();
    const { pnl } = this;
    this.peak = Math.max(this.peak, pnl);
    this.drawdown = Math.max(this.drawdown, this.peak - pnl);
  }

  private second(): void {
    const before = this.signals.mids.at(-1) ?? this.mark;
    // Бумажная прибыль: решение принято секунду назад, цена узнаётся сейчас.
    for (const m of MODELS) this.paper[m.id] += this.signals.conviction(m.id) * BOOK.limit * (this.mark - before);
    this.learn();
    this.sample();
    this.guard();
    this.trade();
    this.slice();
    this.cross();
    this.maxPosition = Math.max(this.maxPosition, Math.abs(this.net));
    this.maxRisk = Math.max(this.maxRisk, this.risk);
  }

  /**
   * Внутренний зачёт по середине рынка: если блок оставил длинную позицию, а маркет-мейкер её распродал,
   * у обоих остаётся то, что заработано к этому моменту, а не две встречные ставки на цену.
   * Альфа-робот не участвует: его позиция и есть его ставка.
   */
  private cross(): void {
    for (const [i, j] of [['block', 'maker'], ['block', 'manual'], ['maker', 'manual']] as const) {
      const a = this.ledgers[i];
      const b = this.ledgers[j];
      if (a.pos * b.pos >= 0) continue;
      const d = Math.sign(a.pos) * Math.min(Math.abs(a.pos), Math.abs(b.pos));
      a.pos -= d;
      a.cash += d * this.mark;
      b.pos += d;
      b.cash -= d * this.mark;
    }
  }

  private sample(): void {
    this.curve.push({ t: this.sim.now - this.t0, pnl: this.pnl, price: this.mark, pos: this.net });
  }

  /** Потеря за минуту, которую цена превысит лишь в одном случае из ста, если размах останется прежним. */
  get risk(): number {
    return 2.33 * this.signals.sigma * Math.sqrt(60) * Math.abs(this.net) * this.mark;
  }

  private guard(): void {
    const { now } = this.sim;
    if (!this.stopped && this.pnl <= -BOOK.stop) {
      this.stopped = true;
      this.maker = { ...this.maker, on: false };
      this.stopAlpha();
      this.cancelBy();
      this.whales.post('risk', 'risk', `Дневной стоп: убыток больше 2 млн $. Роботы выключены, позицию закрываю за минуту. Дальше можно торговать руками, но не больше ${lots(BOOK.limit / 2)} акций.`, 'bad');
      if (this.net !== 0) this.startUnwind(this.net, 60_000);
    }
    const over = Math.abs(this.net) - BOOK.limit;
    if (over <= 0) {
      this.overSince = 0;
      return;
    }
    if (this.overSince === 0) this.overSince = now;
    if (now - this.warned > 45_000) {
      this.warned = now;
      this.whales.post('risk', 'risk', `Позиция выше лимита на ${lots(over)} акций. Разгружай, через полминуты начну сам.`, 'bad');
    }
    if (now - this.overSince > 30_000 && !this.unwind) this.startUnwind(this.net > 0 ? over : -over, 30_000);
  }

  // Заявки

  /** Сколько лотов стоит в ручных заявках этой стороны. */
  private resting(side: Side): number {
    let n = 0;
    for (const o of this.sim.exchange.ordersOf(this.id)) if (o.side === side && this.tags.get(o.id) === 'manual') n += o.remaining;
    return n;
  }

  /** Позицию набрали блоком или роботом, и ручные заявки могут вывести её за предел: они снимаются. */
  private trim(): void {
    for (const [side, dir] of [['buy', 1], ['sell', -1]] as const) {
      if (this.net * dir <= 0 || this.net * dir + this.resting(side) <= this.hard || this.resting(side) === 0) continue;
      for (const o of this.sim.exchange.ordersOf(this.id)) if (o.side === side && this.tags.get(o.id) === 'manual') this.sim.exchange.cancel(this.id, o.id);
      this.whales.post('risk', 'risk', `Снял твои заявки на ${side === 'buy' ? 'покупку' : 'продажу'}: вместе с позицией они выходили за предел.`, 'bad');
    }
  }

  private act<T>(tag: Source, fn: () => T): T {
    const was = this.acting;
    this.acting = tag;
    try {
      return fn();
    } finally {
      this.acting = was;
    }
  }

  private place(tag: Source, side: Side, price: number, qty: number, postOnly: boolean): number {
    const x = this.sim.exchange;
    const f = x.getFees();
    const can = side === 'buy' ? maxAffordable(freeCash(this.account), price, Math.max(f.takerPpm, f.makerPpm)) : freeShares(this.account);
    const q = Math.min(Math.round(qty), can);
    if (q <= 0 || price <= 0) return 0;
    const r = this.act(tag, () => x.limit(this.id, side, price, q, { postOnly }));
    if (r.orderId) this.tags.set(r.orderId, tag);
    return r.orderId;
  }

  private take(tag: Source, side: Side, qty: number): number {
    const q = Math.min(Math.round(qty), side === 'sell' ? freeShares(this.account) : qty);
    if (q <= 0) return 0;
    return this.act(tag, () => this.sim.exchange.market(this.id, side, q)).filled;
  }

  private cancelBy(tag?: Source): void {
    for (const o of this.sim.exchange.ordersOf(this.id)) if (tag === undefined || this.tags.get(o.id) === tag) this.sim.exchange.cancel(this.id, o.id);
    const live = new Set(this.sim.exchange.ordersOf(this.id).map((o) => o.id));
    for (const id of this.tags.keys()) if (!live.has(id)) this.tags.delete(id);
  }

  private onTrade(t: Trade): void {
    if (t.buyer !== this.id && t.seller !== this.id) return;
    const side: Side = t.buyer === this.id ? 'buy' : 'sell';
    const maker = t.taker !== side;
    const tag = maker ? (this.tags.get(side === 'buy' ? t.buyOrder : t.sellOrder) ?? 'manual') : this.acting;
    this.book(tag, side, t.price, t.qty, side === 'buy' ? t.buyerFee : t.sellerFee);
    this.pressure += side === 'buy' ? t.qty : -t.qty;
    this.note(side, t.price, t.qty, side === 'buy' ? t.buyerFee : t.sellerFee, this.sim.desk.slot(side === 'buy' ? t.seller : t.buyer)?.name ?? 'Бот');
  }

  private note(side: Side, price: number, qty: number, fee: number, who: string): void {
    this.fills.push({ id: (this.fills.at(-1)?.id ?? 0) + 1, time: this.sim.now, side, price, qty, fee, who, bar: this.sim.data.current.i });
    if (this.fills.length > 600) this.fills.splice(0, 200);
  }

  private book(tag: Source, side: Side, price: number, qty: number, fee: number): void {
    const l = this.ledgers[tag];
    const d = side === 'buy' ? qty : -qty;
    l.pos += d;
    l.cash -= d * price + fee;
    l.fees += fee;
    l.fills++;
    l.volume += qty;
    const was = this.net;
    this.net += d;
    if (this.net === 0) this.avg = 0;
    else if (was === 0 || was > 0 !== this.net > 0) this.avg = price;
    else if (Math.abs(this.net) > Math.abs(was)) this.avg = (this.avg * Math.abs(was) + price * qty) / Math.abs(this.net);
  }

  // Блоки

  private settle(whale: WhaleId, side: Side, price: number, qty: number): boolean {
    const bot = this.sim.desk.slots.find((s) => s.name === whaleSpec(whale).name);
    if (!bot) return false;
    const after = this.net + (side === 'buy' ? qty : -qty);
    if (Math.abs(after) > this.hard && Math.abs(after) > Math.abs(this.net)) return false;
    // Свои заявки роботов не должны мешать большой сделке.
    this.cancelBy('maker');
    this.cancelBy('alpha');
    const ok = side === 'buy' ? this.sim.exchange.block(this.id, bot.id, price, qty) : this.sim.exchange.block(bot.id, this.id, price, qty);
    if (!ok) return false;
    this.book('block', side, price, qty, 0);
    this.note(side, price, qty, 0, whaleSpec(whale).name);
    return true;
  }

  /** Какую пару цен поставить на блок: ожидаемый проход по стакану плюс плата за риск на время разгрузки. */
  suggest(qty: number): { bid: number; ask: number } {
    const buy = this.whales ? this.whales.sweep(1, qty) - this.mark : 0;
    const sell = this.whales ? this.mark - this.whales.sweep(-1, qty) : 0;
    const fair = this.mark * (1 + this.forecast());
    const swing = this.signals.sigma * this.mark * Math.sqrt(30);
    // Полная книга просит разгрузки: обе цены сдвигаются против позиции.
    const lean = (this.net / BOOK.limit) * swing * 0.4;
    return { bid: Math.floor(fair - sell * 0.6 - swing * 0.15 - lean), ask: Math.ceil(fair + buy * 0.6 + swing * 0.15 - lean) };
  }

  // Модели и роботы

  /** Общий прогноз: модели, взвешенные долями лимита. */
  forecast(): number {
    let f = 0;
    let w = 0;
    for (const m of MODELS) {
      const k = this.alpha.weights[m.id];
      f += k * this.signals.forecast(m.id);
      w += k;
    }
    return w > 0 ? f / Math.max(1, w) : 0;
  }

  /** Маркет-мейкер Авельянеды и Стойкова: цена сдвигается против запаса, ширина зависит от размаха. */
  private makeMarket(): void {
    const gamma = 0.003 * 20 ** this.maker.care;
    const { size } = this.maker;
    const s = this.signals.sigma * this.mark;
    const risk = gamma * s * s * 20;
    const half = Math.max(1, (risk / 2 + Math.log(1 + gamma / this.kappa) / gamma) * this.maker.width);
    // Позицию альфа-робота набрали нарочно: против неё маркет-мейкер не работает.
    const q = (this.net - this.ledgers.alpha.pos) / size;
    const shift = clamp(q * risk, -3 * half, 3 * half);
    const fair = this.mark * (1 + (this.alpha.on ? this.forecast() : 0)) - shift;
    if (!this.maker.on) {
      this.quotes = { bid: null, ask: null, fair, half, gamma };
      return;
    }
    const x = this.sim.exchange;
    const topAsk = x.bestExcluding('sell', this.id);
    const topBid = x.bestExcluding('buy', this.id);
    const want = {
      buy: this.net >= BOOK.limit ? null : Math.min(Math.round(fair - half), (topAsk ?? Infinity) - 1),
      sell: this.net <= -BOOK.limit ? null : Math.max(Math.round(fair + half), (topBid ?? 0) + 1),
    };
    for (const side of ['buy', 'sell'] as const) {
      const price = want[side];
      const mine = x.ordersOf(this.id).filter((o) => o.side === side && this.tags.get(o.id) === 'maker');
      const [o] = mine;
      // Место в очереди дороже одного тика.
      if (o && price !== null && mine.length === 1 && Math.abs(o.price - price) <= 1 && o.remaining >= size * 0.5) continue;
      for (const old of mine) x.cancel(this.id, old.id);
      if (price !== null) this.place('maker', side, price, size, true);
    }
    const live = x.ordersOf(this.id).filter((o) => this.tags.get(o.id) === 'maker');
    this.quotes = { bid: live.find((o) => o.side === 'buy')?.price ?? null, ask: live.find((o) => o.side === 'sell')?.price ?? null, fair, half, gamma };
  }

  /** Альфа-робот: ведёт свою часть позиции к цели, которую задают модели. */
  private trade(): void {
    const raw = clamp(
      Math.round(MODELS.reduce((s, m) => s + this.alpha.weights[m.id] * this.signals.conviction(m.id), 0) * BOOK.limit),
      -BOOK.limit,
      BOOK.limit,
    );
    this.target += (raw - this.target) * SMOOTH;
    this.cancelBy('alpha');
    if (!this.alpha.on) return;
    const want = this.target - this.ledgers.alpha.pos;
    if (Math.abs(want) < BOOK.limit * BAND) return;
    const side: Side = want > 0 ? 'buy' : 'sell';
    const room = side === 'buy' ? BOOK.limit - this.net : BOOK.limit + this.net;
    const qty = Math.min(Math.abs(want), PACE, room);
    if (qty <= 0) return;
    this.take('alpha', side, qty);
  }

  /** Робот выключен: дальше его позицию ведёт квант, поэтому она переходит в ручные по текущей цене. */
  private stopAlpha(): void {
    this.alpha = { ...this.alpha, on: false };
    this.cancelBy('alpha');
    const { alpha, manual } = this.ledgers;
    manual.pos += alpha.pos;
    manual.cash -= alpha.pos * this.mark;
    alpha.cash += alpha.pos * this.mark;
    alpha.pos = 0;
  }

  /** Разгрузить qty лотов: знак показывает, какая это позиция, длинная или короткая. */
  private startUnwind(qty: number, ms: number): void {
    const dir = qty > 0 ? -1 : 1;
    // Разгрузка записывается на тот источник, чья позиция в эту сторону больше.
    const others = this.net - this.ledgers.alpha.pos;
    const spare = this.alpha.on && others * qty > 0;
    const tag = SOURCES.filter((s) => !spare || s !== 'alpha').sort((a, b) => (this.ledgers[a].pos - this.ledgers[b].pos) * dir)[0] as Source;
    this.unwind = { left: Math.abs(qty), dir, until: this.sim.now + ms, tag, spare };
  }

  /** Каждую секунду доля остатка, чтобы не продавить стакан. */
  private slice(): void {
    const u = this.unwind;
    if (!u) return;
    // Позицию могли уже закрыть рукой или блоком: за ноль разгрузка не идёт.
    u.left = Math.min(u.left, -u.dir * (this.net - (u.spare ? this.ledgers.alpha.pos : 0)));
    if (u.left <= 0) {
      this.unwind = null;
      return;
    }
    const secs = Math.max(1, Math.round((u.until - this.sim.now) / 1000));
    u.left -= this.take(u.tag, u.dir > 0 ? 'buy' : 'sell', Math.ceil(u.left / secs));
    if (u.left <= 0) this.unwind = null;
  }

  // Команды

  /** Возвращает ответ для игрока, если он нужен. */
  command(c: Exclude<DeskCommand, { k: 'backtest' }>): { text: string; bad: boolean } | null {
    const bad = (text: string): { text: string; bad: boolean } => ({ text, bad: true });
    const good = (text: string): { text: string; bad: boolean } => ({ text, bad: false });
    switch (c.k) {
      case 'order': {
        if (!Number.isSafeInteger(c.qty) || c.qty <= 0) return bad('Объём должен быть больше нуля.');
        const after = this.net + (c.side === 'buy' ? c.qty : -c.qty);
        if (Math.abs(after) > this.hard && Math.abs(after) > Math.abs(this.net)) return bad(`Риск не пропустил: позиция стала бы ${lots(after)} акций, а предел ${lots(this.hard)}.`);
        const dir = c.side === 'buy' ? 1 : -1;
        if (c.price !== undefined && (after + dir * this.resting(c.side)) * dir > this.hard) return bad(`Риск не пропустил: вместе с уже стоящими заявками выйдет больше ${lots(this.hard)} акций.`);
        const word = c.side === 'buy' ? 'Куплено' : 'Продано';
        if (c.price === undefined) {
          const n = this.take('manual', c.side, c.qty);
          return n > 0 ? good(`${word} ${lots(n)} акций по рынку${n < c.qty ? ', на остальное не хватило заявок' : ''}.`) : bad('Не исполнено: нет встречных заявок или свободных денег.');
        }
        if (!Number.isSafeInteger(c.price) || c.price <= 0) return bad('Цена должна быть больше нуля.');
        const was = this.fills.length;
        const id = this.place('manual', c.side, c.price, c.qty, false);
        if (id) return good('Заявка стоит в стакане.');
        return this.fills.length > was ? good(`${word} сразу: цена пересекла рынок.`) : bad('Заявка не принята: не хватает свободных денег или акций.');
      }
      case 'cancel':
        if (c.id !== undefined) this.sim.exchange.cancel(this.id, c.id);
        else {
          this.maker = { ...this.maker, on: false };
          this.stopAlpha();
          this.unwind = null;
          this.cancelBy();
          this.makeMarket();
          return good('Заявки сняты, роботы остановлены.');
        }
        return null;
      case 'flatten': {
        if (c.how === 'slow') {
          // Альфа-робот ведёт свою часть сам, её не трогаем.
          const qty = this.net - (this.alpha.on ? this.ledgers.alpha.pos : 0);
          if (qty === 0) return good('Разгружать нечего.');
          this.startUnwind(qty, 60_000);
          return good(`${qty > 0 ? 'Продаю' : 'Откупаю'} ${lots(qty)} акций частями за минуту.`);
        }
        this.stopAlpha();
        this.maker = { ...this.maker, on: false };
        this.unwind = null;
        this.cancelBy();
        if (this.net === 0) return good('Позиция уже нейтральная.');
        const { net } = this;
        this.startUnwind(net, 0);
        this.slice();
        this.unwind = null;
        return this.net === net ? bad('Не вышло: в стакане нет встречных заявок.') : good(this.net === 0 ? 'Позиция закрыта, роботы остановлены.' : `Закрыто частично, осталось ${lots(this.net)} акций.`);
      }
      case 'maker': {
        if (this.stopped && c.set.on) return bad('Дневной стоп: роботы сегодня больше не включаются.');
        const m = { ...this.maker, ...c.set };
        this.maker = { on: m.on, size: clamp(Math.round(m.size), 10, 500), care: clamp(m.care, 0, 1), width: clamp(m.width, 1, 3) };
        if (!m.on) this.cancelBy('maker');
        this.makeMarket();
        return null;
      }
      case 'alpha': {
        if (this.stopped && c.on) return bad('Дневной стоп: роботы сегодня больше не включаются.');
        const w = { ...this.alpha.weights };
        for (const m of MODELS) {
          const v = c.weights?.[m.id];
          if (v !== undefined && Number.isFinite(v)) w[m.id] = clamp(v, 0, 1);
        }
        this.alpha = { on: c.on ?? this.alpha.on, weights: w };
        if (!this.alpha.on) this.stopAlpha();
        return null;
      }
      case 'chat':
        this.whales.chat(c.to, c.text);
        return null;
      case 'quote':
        this.whales.quote(c.to, c.bid, c.ask);
        return null;
    }
  }

  test(spec: BacktestSpec): Backtest {
    const x = this.sim.exchange;
    const spread = (x.bestExcluding('sell', this.id) ?? this.mark) - (x.bestExcluding('buy', this.id) ?? this.mark);
    return backtest(this.signals, { ...spec, hold: clamp(Math.round(spec.hold), 2, 120) }, spread + (2 * this.mark * FEES.takerPpm) / 1e6);
  }

  // Снимок для экрана

  private ledgerStates(): LedgerState[] {
    return SOURCES.map((source) => {
      const l = this.ledgers[source];
      return { source, pnl: this.value(l), pos: l.pos, fees: l.fees, fills: l.fills, volume: l.volume };
    });
  }

  private modelStates(): ModelState[] {
    return MODELS.map(({ id }) => ({
      id,
      forecast: this.signals.forecast(id),
      feature: this.signals.feature(id),
      conviction: this.signals.conviction(id),
      ...this.signals.score(id),
      paper: this.paper[id],
    }));
  }

  state(): DeskState {
    return {
      position: this.net,
      avg: this.avg,
      ledgers: this.ledgerStates(),
      maker: { ...this.maker, ...this.quotes, kappa: this.kappa },
      alpha: { ...this.alpha, forecast: this.forecast(), target: this.target },
      models: this.modelStates(),
      sigma: this.signals.sigma,
      risk: this.risk,
      drawdown: this.drawdown,
      stopped: this.stopped,
      unwinding: this.unwind?.left ?? 0,
      whales: this.whales.states(),
      rfq: this.whales.rfq,
      pending: this.whales.pending,
    };
  }

  messagesAfter(id: number): ChatMsg[] {
    return this.whales.log.filter((m) => m.id > id);
  }

  report(): DeskReport {
    this.cancelBy();
    this.whales.close();
    const last = { t: this.sim.now - this.t0, pnl: this.pnl, price: this.mark, pos: this.net };
    return {
      full: this.done,
      pnl: this.pnl,
      drawdown: this.drawdown,
      maxPosition: this.maxPosition,
      maxRisk: this.maxRisk,
      endPosition: this.net,
      ledgers: this.ledgerStates(),
      models: this.modelStates(),
      whales: this.whales.states(),
      bonds: this.whales.bonds(),
      curve: [...this.curve, last],
      volume: SOURCES.reduce((s, k) => s + this.ledgers[k].volume, 0),
    };
  }
}

export { HORIZON, TICK_MS };
