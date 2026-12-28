import type { Bar } from '../core/market-data';
import { QuantDesk } from '../sim/desk/quant-desk';
import type { Bonds } from '../sim/desk/whales';
import { TICK_MS } from '../sim/simulation';
import { LIVE_WEATHER, Weather } from '../sim/weather';
import { type DeskState, type FrameMsg, type FromWorker, type InitMsg, type NewsItem, PLAYER_ID, type PlayerState, type Speed, type ToWorker, type TradeMsg } from './protocol';
import { bankrupts, botArray, rosterOf, type Session } from './sessions';

const MAX_TRADES = 80;
const DEPTH = 14;

/** Рабочий день кванта внутри воркера. */
export class DeskSession implements Session {
  readonly stepMs = TICK_MS;
  private readonly desk: QuantDesk;
  private readonly weather = new Weather(...LIVE_WEATHER);
  private trades: TradeMsg[] = [];
  private tradeTotal = 0;
  private closed: Bar[] = [];
  private news: NewsItem[] = [];
  private newsSeen: number;
  private chatSeen = 0;
  private ended = false;

  constructor(
    private readonly seed: string,
    private readonly emit: (m: FromWorker) => void,
    bonds: Bonds = {},
  ) {
    this.desk = new QuantDesk(PLAYER_ID, seed, bonds);
    const { sim } = this.desk;
    this.newsSeen = sim.news.at(-1)?.id ?? 0;
    sim.exchange.onTrade((t) => {
      this.tradeTotal++;
      this.trades.push({ id: t.id, time: t.time, price: t.price, qty: t.qty, buyer: t.buyer, seller: t.seller, taker: t.taker });
      if (this.trades.length > MAX_TRADES * 2) this.trades = this.trades.slice(-MAX_TRADES);
    });
    sim.onBar((b) => this.closed.push(b));
  }

  get finished(): boolean {
    return this.ended;
  }

  init(): InitMsg {
    const { sim, t0, end } = this.desk;
    const fees = sim.exchange.getFees();
    return {
      type: 'init',
      mode: 'desk',
      real: false,
      seed: this.seed,
      // 1 лот движка — тысяча акций: на экране акции и доллары в тысячу раз больше.
      scale: { price: 100, qty: 0.001 },
      roster: rosterOf(sim.desk.slots),
      bars: sim.data.bars.map((b) => ({ ...b })),
      t0,
      takerPpm: fees.takerPpm,
      makerPpm: fees.makerPpm,
      durationMs: end - t0,
    };
  }

  step(): void {
    if (this.ended) return;
    this.desk.step();
    const { sim } = this.desk;
    if (sim.now % 1000 === 0) this.weather.update(sim.market);
    for (const n of sim.news) {
      if (n.id <= this.newsSeen) continue;
      this.newsSeen = n.id;
      this.news.push(n);
    }
    if (this.desk.done) this.finish();
  }

  private finish(): void {
    if (this.ended) return;
    this.ended = true;
    this.emit({ type: 'desk-end', report: this.desk.report() });
  }

  handle(m: ToWorker): void {
    if (this.ended) return;
    if (m.type === 'finish') this.finish();
    if (m.type !== 'desk') return;
    if (m.cmd.k === 'backtest') {
      this.emit({ type: 'backtest', result: this.desk.test(m.cmd.spec) });
      return;
    }
    const r = this.desk.command(m.cmd);
    if (r) this.emit({ type: 'notice', text: r.text, tone: r.bad ? 'bad' : 'good' });
  }

  private player(state: DeskState): PlayerState {
    const d = this.desk;
    const a = d.account;
    const fees = state.ledgers.reduce((s, l) => s + l.fees, 0);
    const hold = a.cash + a.shares * d.mark - d.startEquity - d.pnl;
    const inShares = a.shares * d.mark;
    const equity = a.cash + inShares;
    return {
      cash: a.cash,
      shares: a.shares,
      freeCash: a.cash - a.reservedCash,
      freeShares: a.shares - a.reservedShares,
      equity,
      startEquity: d.startEquity,
      startShares: a.shares - d.position,
      pnl: d.pnl + hold,
      result: d.pnl,
      // Деск раскладывает прибыль по источникам (DeskState.ledgers), а не на спред и запас.
      spread: 0,
      inventory: d.pnl + fees,
      hold,
      fees,
      exposure: equity > 0 ? inShares / equity : 0,
      lossAt1pct: Math.abs(d.position) * d.mark * 0.01,
      orders: d.sim.exchange.ordersOf(PLAYER_ID).map((o) => ({ id: o.id, side: o.side, price: o.price, remaining: o.remaining, qty: o.qty, time: o.time })),
      follow: false,
      followMs: 0,
      fillCount: d.fills.at(-1)?.id ?? 0,
      fills: d.fills.slice(-40).reverse().map((f) => ({ id: f.id, time: f.time, side: f.side, price: f.price, qty: f.qty, fee: f.fee, counterparty: f.who, bar: f.bar })),
      rank: 0,
    };
  }

  frame(speed: Speed, _rich: boolean): FrameMsg {
    const d = this.desk;
    const { sim } = d;
    const x = sim.exchange;
    const slots = sim.desk.slots;
    const chat = d.messagesAfter(this.chatSeen);
    this.chatSeen = chat.at(-1)?.id ?? this.chatSeen;
    const state = d.state();
    const msg: FrameMsg = {
      type: 'frame',
      now: sim.now,
      speed,
      last: x.lastPrice,
      bid: x.bestBid,
      ask: x.bestAsk,
      bids: x.depth('buy', DEPTH),
      asks: x.depth('sell', DEPTH),
      trades: this.trades.slice(-MAX_TRADES),
      tradeTotal: this.tradeTotal,
      closed: this.closed.map((b) => ({ ...b })),
      current: { ...sim.data.current },
      bots: botArray(slots, x.lastPrice, 100),
      alarmed: [],
      stress: 0,
      weather: { kind: this.weather.kind, level: this.weather.level },
      events: [],
      started: [],
      climate: { fear: 0, greed: 0, liquidity: 1, volatility: 0 },
      halted: x.halted,
      bankrupt: bankrupts(slots, x.lastPrice),
      dormant: [],
      news: this.news,
      takerPpm: x.getFees().takerPpm,
      feesCollected: x.feesCollected,
      player: this.player(state),
      desk: state,
      chat,
      timeLeftMs: Math.max(0, d.end - sim.now),
    };
    this.trades = [];
    this.closed = [];
    this.news = [];
    return msg;
  }
}
