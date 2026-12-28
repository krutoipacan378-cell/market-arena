import type { Rng } from '../core/rng';
import { accumulator } from './strategies/accumulator';
import { bookreader } from './strategies/bookreader';
import { breakout } from './strategies/breakout';
import { contrarian } from './strategies/contrarian';
import { grid } from './strategies/grid';
import { herd } from './strategies/herd';
import { maker } from './strategies/maker';
import { martingale } from './strategies/martingale';
import { momentum } from './strategies/momentum';
import { BOSSES } from './strategies/bosses';
import { newbie } from './strategies/newbie';
import { news } from './strategies/news';
import { noise } from './strategies/noise';
import { panic } from './strategies/panic';
import { QUANTS } from './strategies/quant';
import { rebalancer } from './strategies/rebalancer';
import { reversion } from './strategies/reversion';
import { scalper } from './strategies/scalper';
import { sniper } from './strategies/sniper';
import { tape } from './strategies/tape';
import { trend } from './strategies/trend';
import { value } from './strategies/value';
import { whale } from './strategies/whale';
import type { Params, ParamSpec, StrategyDef } from './types';

export const STRATEGIES: readonly StrategyDef[] = [
  maker,
  grid,
  scalper,
  momentum,
  breakout,
  trend,
  herd,
  reversion,
  contrarian,
  value,
  accumulator,
  rebalancer,
  whale,
  news,
  sniper,
  bookreader,
  tape,
  panic,
  martingale,
  noise,
];

/** Стратегии вне обычного состава: появляются по событиям и в особых раундах. */
export const EXTRA_STRATEGIES: readonly StrategyDef[] = [newbie, ...BOSSES, ...QUANTS];

const byId = new Map([...STRATEGIES, ...EXTRA_STRATEGIES].map((s) => [s.id, s]));

/** Только для лабораторных тестов новых стратегий. */
export function registerForLab(def: StrategyDef): void {
  byId.set(def.id, def);
}

export function strategy(id: string): StrategyDef {
  const s = byId.get(id);
  if (!s) throw new Error(`Нет стратегии ${id}`);
  return s;
}

const fit = (v: number, s: ParamSpec): number => {
  const c = Math.min(s.max, Math.max(s.min, v));
  return s.int ? Math.round(c) : c;
};

export function defaultParams(def: StrategyDef): Params {
  return Object.fromEntries(Object.entries(def.params).map(([k, s]) => [k, s.def]));
}

/** Сдвигает каждый параметр случайно; strength — доля диапазона (одно σ). */
export function mutate(def: StrategyDef, base: Params, rng: Rng, strength: number): Params {
  return Object.fromEntries(
    Object.entries(def.params).map(([k, s]) => [
      k,
      fit((base[k] ?? s.def) + rng.gauss() * strength * (s.max - s.min), s),
    ]),
  );
}
