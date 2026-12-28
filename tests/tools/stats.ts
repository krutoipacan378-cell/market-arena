import type { Trade } from '../../src/core/exchange';
import type { Simulation } from '../../src/sim/simulation';

export interface MarketStats {
  trades: number;
  tradesPerMin: number;
  minPrice: number;
  maxPrice: number;
  last: number;
  spreadBps: number;
  spreadMissing: number;
  longestSilenceSec: number;
  volBpsPerMin: number;
  uniqueCloses: number;
  errors: number;
}

export function runStats(sim: Simulation, minutes: number, onSecond?: (sec: number) => void): MarketStats {
  let trades = 0;
  let lastTrade = 0;
  let silence = 0;
  let min = Infinity;
  let max = 0;
  sim.exchange.onTrade((t: Trade) => {
    trades++;
    silence = Math.max(silence, t.time - lastTrade);
    lastTrade = t.time;
    min = Math.min(min, t.price);
    max = Math.max(max, t.price);
  });
  let spreadSum = 0;
  let spreadN = 0;
  let missing = 0;
  const minuteCloses: number[] = [];
  const closes = new Set<number>();
  for (let i = 1; i <= minutes * 600; i++) {
    sim.step();
    if (i % 10 === 0) {
      const s = sim.market.spread;
      if (s === null) missing++;
      else {
        spreadSum += s;
        spreadN++;
      }
      closes.add(sim.exchange.lastPrice);
      if (i % 600 === 0) minuteCloses.push(sim.exchange.lastPrice);
      if (i % 100 === 0) sim.audit();
      onSecond?.(i / 10);
    }
  }
  silence = Math.max(silence, sim.now - lastTrade);
  let v = 0;
  for (let i = 1; i < minuteCloses.length; i++)
    v += Math.log((minuteCloses[i] as number) / (minuteCloses[i - 1] as number)) ** 2;
  return {
    trades,
    tradesPerMin: Math.round(trades / minutes),
    minPrice: min,
    maxPrice: max,
    last: sim.exchange.lastPrice,
    spreadBps: +((spreadSum / Math.max(1, spreadN)) * 1e4).toFixed(1),
    spreadMissing: missing,
    longestSilenceSec: silence / 1000,
    volBpsPerMin: +(Math.sqrt(v / Math.max(1, minuteCloses.length - 1)) * 1e4).toFixed(1),
    uniqueCloses: closes.size,
    errors: sim.desk.slots.reduce((s, b) => s + b.errors, 0),
  };
}
