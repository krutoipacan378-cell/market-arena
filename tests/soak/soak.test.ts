import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { LIVE_MIX } from '../../src/sim/mixes';
import { buildPopulation } from '../../src/sim/population';
import { DEFAULTS, Simulation } from '../../src/sim/simulation';
import { type MarketStats, runStats } from '../tools/stats';

/** 10 рынков по 10 минут рыночного времени. На чётных seed — обвал, паника и киты по ходу дела. */
const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];
const rows: (MarketStats & { seed: number; events: boolean })[] = [];

it.each(SEEDS)('seed %i', (seed) => {
  const events = seed % 2 === 0;
  const sim = new Simulation({ ...DEFAULTS, seed, population: buildPopulation(LIVE_MIX, seed) });
  const s = runStats(sim, 10, (sec) => {
    if (!events) return;
    if (sec === 120) sim.trigger({ type: 'crash' });
    if (sec === 240) sim.trigger({ type: 'whale', side: 'buy' });
    if (sec === 330) sim.trigger({ type: 'panic' });
    if (sec === 450) sim.trigger({ type: 'news', good: false });
  });
  sim.audit();
  rows.push({ seed, events, ...s });
  writeFileSync('tests/soak/results.json', `${JSON.stringify(rows, null, 1)}\n`);
  expect(s.errors).toBe(0);
  expect(s.longestSilenceSec).toBeLessThan(15);
  expect(s.uniqueCloses).toBeGreaterThan(30);
  expect(s.minPrice).toBeGreaterThan(4000);
  expect(s.maxPrice).toBeLessThan(25_000);
});
