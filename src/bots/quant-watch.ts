import { MODELS, type ModelId, Signals } from '../sim/desk/signals';
import type { MarketView } from './types';

/** Модели, которым хватает публичного рынка. Слова китов слышны только на деске. */
export const OPEN_MODELS = MODELS.filter((m) => m.id !== 'words');
export type OpenModel = Exclude<ModelId, 'words'>;

export const QUANT_FUNDS = ['quant-book', 'quant-flow', 'quant-revert', 'quant-trend', 'quant-mix'] as const;
export type FundId = (typeof QUANT_FUNDS)[number];
export const isFund = (id: string): id is FundId => (QUANT_FUNDS as readonly string[]).includes(id);
/** Своя модель фонда; null — фонд слушает все модели сразу. */
export const modelOf = (id: FundId): OpenModel | null => (id === 'quant-mix' ? null : (id.slice(6) as OpenModel));

export interface Lever {
  /** Какой частью капитала фонд ставит на прогноз, 0…1. */
  readonly power: number;
  /** Модель «сломана»: фонд торгует против собственного прогноза. */
  readonly flip: boolean;
}

/**
 * Модели одного рынка. Считаются из публичных данных раз в секунду и общие для всех фондов:
 * чужих счетов, имён и будущего здесь нет.
 */
export class QuantWatch {
  readonly signals = new Signals();
  readonly levers = Object.fromEntries(QUANT_FUNDS.map((id) => [id, { power: 1, flip: false }])) as Record<FundId, Lever>;
  /** По какой модели фонд торгует сейчас: проигравший может перекупить чужую. */
  readonly models = Object.fromEntries(QUANT_FUNDS.map((id) => [id, modelOf(id)])) as Record<FundId, OpenModel | null>;
  /** Наводки, которым фонд сейчас следует: добавка к прогнозу, −1…1. */
  readonly tilts = Object.fromEntries(QUANT_FUNDS.map((id) => [id, 0])) as Record<FundId, number>;
  private trust: Record<string, number> = {};

  second(m: MarketView): void {
    const bar = m.bars(1)[0];
    const sum = (side: 'buy' | 'sell'): number => m.depth(side, 5).reduce((s, l) => s + l.qty, 0);
    const volume = bar?.volume ?? 0;
    const flow = m.flow(1);
    this.signals.second({ mid: m.mid, bidQty: sum('buy'), askQty: sum('sell'), buyVolume: (volume * (1 + flow)) / 2, sellVolume: (volume * (1 - flow)) / 2, words: 0 });
    // Точность меняется медленно, раз в пять секунд её достаточно.
    if (this.signals.size % 5 === 1) this.trust = Object.fromEntries(OPEN_MODELS.map(({ id }) => [id, Math.max(0, this.signals.score(id).t)]));
  }

  /** Доверие ансамбля к модели, 0…1: доля её t-статистики среди тех, что угадывают. */
  share(id: ModelId): number {
    const all = Object.values(this.trust).reduce((s, v) => s + v, 0);
    return all > 0 ? (this.trust[id] ?? 0) / all : 0;
  }

  /** Во что верит фонд, −1…1. */
  belief(fund: FundId): number {
    const one = this.models[fund];
    return one ? this.signals.conviction(one) : OPEN_MODELS.reduce((s, m) => s + this.share(m.id) * this.signals.conviction(m.id), 0);
  }

  /** Прогноз доходности на HORIZON секунд, доля. */
  forecast(fund: FundId): number {
    const one = this.models[fund];
    return one ? this.signals.forecast(one) : OPEN_MODELS.reduce((s, m) => s + this.share(m.id) * this.signals.forecast(m.id), 0);
  }

  /** Какую долю капитала фонд хочет держать в акциях. Половина — ставки нет: шортов на рынке нет. */
  target(fund: FundId): number {
    const l = this.levers[fund];
    const own = this.belief(fund) * l.power * (l.flip ? -1 : 1);
    const hint = l.power > 0 ? this.tilts[fund] : 0;
    return 0.5 + 0.5 * Math.min(1, Math.max(-1, own + hint));
  }
}

const watches = new WeakMap<MarketView, QuantWatch>();

/** Включить модели на этом рынке. */
export function openWatch(m: MarketView): QuantWatch {
  const w = new QuantWatch();
  watches.set(m, w);
  return w;
}

export const watchOf = (m: MarketView): QuantWatch | undefined => watches.get(m);
