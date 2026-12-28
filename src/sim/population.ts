import { defaultParams, EXTRA_STRATEGIES, mutate, STRATEGIES } from '../bots/registry';
import { Rng } from '../core/rng';
import { strategy } from '../bots/registry';
import type { BotSpec } from './bot-desk';

export const BOT_COUNT = 300;

/** Сколько ботов каждой стратегии на обычном рынке. Масштабируется до BOT_COUNT. */
export type Mix = Readonly<Record<string, number>>;

export function buildPopulation(mix: Mix, seed: number | string, total = BOT_COUNT): BotSpec[] {
  const rng = new Rng(`population:${seed}`);
  const ids = [...STRATEGIES, ...EXTRA_STRATEGIES].map((s) => s.id).filter((id) => (mix[id] ?? 0) > 0);
  const sum = ids.reduce((s, id) => s + (mix[id] ?? 0), 0);
  const parts = ids.map((id) => {
    const exact = ((mix[id] ?? 0) / sum) * total;
    return { id, n: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = total - parts.reduce((s, p) => s + p.n, 0);
  for (const p of [...parts].sort((a, b) => b.rest - a.rest || (a.id < b.id ? -1 : 1))) {
    if (left-- <= 0) break;
    p.n++;
  }
  return parts.flatMap(({ id, n }) => {
    const def = strategy(id);
    return Array.from({ length: n }, () => ({
      strategyId: id,
      params: mutate(def, defaultParams(def), rng, 0.12),
    }));
  });
}
