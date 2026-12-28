import { defaultParams, mutate, strategy, STRATEGIES } from '../bots/registry';
import { Rng } from '../core/rng';
import type { BotSpec } from './bot-desk';
import { BOT_COUNT, buildPopulation, type Mix } from './population';
import { DEFAULTS, Simulation, TICK_MS } from './simulation';

export const GENERATION_MS = 180_000;
const CULL = 0.25;
const NEWCOMERS = 0.03;
const MUTATION = 0.08;

export interface GenerationRecord {
  readonly generation: number;
  /** Число участников турнира каждой стратегии в начале поколения. */
  readonly counts: Readonly<Record<string, number>>;
  /** Средняя доходность стратегии за поколение. */
  readonly avgRet: Readonly<Record<string, number>>;
  readonly champion: { readonly name: string; readonly strategyId: string; readonly ret: number };
  readonly eliminated: number;
}

export interface EvolutionState {
  /** Текущее поколение, с 1. */
  readonly generation: number;
  readonly counts: Readonly<Record<string, number>>;
  readonly history: readonly GenerationRecord[];
  readonly generationMs: number;
  readonly contenders: number;
  readonly residents: number;
  /** Стратегии, полностью вылетевшие к этому поколению. */
  readonly extinct: readonly string[];
}

/**
 * Постоянные участники рынка: в турнире не участвуют и не вылетают.
 * Без них отбор за несколько поколений убивает маркет-мейкеров, и торговать становится не с кем.
 */
export const RESIDENTS: Mix = { maker: 16, value: 22, noise: 22 };
const RESIDENT_COUNT = 60;
export const CONTENDER_COUNT = BOT_COUNT - RESIDENT_COUNT;

const tally = (specs: readonly BotSpec[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const s of STRATEGIES) out[s.id] = 0;
  for (const s of specs) out[s.strategyId] = (out[s.strategyId] ?? 0) + 1;
  return out;
};

/** Турнир: слабые вылетают, сильные копируются с мутацией параметров. */
export class Evolution {
  sim: Simulation;
  private specs: readonly BotSpec[];
  private generation = 1;
  private readonly history: GenerationRecord[] = [];
  private readonly rng: Rng;
  private readonly residents: readonly BotSpec[];

  constructor(
    private readonly seed: string,
    mix: Mix,
  ) {
    this.rng = new Rng(`evolution:${seed}`);
    this.residents = buildPopulation(RESIDENTS, `${seed}:residents`, RESIDENT_COUNT);
    this.specs = buildPopulation(mix, seed, CONTENDER_COUNT);
    this.sim = this.fresh();
  }

  private fresh(): Simulation {
    return new Simulation({
      ...DEFAULTS,
      newsEveryMs: 60_000,
      seed: `${this.seed}:gen${this.generation}`,
      population: [...this.specs.map((s) => ({ ...s, contender: true })), ...this.residents],
    });
  }

  /** true — началось новое поколение, sim заменён. */
  step(): boolean {
    this.sim.step();
    if (this.sim.now < GENERATION_MS) return false;
    this.breed();
    this.generation++;
    this.sim = this.fresh();
    return true;
  }

  private breed(): void {
    // Оценка по сглаженной цене, чтобы последняя сделка не решала турнир.
    const mark = this.sim.market.ema(20);
    const rows = this.sim.desk.slots
      .slice(0, this.specs.length)
      .map((s, i) => ({
        spec: this.specs[i] as BotSpec,
        name: s.name,
        ret: (s.account.cash + s.account.shares * mark) / s.startEquity - 1,
        i,
      }))
      .sort((a, b) => b.ret - a.ret || a.i - b.i);
    const n = rows.length;
    const cut = Math.round(n * CULL);
    const top = rows.slice(0, cut);
    const survivors = rows.slice(0, n - cut).map((r) => r.spec);
    const newcomers = Math.round(n * NEWCOMERS);
    const children: BotSpec[] = [];
    for (let k = 0; k < cut; k++) {
      if (k < newcomers) {
        const def = this.rng.pick(STRATEGIES);
        children.push({ strategyId: def.id, params: mutate(def, defaultParams(def), this.rng, 0.2) });
        continue;
      }
      // Чем выше место, тем больше шансов оставить потомка.
      const parent = (top[Math.floor(this.rng.next() ** 1.5 * top.length)] as (typeof top)[number]).spec;
      children.push({
        strategyId: parent.strategyId,
        params: mutate(strategy(parent.strategyId), parent.params, this.rng, MUTATION),
      });
    }
    const counts = tally(this.specs);
    const sums: Record<string, number> = {};
    for (const r of rows) sums[r.spec.strategyId] = (sums[r.spec.strategyId] ?? 0) + r.ret;
    const champ = rows[0] as (typeof rows)[number];
    this.history.push({
      generation: this.generation,
      counts,
      avgRet: Object.fromEntries(Object.entries(sums).map(([id, s]) => [id, s / (counts[id] ?? 1)])),
      champion: { name: champ.name, strategyId: champ.spec.strategyId, ret: champ.ret },
      eliminated: cut,
    });
    this.specs = [...survivors, ...children];
  }

  state(): EvolutionState {
    const counts = tally(this.specs);
    return {
      generation: this.generation,
      counts,
      history: this.history.slice(),
      generationMs: GENERATION_MS,
      contenders: CONTENDER_COUNT,
      residents: RESIDENT_COUNT,
      extinct: Object.keys(counts).filter((id) => counts[id] === 0),
    };
  }
}

export const TICKS_PER_GENERATION = GENERATION_MS / TICK_MS;
