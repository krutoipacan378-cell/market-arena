import { describe, expect, it } from 'vitest';
import { STRATEGIES } from '../src/bots/registry';
import { buildPopulation } from '../src/sim/population';
import { LIVE_MIX } from '../src/sim/mixes';
import { DEFAULTS, Simulation, type GodEvent } from '../src/sim/simulation';
import { runStats } from './tools/stats';

const MIX = { maker: 24, momentum: 45, reversion: 75, panic: 35, noise: 121 };
const FULL = (seed: number) =>
  new Simulation({ ...DEFAULTS, seed, population: buildPopulation(LIVE_MIX, seed) });
const make = (seed: number, newsEveryMs: number = DEFAULTS.newsEveryMs) =>
  new Simulation({ ...DEFAULTS, newsEveryMs, seed, population: buildPopulation(MIX, seed) });

const fingerprint = (sim: Simulation, ticks: number, at?: { tick: number; event: GodEvent }): string => {
  let h = 0;
  let n = 0;
  sim.exchange.onTrade((t) => {
    n++;
    h = (Math.imul(h, 31) + t.price * 7 + t.qty * 13 + t.buyer * 17 + t.seller) | 0;
  });
  for (let i = 0; i < ticks; i++) {
    if (at?.tick === i) sim.trigger(at.event);
    sim.step();
  }
  return `${n}:${h}:${sim.exchange.lastPrice}`;
};

describe('рынок из пяти стратегий', () => {
  it('одинаковый seed — одинаковый рынок, разный — разный', () => {
    const e = { tick: 700, event: { type: 'crash' } } as const;
    const a = fingerprint(make(5), 1800, e);
    expect(fingerprint(make(5), 1800, e)).toBe(a);
    expect(fingerprint(make(6), 1800, e)).not.toBe(a);
  });

  it('живой: сделки идут, спред есть, цена не застывает и не улетает', () => {
    const s = runStats(make(3), 10);
    expect(s.errors).toBe(0);
    expect(s.tradesPerMin).toBeGreaterThan(100);
    expect(s.longestSilenceSec).toBeLessThan(10);
    expect(s.spreadMissing).toBeLessThan(6);
    expect(s.spreadBps).toBeGreaterThan(1);
    expect(s.uniqueCloses).toBeGreaterThan(20);
    expect(s.minPrice).toBeGreaterThan(3000);
    expect(s.maxPrice).toBeLessThan(30_000);
  });
});

describe('полный рынок: 20 стратегий, 300 ботов', () => {
  it('живой и целый', () => {
    const sim = FULL(11);
    expect(sim.desk.slots).toHaveLength(300);
    expect(new Set(sim.desk.slots.map((s) => s.def.id)).size).toBe(20);
    const s = runStats(sim, 10);
    expect(s.errors).toBe(0);
    expect(s.tradesPerMin).toBeGreaterThan(200);
    expect(s.longestSilenceSec).toBeLessThan(10);
    expect(s.spreadMissing).toBeLessThan(6);
    expect(s.volBpsPerMin).toBeGreaterThan(3);
    expect(s.minPrice).toBeGreaterThan(5000);
    expect(s.maxPrice).toBeLessThan(20_000);
  });

  it('обвал роняет цену через сделки ботов, а потом рынок оживает', () => {
    const sim = FULL(3);
    const run = (sec: number): number => {
      let low = Infinity;
      for (let i = 0; i < sec * 10; i++) {
        sim.step();
        low = Math.min(low, sim.exchange.lastPrice);
      }
      return low;
    };
    run(120);
    const before = sim.exchange.lastPrice;
    sim.trigger({ type: 'crash' });
    // Сама кнопка цену не меняет: до следующего шага сделок не было.
    expect(sim.exchange.lastPrice).toBe(before);
    const low = run(40);
    expect(low).toBeLessThan(before * 0.93);
    run(240);
    expect(sim.exchange.lastPrice).toBeGreaterThan(low * 1.02);
    sim.audit();
  });

  it.each([
    [{ type: 'news', good: true }, 1],
    [{ type: 'news', good: false }, -1],
    [{ type: 'whale', side: 'buy' }, 1],
    [{ type: 'whale', side: 'sell' }, -1],
    [{ type: 'panic' }, -1],
  ] as const)('событие %o двигает рынок в свою сторону', (event, dir) => {
    // Сравниваем тот же рынок с событием и без него, в среднем по нескольким seed.
    let sum = 0;
    for (const seed of [21, 22, 23, 24, 25, 26]) {
      const [a, b] = [FULL(seed), FULL(seed)];
      const avg = [a, b].map((sim, k) => {
        for (let i = 0; i < 900; i++) sim.step();
        if (k === 0) sim.trigger(event);
        let s = 0;
        for (let i = 0; i < 200; i++) {
          sim.step();
          s += sim.exchange.lastPrice;
        }
        sim.audit();
        return s / 200;
      });
      sum += ((avg[0] as number) / (avg[1] as number) - 1) * dir;
    }
    expect(sum / 6).toBeGreaterThan(0.0005);
  });

  it('высокая комиссия охлаждает торговлю и копится на бирже', () => {
    const volume = (ppm: number): [number, number] => {
      const sim = FULL(8);
      sim.setFees({ takerPpm: ppm, makerPpm: ppm / 5 });
      let v = 0;
      sim.exchange.onTrade((t) => {
        v += t.qty;
      });
      for (let i = 0; i < 1800; i++) sim.step();
      sim.audit();
      return [v, sim.exchange.feesCollected];
    };
    const [low] = volume(500);
    const [high, fees] = volume(10_000);
    expect(high).toBeLessThan(low * 0.8);
    expect(fees).toBeGreaterThan(0);
  });
});

describe('изоляция ботов', () => {
  it('у бота нет пути к бирже, чужим счетам и именам в ленте', () => {
    const sim = make(1);
    for (let i = 0; i < 300; i++) sim.step();
    const m = sim.market;
    expect(Object.keys(m)).toEqual([]);
    expect(Object.isFrozen(m)).toBe(true);
    const t = m.trades(1)[0];
    expect(Object.keys(t ?? {}).sort()).toEqual(['price', 'qty', 'taker', 'time']);
    expect(() => Object.assign(m, { last: 1 })).toThrow();
    // Копии: порча полученных данных не меняет рынок.
    const bars = m.bars(5) as unknown as { close: number }[];
    const first = bars[0];
    if (first) first.close = 1;
    expect(m.bars(5)[0]?.close).not.toBe(1);
  });
});

describe('стратегии', () => {
  it('описаны полностью', () => {
    const colors = new Set(STRATEGIES.map((s) => s.color));
    expect(colors.size).toBe(STRATEGIES.length);
    expect(new Set(STRATEGIES.map((s) => s.id)).size).toBe(STRATEGIES.length);
    for (const s of STRATEGIES) {
      expect(s.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(s.description.length).toBeGreaterThan(20);
      expect(Object.keys(s.params).length).toBeGreaterThanOrEqual(2);
      for (const p of Object.values(s.params)) {
        expect(p.min).toBeLessThan(p.max);
        expect(p.def).toBeGreaterThanOrEqual(p.min);
        expect(p.def).toBeLessThanOrEqual(p.max);
      }
    }
  });
});

describe('долгая игра', () => {
  it('рынок не замирает, когда весь стакан ушёл за край коридора', () => {
    const sim = new Simulation({ ...DEFAULTS, seed: 1, newsEveryMs: 0, population: [] });
    for (const id of [1, 2]) sim.join(id, 1e9, 10_000);
    const x = sim.exchange;
    x.limit(1, 'sell', 10_000, 10);
    x.market(2, 'buy', 9);
    for (let i = 0; i < 20; i++) sim.step();
    x.limit(1, 'buy', 12_000, 5000);
    x.limit(1, 'sell', 12_010, 5000);
    // Сразу так далеко сделка пройти не может: на то и коридор.
    expect(x.market(2, 'sell', 1).filled).toBe(0);
    let silent = 0;
    while (silent < 60 && x.market(2, 'sell', 1).filled === 0) {
      for (let i = 0; i < 10; i++) sim.step();
      silent++;
    }
    expect(x.lastPrice).toBe(12_000);
    expect(silent).toBeLessThan(20);
    sim.audit();
  });
});
