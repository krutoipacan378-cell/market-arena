import { cleanPress } from '../sim/news/press';
import { LOT } from '../core/money';
import type { Trade } from '../core/exchange';
import { type Bar, MarketData } from '../core/market-data';
import { Rng } from '../core/rng';
import { PublicMarket } from '../bots/public-market';
import { strategy } from '../bots/registry';
import type { MarketView } from '../bots/types';
import { BotDesk, type BotSlot } from '../sim/bot-desk';
import { Evolution } from '../sim/evolution';
import { type Candle, HistoricalVenue, type VenueFill } from '../sim/historical-venue';
import { MakerGame } from '../sim/maker-game';
import { LEVELS, type LevelSpec, LIVE_MIX } from '../sim/mixes';
import { buildPopulation } from '../sim/population';
import { Corp } from '../sim/corp/corp';
import { fundPopulation, QuantFunds } from '../sim/quant-funds';
import { EVENTS } from '../sim/events/catalog';
import { LabFeed } from '../sim/lab-feed';
import { Remix } from '../sim/remix';
import { bossPopulation, roundSpec, type RoundSpec } from '../sim/rounds';
import { DEFAULTS, Simulation, TICK_MS } from '../sim/simulation';
import { LIVE_WEATHER, REPLAY_WEATHER, Weather } from '../sim/weather';
import {
  type ActiveEvent,
  type BotDetail,
  type EventId,
  type FrameMsg,
  type FromWorker,
  type HistoryMeta,
  type InitMsg,
  type LeaderRow,
  type Level,
  type NewsItem,
  type PlayerFill,
  type PlayerState,
  PLAYER_ID,
  type RosterItem,
  type Scenario,
  type Speed,
  type StrategyRow,
  type ToWorker,
  type TradeMsg,
} from './protocol';

type Emit = (m: FromWorker) => void;

/** Одна игра внутри воркера. Не знает о реальном времени: шаги считает цикл воркера. */
export interface Session {
  /** Реальное время одного шага на скорости x1, мс. */
  readonly stepMs: number;
  readonly finished: boolean;
  init(): InitMsg;
  step(): void;
  frame(speed: Speed, rich: boolean): FrameMsg;
  handle(m: ToWorker): void;
}

const MAX_TRADES = 80;
const WARMUP_MS = 120_000;
/** «Богу» история длиннее: квант-моделям нужно на чём учиться. */
const GOD_WARMUP_MS = 600_000;
const DEPTH = 12;
/** Зрители для события «Нашествие новичков». */
const SPECTATORS = 40;
/** Лаборатории хватает четырёх обновлений в секунду. */
const LAB_EVERY = 3;
/** Потерял больше 70 % капитала — разорён. */
const RUIN = 0.3;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function leaderboard(
  slots: readonly BotSlot[],
  price: number,
  extra?: { equity: number; ret: number },
  /** Своя мерка дохода вместо доходности с открытия рынка. */
  gain?: (s: BotSlot) => number,
): { leaders: LeaderRow[]; strategies: StrategyRow[]; rank: number } {
  const rows: LeaderRow[] = [];
  const agg = new Map<string, { n: number; sum: number }>();
  for (const s of slots) {
    if (s.out === 'dormant') continue;
    const equity = s.account.cash + s.account.shares * price;
    const ret = gain ? gain(s) : s.startEquity > 0 ? equity / s.startEquity - 1 : 0;
    rows.push({ id: s.id, name: s.name, strategyId: s.def.id, equity, ret });
    const a = agg.get(s.def.id) ?? { n: 0, sum: 0 };
    a.n++;
    a.sum += ret;
    agg.set(s.def.id, a);
  }
  if (extra) rows.push({ id: PLAYER_ID, name: 'Ты', strategyId: 'player', ...extra });
  rows.sort((a, b) => b.ret - a.ret || a.id - b.id);
  const rank = rows.findIndex((r) => r.id === PLAYER_ID) + 1;
  return {
    leaders: rows.slice(0, 12),
    strategies: [...agg].map(([strategyId, a]) => ({ strategyId, count: a.n, avgRet: a.sum / a.n })).sort((a, b) => b.avgRet - a.avgRet),
    rank,
  };
}

function detailOf(s: BotSlot, price: number, orders: BotDetail['orders'], now: number): BotDetail {
  return {
    id: s.id,
    name: s.name,
    strategyId: s.def.id,
    cash: s.account.cash,
    shares: s.account.shares,
    equity: s.account.cash + s.account.shares * price,
    startEquity: s.startEquity,
    avgCost: s.avgCost,
    tradeCount: s.account.tradeCount,
    feesPaid: s.account.feesPaid,
    state: s.out ? s.out : s.directive && now >= s.directive.startAt ? s.directive.kind : 'normal',
    params: Object.entries(s.def.params).map(([k, spec]) => ({ label: spec.label, value: s.params[k] ?? spec.def })),
    orders,
    fills: [...s.fills].reverse(),
  };
}

/** Цена размещения в «Боге»: у каждого рынка своя, от 30 до 300 $. */
export const listing = (seed: string): number => Math.round(3000 * Math.exp(new Rng(`${seed}:listing`).range(0, Math.log(10))));

export function botArray(slots: readonly BotSlot[], price: number, unitsPerDollar: number): Float32Array {
  const out = new Float32Array(slots.length * 3);
  slots.forEach((s, i) => {
    const inShares = s.account.shares * price;
    const eq = s.account.cash + inShares;
    out[i * 3] = eq / unitsPerDollar;
    out[i * 3 + 1] = s.startEquity > 0 ? eq / s.startEquity - 1 : 0;
    out[i * 3 + 2] = eq > 0 ? inShares / eq : 0;
  });
  return out;
}

export const bankrupts = (slots: readonly BotSlot[], price: number): number[] =>
  slots
    .filter((s) => s.out === 'closed' || s.directive?.kind === 'close' || (s.out === null && s.account.cash + s.account.shares * price < s.startEquity * RUIN))
    .map((s) => s.id);

export const rosterOf = (slots: readonly BotSlot[]): RosterItem[] =>
  slots.map((s) => ({ id: s.id, name: s.name, strategyId: s.def.id }));

/** Живой рынок: режимы «Бог», «Игрок», «Эволюция». */
export class LiveSession implements Session {
  readonly stepMs = TICK_MS;
  private sim: Simulation;
  private readonly evolution: Evolution | null = null;
  private readonly game: MakerGame | null = null;
  private trades: TradeMsg[] = [];
  private tradeTotal = 0;
  private closed: Bar[] = [];
  private news: NewsItem[] = [];
  private newsSeen = 0;
  private stress = 0;
  private selected: number | null = null;
  private rank = 0;
  private takerPpm: number = DEFAULTS.fees.takerPpm;
  private debriefSent = false;
  private feed!: LabFeed;
  private weather = new Weather(...LIVE_WEATHER);
  private remix: Remix | null = null;
  private quants: QuantFunds | null = null;
  private corp: Corp | null = null;
  private frames = 0;
  private startedSeen = 0;
  /** Тот же рынок, в который никто не вмешивается. */
  private readonly twin: Simulation | null = null;
  private twinClosed: Bar[] = [];
  private readonly scenario: Scenario | null;
  private readonly round: RoundSpec | null = null;
  private readonly plan: { at: number; step: Scenario['steps'][number] }[] = [];

  constructor(
    private readonly mode: 'god' | 'player' | 'evolution',
    private readonly seed: string,
    private readonly level: Level,
    private readonly emit: Emit,
    extra: { readonly twin?: boolean | undefined; readonly scenario?: Scenario | undefined; readonly round?: string | undefined } = {},
  ) {
    this.scenario = extra.scenario ?? null;
    if (mode === 'evolution') {
      this.evolution = new Evolution(seed, LIVE_MIX);
      this.sim = this.evolution.sim;
    } else {
      if (mode === 'player' && extra.round) {
        this.round = roundSpec(extra.round) ?? null;
        if (!this.round) throw new Error('Такого раунда нет');
      }
      const { round } = this;
      const spec: LevelSpec = round ?? LEVELS[level];
      const world = round ? (round.seed ?? `${seed}:${round.id}`) : `${seed}:${level}`;
      const config = {
        ...DEFAULTS,
        seed: mode === 'player' ? world : seed,
        ...(mode === 'god' ? { startPrice: listing(seed), tides: true } : {}),
        ...(round?.takerPpm ? { fees: { takerPpm: round.takerPpm, makerPpm: Math.round(round.takerPpm / 5) } } : {}),
        newsEveryMs: mode === 'player' ? spec.newsEveryMs : DEFAULTS.newsEveryMs,
        population: [
          ...buildPopulation(mode === 'player' ? spec.mix : LIVE_MIX, round?.seed ?? seed),
          ...(mode === 'god' ? fundPopulation() : []),
          // Капитал босса считается от счёта игрока: проценты у обоих сравнимы.
          ...(round?.boss ? bossPopulation({ ...round.boss, wealth: (round.boss.wealth * (spec.cash + spec.shares * DEFAULTS.startPrice)) / DEFAULTS.baseEquity }) : []),
        ],
        spectators: mode === 'god' || round?.events.some((e) => e.event === 'newbies') ? SPECTATORS : 0,
      };
      this.sim = new Simulation(config);
      const warmup = mode === 'god' ? GOD_WARMUP_MS : WARMUP_MS;
      while (this.sim.now < warmup) this.sim.step();
      if (extra.twin && mode === 'god') {
        this.twin = new Simulation(config);
        while (this.twin.now < warmup) this.twin.step();
        this.twin.onBar((b) => this.twinClosed.push(b));
      }
      if (mode === 'god') {
        this.quants = new QuantFunds(this.sim);
        // Гонка идёт и в копии «Что если»: её начинает рынок, а не игрок.
        this.sim.league?.open();
        this.twin?.league?.open();
        if (this.sim.league) this.corp = new Corp(this.sim, this.sim.league, PLAYER_ID, seed, (id, power) => this.fire(power === undefined ? { type: id } : { type: id, power }));
        this.remix = new Remix(this.sim.desk, seed, this.corp?.named);
      }
      if (mode === 'player') this.game = new MakerGame(this.sim, spec, PLAYER_ID, world);
      for (const step of this.scenario?.steps ?? []) this.plan.push({ at: this.sim.now + step.at * 1000, step });
    }
    this.newsSeen = this.sim.news.at(-1)?.id ?? 0;
    this.attach();
  }

  /** Лотов движка в одной акции: в «Боге» лот это тысяча акций. */
  private get perLot(): number {
    return this.mode === 'god' ? 1 / LOT : 1;
  }

  private attach(): void {
    const on = this.feed?.on ?? false;
    this.feed = new LabFeed(this.sim.desk.slots, 100 * this.perLot, this.sim.exchange, PLAYER_ID);
    this.feed.open(on);
    // Рынок с приливами трясёт сильнее, и обычной погодой там считается больший ход.
    this.weather = this.sim.tides ? new Weather(0.0018, LIVE_WEATHER[1]) : new Weather(...LIVE_WEATHER);
    this.sim.exchange.onTrade((t) => this.feed.trade(t));
    this.sim.exchange.onTrade((t: Trade) => {
      this.tradeTotal++;
      this.trades.push({ id: t.id, time: t.time, price: t.price, qty: t.qty, buyer: t.buyer, seller: t.seller, taker: t.taker });
      if (this.trades.length > MAX_TRADES * 2) this.trades = this.trades.slice(-MAX_TRADES);
    });
    this.sim.onBar((b) => this.closed.push(b));
  }

  get finished(): boolean {
    return this.debriefSent || (this.game?.done ?? false);
  }

  init(): InitMsg {
    return {
      type: 'init',
      mode: this.mode,
      real: false,
      seed: this.seed,
      scale: { price: 100, qty: this.perLot },
      roster: rosterOf(this.sim.desk.slots),
      bars: this.sim.data.bars.map((b) => ({ ...b })),
      t0: this.sim.now,
      takerPpm: this.takerPpm,
      makerPpm: Math.round(this.takerPpm / 5),
      ...(this.game ? { level: this.level, durationMs: this.game.end - this.game.t0, ...(this.round ? { round: this.round.id } : {}) } : {}),
      ...(this.twin ? { twin: true } : {}),
      ...(this.scenario ? { scenario: this.scenario } : {}),
    };
  }

  step(): void {
    if (this.game) {
      this.game.step();
      if (this.game.done) this.finish();
    } else if (this.evolution) {
      if (this.evolution.step()) {
        this.sim = this.evolution.sim;
        this.sim.setFees({ takerPpm: this.takerPpm, makerPpm: Math.round(this.takerPpm / 5) });
        this.trades = [];
        this.closed = [];
        this.tradeTotal = 0;
        this.newsSeen = 0;
        this.stress = 0;
        this.selected = null;
        this.attach();
        this.emit(this.init());
        this.emit({ type: 'evolution', state: this.evolution.state() });
      }
    } else {
      for (let i = 0; i < this.plan.length; ) {
        const p = this.plan[i] as (typeof this.plan)[number];
        if (p.at > this.sim.now) {
          i++;
          continue;
        }
        this.plan.splice(i, 1);
        this.fire({ type: p.step.event, power: p.step.power, seconds: p.step.seconds });
      }
      this.sim.step();
      this.twin?.step();
    }
    if (this.sim.now % 1000 === 0) {
      this.corp?.second();
      this.updateStress();
      this.weather.update(this.sim.market);
      this.feed.second(this.sim.now, this.sim.exchange.lastPrice, this.sim.market.mid);
    }
    for (const n of this.sim.news) {
      if (n.id <= this.newsSeen) continue;
      this.newsSeen = n.id;
      this.news.push(n);
    }
  }

  private updateStress(): void {
    const drop = 1 - this.sim.exchange.lastPrice / this.sim.market.high(25);
    const target = clamp01((drop - 0.012) / 0.06);
    this.stress += (target - this.stress) * (target > this.stress ? 0.5 : 0.12);
  }

  private finish(): void {
    if (!this.game || this.debriefSent) return;
    this.debriefSent = true;
    this.sim.exchange.cancelAll(PLAYER_ID);
    this.emit({ type: 'debrief', debrief: this.game.debrief() });
  }

  private fire(e: Parameters<Simulation['trigger']>[0]): void {
    this.emit({ type: 'notice', text: this.sim.trigger(e), tone: 'info' });
  }

  handle(m: ToWorker): void {
    const say = (text: string | null, tone: 'info' | 'bad' = 'info'): void => {
      if (text) this.emit({ type: 'notice', text, tone });
    };
    if (m.type === 'select') this.selected = m.id;
    if (m.type === 'lab') this.feed.open(m.on);
    if (m.type === 'event' && this.mode === 'god') {
      this.fire(m.event);
      const { type, power } = m.event as { type: EventId; power?: number };
      const spec = EVENTS.find((e) => e.id === type);
      if (spec) this.corp?.noticed(spec.id, power ?? spec.power);
    }
    if (m.type === 'corp') say(this.corp?.command(m.cmd) ?? null, 'bad');
    if (m.type === 'press' && this.mode === 'god') {
      const press = cleanPress(m.press);
      this.sim.staff(m.on === true, press);
      // Копия «Что если» читает те же новости: различаться должны только события.
      this.twin?.staff(m.on === true, press);
    }
    if (m.type === 'climate' && this.mode === 'god') {
      const { fear, greed, liquidity, volatility } = m.climate;
      if (volatility !== undefined && Number.isFinite(volatility) && this.sim.tides) this.sim.tides.power = Math.min(3, Math.max(0, volatility));
      this.sim.setClimate({
        ...(fear === undefined ? {} : { fear: clamp01(fear) }),
        ...(greed === undefined ? {} : { greed: clamp01(greed) }),
        ...(liquidity === undefined ? {} : { liquidity: Math.min(2, Math.max(0, liquidity)) }),
      });
    }
    if (this.quants) {
      if (m.type === 'quant') this.quants.pull(m.fund, m.lever);
      if (m.type === 'quant-run') say(this.quants.run());
      if (m.type === 'quant-test') this.emit({ type: 'backtest', result: this.quants.test(m.spec) });
    }
    if (m.type === 'mix' && this.remix && this.remix.apply(m.mix) > 0) this.emit({ type: 'roster', roster: rosterOf(this.sim.desk.slots) });
    if (m.type === 'fee' && this.mode !== 'player') {
      this.takerPpm = Math.min(20_000, Math.max(0, Math.round(m.takerPpm)));
      this.sim.setFees({ takerPpm: this.takerPpm, makerPpm: Math.round(this.takerPpm / 5) });
    }
    if (m.type === 'finish' && this.game) {
      this.finish();
      return;
    }
    if (!this.game || this.debriefSent) return;
    if (m.type === 'quote') say(this.game.quote({ bid: m.bid, ask: m.ask, size: m.size }), 'bad');
    if (m.type === 'quote-cancel') this.game.cancel();
    if (m.type === 'follow') say(this.game.setFollow(m.on), 'bad');
    if (m.type === 'flatten') say(this.game.flatten());
  }

  private player(): PlayerState | undefined {
    const g = this.game;
    if (!g) return undefined;
    const a = g.account;
    const inShares = a.shares * g.mark;
    return {
      cash: a.cash,
      shares: a.shares,
      freeCash: a.cash - a.reservedCash,
      freeShares: a.shares - a.reservedShares,
      equity: g.equity,
      startEquity: g.startEquity,
      startShares: g.startShares,
      pnl: g.pnl,
      result: g.result,
      spread: g.spread,
      inventory: g.inventory,
      hold: g.hold,
      fees: a.feesPaid,
      exposure: g.equity > 0 ? inShares / g.equity : 0,
      lossAt1pct: inShares * 0.01,
      orders: this.sim.exchange
        .ordersOf(PLAYER_ID)
        .map((o) => ({ id: o.id, side: o.side, price: o.price, remaining: o.remaining, qty: o.qty, time: o.time })),
      follow: g.follow,
      followMs: g.level.followMs,
      fillCount: g.fills.length,
      fills: g.fills
        .slice(-30)
        .reverse()
        .map(
          (f): PlayerFill => ({
            id: f.id,
            time: f.time,
            side: f.side,
            price: f.price,
            qty: f.qty,
            fee: f.fee,
            counterparty: f.botName,
            bar: f.bar,
          }),
        ),
      rank: this.rank,
    };
  }

  frame(speed: Speed, rich: boolean): FrameMsg {
    const x = this.sim.exchange;
    const slots = this.sim.desk.slots;
    const g = this.game;
    const board = rich
      ? leaderboard(
          slots,
          x.lastPrice,
          g ? { equity: g.equity, ret: g.result / g.startEquity } : undefined,
          g ? (s) => g.botGain(s.id, s.account.cash, s.account.shares) : undefined,
        )
      : null;
    if (board) this.rank = board.rank;
    const sel = this.selected === null ? undefined : this.sim.desk.slot(this.selected);
    const { events, base } = this.sim;
    const started = events.history.filter((e) => e.uid > this.startedSeen).map(({ uid, id, power, startedAt, until }): ActiveEvent => ({ uid, id, power, startedAt, until }));
    this.startedSeen = started.at(-1)?.uid ?? this.startedSeen;
    const lab = this.feed.on && this.frames++ % LAB_EVERY === 0;
    const msg: FrameMsg = {
      type: 'frame',
      now: this.sim.now,
      speed,
      last: x.lastPrice,
      bid: x.bestBid,
      ask: x.bestAsk,
      bids: x.depth('buy', DEPTH),
      asks: x.depth('sell', DEPTH),
      trades: this.trades.slice(-MAX_TRADES),
      tradeTotal: this.tradeTotal,
      closed: this.closed.map((b) => ({ ...b })),
      current: { ...this.sim.data.current },
      bots: botArray(slots, x.lastPrice, 100 * this.perLot),
      alarmed: slots.filter((s) => !s.out && s.directive && this.sim.now >= s.directive.startAt).map((s) => s.id),
      stress: this.stress,
      weather: { kind: this.weather.kind, level: this.weather.level },
      events: events.active.map(({ uid, id, power, startedAt, until }) => ({ uid, id, power, startedAt, until })),
      started,
      climate: { fear: base.fear ?? 0, greed: base.greed ?? 0, liquidity: base.liquidity ?? 1, volatility: this.sim.tides?.power ?? 0 },
      halted: x.halted,
      bankrupt: bankrupts(slots, x.lastPrice),
      dormant: slots.filter((s) => s.out === 'dormant').map((s) => s.id),
      ...(lab ? { lab: this.feed.data(this.sim.now, x.lastPrice) } : {}),
      ...(this.twin ? { twin: { last: this.twin.exchange.lastPrice, closed: this.twinClosed, current: { ...this.twin.data.current } } } : {}),
      ...(rich && this.quants ? { quants: this.quants.state() } : {}),
      ...(rich && this.corp ? { corp: this.corp.state(), press: this.sim.press } : {}),
      ...(this.corp ? { mail: this.corp.drain() } : {}),
      news: this.news,
      takerPpm: x.getFees().takerPpm,
      feesCollected: x.feesCollected,
      ...(board ? { leaders: board.leaders, strategies: board.strategies } : {}),
      ...(sel
        ? {
            detail: detailOf(
              sel,
              x.lastPrice,
              x.ordersOf(sel.id).map((o) => ({ side: o.side, price: o.price, qty: o.remaining })),
              this.sim.now,
            ),
          }
        : {}),
    };
    const p = this.player();
    this.trades = [];
    this.closed = [];
    this.twinClosed = [];
    this.news = [];
    return p && g ? { ...msg, player: p, ...(rich && this.round ? { goals: g.goals() } : {}), timeLeftMs: Math.max(0, g.end - this.sim.now) } : msg;
  }

  evolutionState(): FromWorker | null {
    return this.evolution ? { type: 'evolution', state: this.evolution.state() } : null;
  }
}

export interface HistoryFile extends HistoryMeta {
  readonly rows: readonly (readonly [number, number, number, number, number, number, number])[];
}

const REPLAY_WARMUP = 100;
const REPLAY_CASH_DOLLARS = 100_000;
/** Реальная история волатильнее и ликвиднее игрушечного рынка: комиссия 0,05 % / 0,01 %. */
const REPLAY_FEES = { takerPpm: 500, makerPpm: 100 };

/** Реплей: боты и игрок торгуют по историческим ценам. Будущие свечи не покидают этот класс. */
export class ReplaySession implements Session {
  readonly stepMs = 500;
  private readonly venue: HistoricalVenue;
  private readonly data: MarketData;
  private readonly market: MarketView;
  private readonly desk: BotDesk;
  private readonly units: number;
  private readonly startPrice: number;
  private readonly startEquity: number;
  private cursor: number;
  private closed: Bar[] = [];
  private closedTimes: number[] = [];
  private fills: PlayerFill[] = [];
  private feesBySide = 0;
  private spreadCost = 0;
  private selected: number | null = null;
  private stress = 0;
  private rank = 0;
  private ended = false;
  private readonly feed: LabFeed;
  private readonly weather = new Weather(...REPLAY_WEATHER);
  private frames = 0;

  constructor(
    private readonly file: HistoryFile,
    private readonly seed: string,
    private readonly emit: Emit,
  ) {
    if (file.rows.length < REPLAY_WARMUP + 10) throw new Error('Слишком короткая история');
    this.units = 100 * file.lotsPerCoin;
    const rng = new Rng(`replay:${seed}`);
    this.venue = new HistoricalVenue(this.candle(0), REPLAY_FEES);
    this.data = new MarketData(this.candle(0).open);
    const wire = PublicMarket.create(this.venue, this.data);
    this.market = wire.view;
    this.desk = new BotDesk(this.venue, wire.view, rng.fork('desk'));
    this.cursor = 0;
    // Прогрев: первые свечи — это прошлое, известное всем до старта.
    while (this.cursor < REPLAY_WARMUP) this.reveal();
    this.closed = [];
    this.closedTimes = [];
    this.startPrice = this.venue.lastPrice;

    const wealth = rng.fork('wealth');
    const count = new Map<string, number>();
    buildPopulation(LIVE_MIX, seed).forEach((spec, id) => {
      const def = strategy(spec.strategyId);
      const n = (count.get(def.id) ?? 0) + 1;
      count.set(def.id, n);
      const equity = (DEFAULTS.baseEquity / 100) * this.units * def.capital * Math.exp(wealth.gauss() * 0.45 - 0.1);
      const shares = Math.round((equity * def.startExposure) / this.startPrice);
      this.venue.open(id, Math.max(0, Math.round(equity - shares * this.startPrice)), shares);
      this.desk.add(id, `${def.name} ${n}`, spec, this.startPrice);
    });
    this.feed = new LabFeed(this.desk.slots, this.units, null, PLAYER_ID);
    this.startEquity = REPLAY_CASH_DOLLARS * this.units;
    this.venue.open(PLAYER_ID, this.startEquity, 0);
    this.venue.onFill((f) => this.onFill(f));
  }

  private candle(i: number): Candle {
    const r = this.file.rows[i];
    if (!r) throw new Error(`Нет свечи ${i}`);
    return { unix: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5], buyVolume: r[6] };
  }

  private onFill(f: VenueFill): void {
    if (f.owner !== PLAYER_ID) {
      this.desk.recordFill(f.owner, { time: this.venue.now, side: f.side, price: f.price, qty: f.qty, maker: f.maker });
      return;
    }
    this.feesBySide += f.fee;
    if (!f.maker) this.spreadCost += Math.abs(f.price - this.venue.lastPrice) * f.qty;
    this.fills.push({
      id: this.fills.length + 1,
      time: this.venue.now,
      side: f.side,
      price: f.price,
      qty: f.qty,
      fee: f.fee,
      counterparty: 'Исторический рынок',
      bar: this.data.bars.at(-1)?.i ?? 0,
    });
  }

  private reveal(): void {
    const c = this.candle(this.cursor);
    this.venue.now += 1000;
    this.venue.advance(c);
    const bar: Bar = {
      i: this.cursor,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      buyVolume: c.buyVolume,
    };
    this.data.append(bar);
    this.closed.push({ ...bar });
    this.closedTimes.push(c.unix);
    this.cursor++;
  }

  get finished(): boolean {
    return this.ended;
  }

  init(): InitMsg {
    const { rows: _hidden, ...meta } = this.file;
    return {
      type: 'init',
      mode: 'replay',
      real: true,
      seed: this.seed,
      scale: { price: 100, qty: this.file.lotsPerCoin },
      roster: rosterOf(this.desk.slots),
      bars: this.data.bars.map((b) => ({ ...b })),
      times: this.file.rows.slice(0, this.cursor).map((r) => r[0]),
      t0: this.venue.now,
      takerPpm: REPLAY_FEES.takerPpm,
      makerPpm: REPLAY_FEES.makerPpm,
      history: meta,
    };
  }

  step(): void {
    if (this.ended) return;
    if (this.cursor >= this.file.rows.length) {
      this.finish();
      return;
    }
    this.reveal();
    this.desk.run();
    this.weather.update(this.market);
    this.feed.second(this.venue.now, this.venue.lastPrice, this.venue.lastPrice);
    // Обвал — это падение, большое по меркам самой истории: дневные и 15-минутные свечи несравнимы.
    const drop = 1 - this.venue.lastPrice / this.market.high(16);
    const target = clamp01((drop / (this.market.vol(300) * 4) - 1.8) / 2.5);
    this.stress += (target - this.stress) * (target > this.stress ? 0.4 : 0.1);
  }

  private get playerEquity(): number {
    const a = this.venue.account(PLAYER_ID);
    return a.cash + a.shares * this.venue.lastPrice;
  }

  private finish(): void {
    if (this.ended) return;
    this.ended = true;
    this.venue.cancelAll(PLAYER_ID);
    const ret = this.playerEquity / this.startEquity - 1;
    const b = leaderboard(this.desk.slots, this.venue.lastPrice, { equity: this.playerEquity, ret });
    this.emit({
      type: 'replay-end',
      result: {
        full: this.cursor >= this.file.rows.length,
        startEquity: this.startEquity,
        equity: this.playerEquity,
        ret,
        holdRet: this.venue.lastPrice / this.startPrice - 1,
        rank: b.rank,
        total: this.desk.slots.length + 1,
        fees: this.feesBySide,
        fillCount: this.fills.length,
        leaders: b.leaders,
        strategies: b.strategies,
      },
    });
  }

  handle(m: ToWorker): void {
    const bad = (text: string): void => this.emit({ type: 'notice', text, tone: 'bad' });
    if (m.type === 'select') this.selected = m.id;
    if (m.type === 'lab') this.feed.open(m.on);
    if (m.type === 'finish') this.finish();
    if (this.ended) return;
    if (m.type === 'orders-cancel') this.venue.cancelAll(PLAYER_ID);
    if (m.type === 'order') {
      const r = m.price === undefined ? this.venue.market(PLAYER_ID, m.side, m.qty) : this.venue.limit(PLAYER_ID, m.side, m.price, m.qty);
      if (!r.ok) {
        bad(
          r.reason === 'no-cash'
            ? 'Не хватает свободных денег.'
            : r.reason === 'no-shares'
              ? 'Нет столько свободных монет: шортить нельзя.'
              : 'Проверь цену и количество.',
        );
      }
    }
  }

  frame(speed: Speed, rich: boolean): FrameMsg {
    const v = this.venue;
    const a = v.account(PLAYER_ID);
    const equity = this.playerEquity;
    const pnl = equity - this.startEquity;
    const board = rich ? leaderboard(this.desk.slots, v.lastPrice, { equity, ret: pnl / this.startEquity }) : null;
    if (board) this.rank = board.rank;
    const sel = this.selected === null ? undefined : this.desk.slot(this.selected);
    const current: Bar = { ...this.data.current };
    const inShares = a.shares * v.lastPrice;
    const msg: FrameMsg = {
      type: 'frame',
      now: v.now,
      speed,
      last: v.lastPrice,
      bid: v.bestBid,
      ask: v.bestAsk,
      bids: v.depth('buy'),
      asks: v.depth('sell'),
      trades: [],
      tradeTotal: 0,
      closed: this.closed,
      closedTimes: this.closedTimes,
      current,
      bots: botArray(this.desk.slots, v.lastPrice, this.units),
      alarmed: [],
      stress: this.stress,
      weather: { kind: this.weather.kind, level: this.weather.level },
      events: [],
      started: [],
      climate: { fear: 0, greed: 0, liquidity: 1, volatility: 0 },
      halted: false,
      bankrupt: bankrupts(this.desk.slots, v.lastPrice),
      dormant: [],
      ...(this.feed.on && this.frames++ % LAB_EVERY === 0 ? { lab: this.feed.data(v.now, v.lastPrice) } : {}),
      news: [],
      takerPpm: v.getFees().takerPpm,
      feesCollected: v.feesCollected,
      progress: this.cursor / this.file.rows.length,
      ...(board ? { leaders: board.leaders, strategies: board.strategies } : {}),
      ...(sel
        ? {
            detail: detailOf(
              sel,
              v.lastPrice,
              v.ordersOf(sel.id).map((o) => ({ side: o.side, price: o.price, qty: o.remaining })),
              v.now,
            ),
          }
        : {}),
      player: {
        cash: a.cash,
        shares: a.shares,
        freeCash: a.cash - a.reservedCash,
        freeShares: a.shares - a.reservedShares,
        equity,
        startEquity: this.startEquity,
        startShares: 0,
        pnl,
        result: pnl,
        spread: -this.spreadCost,
        inventory: pnl + this.spreadCost + this.feesBySide,
        hold: 0,
        fees: this.feesBySide,
        exposure: equity > 0 ? inShares / equity : 0,
        lossAt1pct: inShares * 0.01,
        orders: v
          .ordersOf(PLAYER_ID)
          .map((o) => ({ id: o.id, side: o.side, price: o.price, remaining: o.remaining, qty: o.qty, time: o.time })),
        follow: false,
        followMs: 0,
        fillCount: this.fills.length,
        fills: this.fills.slice(-30).reverse(),
        rank: this.rank,
      },
    };
    this.closed = [];
    this.closedTimes = [];
    return msg;
  }
}
