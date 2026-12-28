import { stock } from '../core/money';
import { type FundId, isFund, type Lever, OPEN_MODELS, QUANT_FUNDS, type QuantWatch } from '../bots/quant-watch';
import { defaultParams, strategy } from '../bots/registry';
import type { BotSlot, BotSpec } from './bot-desk';
import { type Backtest, backtest, type BacktestSpec, type ModelId, type Score } from './desk/signals';
import type { Simulation } from './simulation';

/** Капитал фонда в средних ботах: по миллиону долларов. */
const WEALTH = 20;
/** Бегство: за сколько фонды продают всё и сколько потом стоят в стороне. */
const RUN_MS = 40_000;

export const fundPopulation = (): BotSpec[] => QUANT_FUNDS.map((id) => ({ strategyId: id, params: defaultParams(strategy(id)), wealth: WEALTH }));

export interface FundState extends Lever {
  readonly id: FundId;
  /** Номер счёта: по нему открывается карточка бота. */
  readonly bot: number;
  readonly equity: number;
  /** Доля капитала в акциях сейчас и куда фонд идёт. */
  readonly exposure: number;
  readonly target: number;
  /** Сколько заработал сверх того, если бы просто держал стартовые деньги и акции. */
  readonly gain: number;
  readonly trades: number;
  readonly forecast: number;
  readonly belief: number;
  /** Чем занят: торгует, распродаёт всё или под чужим событием. */
  readonly state: 'trading' | 'running' | 'event' | 'closed';
}

export interface OpenModelState extends Score {
  readonly id: ModelId;
  readonly forecast: number;
  /** Доверие «Ансамбля», 0…1. */
  readonly share: number;
}

export interface QuantState {
  readonly funds: readonly FundState[];
  readonly models: readonly OpenModelState[];
}

/** Пульт «Бога» к квант-фондам: сила ставки, сломанная модель, общее бегство, проверка на истории. */
export class QuantFunds {
  private readonly slots: readonly BotSlot[];
  private readonly watch: QuantWatch;

  constructor(private readonly sim: Simulation) {
    if (!sim.quant) throw new Error('На этом рынке нет квант-фондов');
    this.watch = sim.quant;
    this.slots = sim.desk.slots.filter((s) => isFund(s.def.id));
  }

  pull(id: FundId, l: Partial<Lever>): void {
    const now = this.watch.levers[id];
    if (!now) return;
    const power = Number.isFinite(l.power) ? Math.min(1, Math.max(0, l.power as number)) : now.power;
    this.watch.levers[id] = { power, flip: l.flip === undefined ? now.flip : l.flip === true };
  }

  /** Все фонды разом закрывают позиции: так лопаются похожие стратегии, которые сидят в одном и том же. */
  run(): string {
    let total = 0;
    const { now } = this.sim;
    for (const s of this.slots) {
      if (s.out || s.directive || s.account.shares === 0) continue;
      total += s.account.shares;
      this.sim.exchange.cancelAll(s.id);
      this.sim.desk.setDirective(s.id, { kind: 'forced', side: 'sell', startAt: now, until: now + RUN_MS, everyMs: 1000, slice: Math.ceil(s.account.shares / 30), left: s.account.shares });
    }
    return total > 0 ? `Кванты бегут: фонды за 40 секунд распродают ${stock(total)}` : 'Фондам нечего продавать или они уже бегут';
  }

  test(spec: BacktestSpec): Backtest {
    const m = this.sim.market;
    const spread = (m.bestAsk ?? m.mid) - (m.bestBid ?? m.mid);
    return backtest(this.watch.signals, { ...spec, hold: Math.min(120, Math.max(2, Math.round(spec.hold))) }, spread + (2 * m.mid * m.fees.takerPpm) / 1e6);
  }

  state(): QuantState {
    const { watch } = this;
    const price = this.sim.exchange.lastPrice;
    return {
      funds: this.slots.map((s) => {
        const id = s.def.id as FundId;
        const { cash, shares, tradeCount } = s.account;
        const equity = cash + shares * price;
        const d = s.directive;
        return {
          id,
          bot: s.id,
          ...watch.levers[id],
          equity,
          exposure: equity > 0 ? (shares * price) / equity : 0,
          target: watch.target(id),
          gain: this.sim.league?.gain(id) ?? 0,
          trades: tradeCount,
          forecast: watch.forecast(id),
          belief: watch.belief(id),
          state: s.out ? 'closed' : !d ? 'trading' : d.kind === 'forced' ? 'running' : 'event',
        };
      }),
      models: OPEN_MODELS.map(({ id }) => ({ id, forecast: watch.signals.forecast(id), share: watch.share(id), ...watch.signals.score(id) })),
    };
  }
}
