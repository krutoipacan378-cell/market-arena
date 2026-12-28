import { QUANT_FUNDS } from '../src/bots/quant-watch';
import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/sim/events/scenarios';
import { LIVE_MIX } from '../src/sim/mixes';
import type { FrameMsg, FromWorker, RosterItem } from '../src/worker/protocol';
import type { Simulation } from '../src/sim/simulation';
import { listing, LiveSession } from '../src/worker/sessions';

function open(seed: string, extra: ConstructorParameters<typeof LiveSession>[4] = {}) {
  const out: FromWorker[] = [];
  const s = new LiveSession('god', seed, 'normal', (m) => out.push(m), extra);
  const init = s.init();
  const run = (sec: number, each?: (f: FrameMsg) => void): FrameMsg => {
    let f = s.frame(1, true);
    each?.(f);
    for (let i = 1; i <= sec * 10; i++) {
      s.step();
      if (i % 5 === 0) {
        f = s.frame(1, true);
        each?.(f);
      }
    }
    return f;
  };
  return { s, out, init, run };
}

describe('«Что если»', () => {
  it('до события копии совпадают до цента, после события расходятся', () => {
    const { s, init, run } = open('twin', { twin: true });
    expect(init.twin).toBe(true);
    const main: number[] = [];
    const twin: number[] = [];
    const take = (f: FrameMsg): void => {
      main.push(...f.closed.map((b) => b.close));
      twin.push(...(f.twin?.closed ?? []).map((b) => b.close));
    };
    run(60, take);
    expect(main.length).toBeGreaterThanOrEqual(59);
    expect(twin).toEqual(main);
    s.handle({ type: 'event', event: { type: 'crash', power: 1 } });
    main.length = twin.length = 0;
    run(30, take);
    expect(twin).not.toEqual(main);
    expect(Math.min(...main)).toBeLessThan(Math.min(...twin) * 0.985);
  });

  it('копия без событий совпадает с обычным рынком того же seed', () => {
    const a = open('same', { twin: true });
    const b = open('same');
    a.s.handle({ type: 'event', event: { type: 'recession', power: 1 } });
    a.s.handle({ type: 'climate', climate: { fear: 1 } });
    const x: number[] = [];
    const y: number[] = [];
    a.run(90, (f) => x.push(...(f.twin?.closed ?? []).map((c) => c.close)));
    b.run(90, (f) => y.push(...f.closed.map((c) => c.close)));
    expect(x).toEqual(y);
  });
});

describe('ползунки и сценарии', () => {
  it('доли стратегий: счета и число ботов прежние, «Как было» возвращает имена', () => {
    const { s, out, init, run } = open('mix');
    const money = (f: FrameMsg): number => {
      let sum = 0;
      for (let i = 0; i < f.bots.length; i += 3) sum += f.bots[i] as number;
      return sum;
    };
    const before = money(run(1));
    s.handle({ type: 'mix', mix: { ...LIVE_MIX, herd: 200 } });
    const after = s.frame(1, true);
    expect(money(after)).toBeCloseTo(before, 0);
    const last = (): readonly RosterItem[] => (out.filter((m) => m.type === 'roster').at(-1) as { roster: readonly RosterItem[] }).roster;
    const roster = last();
    expect(roster).toHaveLength(init.roster.length);
    expect(roster.filter((r) => r.strategyId === 'herd').length).toBeGreaterThan(100);
    expect(new Set(roster.map((r) => r.name)).size).toBe(roster.length);
    run(20);
    s.handle({ type: 'mix', mix: LIVE_MIX });
    expect(last()).toEqual(init.roster);
    run(20);
  });

  it('сценарий запускает события в своё время', () => {
    const sc = SCENARIOS[0];
    if (!sc) throw new Error('нет сценариев');
    const { init, run } = open('scenario', { scenario: sc });
    const got: { at: number; id: string }[] = [];
    run(Math.max(...sc.steps.map((x) => x.at)) + 2, (f) => got.push(...f.started.map((e) => ({ at: Math.round((e.startedAt - init.t0) / 1000), id: e.id }))));
    expect(got).toEqual([...sc.steps].sort((a, b) => a.at - b.at).map((x) => ({ at: x.at, id: x.event })));
  });
});

describe('данные лаборатории', () => {
  it('стакан, пары, потоки и стратегии сходятся со сделками', () => {
    const { s, run } = open('lab');
    expect(run(70).lab).toBeUndefined();
    s.handle({ type: 'lab', on: true });
    let first: FrameMsg['lab'];
    run(6, (f) => (first ??= f.lab));
    if (!first) throw new Error('нет данных');
    expect(first.book.length).toBeGreaterThan(60);
    const row = first.book.at(-1);
    expect(row?.bids).toHaveLength(64);
    expect((row?.bids ?? []).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    expect(first.flow).toHaveLength(first.ids.length ** 2);
    const flow = first.flow.reduce((a, b) => a + b, 0);
    expect(flow).toBeGreaterThan(1000);
    expect(first.pairs.reduce((a, p) => a + p.money, 0)).toBeLessThanOrEqual(flow + 1);
    expect(first.strategies.map((x) => x.strategyId).sort()).toEqual([...Object.keys(LIVE_MIX), ...QUANT_FUNDS].sort());
    expect(first.strategies.every((x) => x.risk > 0)).toBe(true);
  });
});

it('погода меняется: обвал приносит бурю, в среднем рынок спокоен', () => {
  const { s, run } = open('weather');
  const kinds: string[] = [];
  run(240, (f) => kinds.push(f.weather.kind));
  expect(kinds.filter((k) => k === 'calm').length / kinds.length).toBeGreaterThan(0.4);
  s.handle({ type: 'event', event: { type: 'crash', power: 1 } });
  const after: string[] = [];
  run(30, (f) => after.push(f.weather.kind));
  expect(after).toContain('storm');
});

describe('цена и волатильность «Бога»', () => {
  it('у каждого рынка своя цена размещения в разумных пределах', () => {
    const all = Array.from({ length: 200 }, (_, i) => listing(`s${i}`));
    expect(Math.min(...all)).toBeGreaterThanOrEqual(3000);
    expect(Math.max(...all)).toBeLessThanOrEqual(30_000);
    expect(new Set(all).size).toBeGreaterThan(150);
  });

  it('ползунок волатильности раскачивает рынок, а деньги и акции сохраняются', () => {
    const walk = (volatility: number): number => {
      let sum = 0;
      for (const seed of ['a', 'b', 'c']) {
        const s = new LiveSession('god', seed, 'normal', () => undefined);
        s.handle({ type: 'climate', climate: { volatility } });
        const { sim } = s as unknown as { sim: Simulation };
        for (let i = 0; i < 3000; i++) {
          s.step();
          if (i % 600 === 599) sum += sim.market.vol(60);
        }
        sim.audit();
      }
      return sum;
    };
    expect(walk(3)).toBeGreaterThan(walk(0) * 1.5);
  }, 60_000);
});
