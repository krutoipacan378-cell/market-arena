import { describe, it } from 'vitest';
import { QUANT_FUNDS } from '../../src/bots/quant-watch';
import { defaultParams, strategy } from '../../src/bots/registry';
import { LIVE_MIX } from '../../src/sim/mixes';
import { buildPopulation } from '../../src/sim/population';
import { DEFAULTS, Simulation } from '../../src/sim/simulation';

/** Замер квант-фондов. Только вручную: TUNE=1. */
describe.skipIf(!process.env.TUNE)('квант-фонды', () => {
  it('результат против «просто держать» и влияние на рынок', () => {
    for (const wealth of [0, 20, 40]) {
      for (const seed of ['1', '2', '3']) {
        const funds = wealth ? QUANT_FUNDS.map((id) => ({ strategyId: id, params: defaultParams(strategy(id)), wealth })) : [];
        const sim = new Simulation({ ...DEFAULTS, seed, population: [...buildPopulation(LIVE_MIX, seed), ...funds] });
        const slots = sim.desk.slots.slice(300);
        const start = slots.map((s) => ({ cash: s.account.cash, shares: s.account.shares }));
        const mids: number[] = [];
        for (let i = 0; i < 12_000; i++) {
          sim.step();
          if (i % 100 === 0) mids.push(sim.market.mid);
        }
        sim.audit();
        const p = sim.exchange.lastPrice;
        const r = mids.slice(1).map((v, i) => v / (mids[i] as number) - 1);
        const sd = Math.sqrt(r.reduce((s, v) => s + v * v, 0) / r.length);
        const depth = sim.market.depth('buy', 5).reduce((s, l) => s + l.qty, 0);
        console.log(wealth, seed, 'цена', p, 'разброс за 10 с, б.п.', (sd * 1e4).toFixed(1), 'глубина', depth, slots.map((s, i) => `${s.def.id} ${(((s.account.cash - (start[i]?.cash ?? 0)) + (s.account.shares - (start[i]?.shares ?? 0)) * p) / 100).toFixed(0)}$ сделок ${s.account.tradeCount} акций ${s.account.shares}/${start[i]?.shares} ошибок ${s.errors}`).join('; '));
      }
    }
  }, 600_000);
});
