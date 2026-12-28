import { defaultParams, mutate, registerForLab, strategy } from '../../src/bots/registry';
import type { StrategyDef } from '../../src/bots/types';
import { Rng } from '../../src/core/rng';
import type { BotSpec } from '../../src/sim/bot-desk';
import { DEFAULTS, Simulation, type GodEvent } from '../../src/sim/simulation';
import { runStats, type MarketStats } from './stats';

const BASE = { maker: 24, momentum: 45, reversion: 75, panic: 35, noise: 91 };

export interface LabResult {
  stats: MarketStats;
  /** Сделок на одного бота испытуемой стратегии за минуту. */
  tradesPerBotMin: number;
  /** Доля испытуемых, сделавших хотя бы одну сделку. */
  active: number;
  /** Средний результат испытуемых, %. */
  avgReturnPct: number;
  avgExposure: number;
  /** Цена каждые 30 секунд. */
  path: number[];
}

/** Рынок из базовых ботов + count ботов испытуемой стратегии. Баланс сверяется каждые 10 секунд. */
export function lab(
  def: StrategyDef,
  opts: { seed?: number; minutes?: number; count?: number; events?: { atSec: number; event: GodEvent }[] } = {},
): LabResult {
  const { seed = 1, minutes = 10, count = 30, events = [] } = opts;
  registerForLab(def);
  const rng = new Rng(`lab${seed}`);
  const population: BotSpec[] = [];
  const push = (id: string, n: number): void => {
    const d = strategy(id);
    for (let i = 0; i < n; i++) population.push({ strategyId: id, params: mutate(d, defaultParams(d), rng, 0.12) });
  };
  for (const [id, n] of Object.entries(BASE)) push(id, n);
  push(def.id, count);
  const sim = new Simulation({ ...DEFAULTS, seed, population });
  const path: number[] = [];
  const stats = runStats(sim, minutes, (sec) => {
    if (sec % 30 === 0) path.push(sim.exchange.lastPrice);
    for (const e of events) if (e.atSec === sec) sim.trigger(e.event);
  });
  const mine = sim.desk.slots.filter((s) => s.def.id === def.id);
  const p = sim.exchange.lastPrice;
  const eq = (s: (typeof mine)[number]): number => s.account.cash + s.account.shares * p;
  return {
    stats,
    tradesPerBotMin: +(mine.reduce((x, s) => x + s.account.tradeCount, 0) / mine.length / minutes).toFixed(2),
    active: mine.filter((s) => s.account.tradeCount > 0).length / mine.length,
    avgReturnPct: +((mine.reduce((x, s) => x + eq(s) / s.startEquity - 1, 0) / mine.length) * 100).toFixed(3),
    avgExposure: +(mine.reduce((x, s) => x + (s.account.shares * p) / eq(s), 0) / mine.length).toFixed(2),
    path,
  };
}
