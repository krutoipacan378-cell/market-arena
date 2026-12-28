import { describe, expect, it } from 'vitest';
import { isFund, QUANT_FUNDS } from '../src/bots/quant-watch';
import { LiveSession } from '../src/worker/sessions';
import type { FrameMsg, FromWorker, QuantState } from '../src/worker/protocol';

function god(seed: string, twin = false): { s: LiveSession; out: FromWorker[]; frame: () => FrameMsg; quants: () => QuantState; run: (sec: number) => void } {
  const out: FromWorker[] = [];
  const s = new LiveSession('god', seed, 'normal', (m) => out.push(m), { twin });
  const frame = (): FrameMsg => s.frame(1, true);
  return {
    s,
    out,
    frame,
    quants: () => frame().quants as QuantState,
    run: (sec) => {
      for (let i = 0; i < sec * 10; i++) s.step();
    },
  };
}
const sim = (s: LiveSession): { audit(): void; desk: { slots: readonly { def: { id: string }; errors: number; account: { shares: number } }[] } } => (s as unknown as { sim: never }).sim;

describe('квант-фонды «Бога»', () => {
  it('пять фондов торгуют, модели считаются, деньги сохраняются', () => {
    const g = god('q1');
    g.run(300);
    const q = g.quants();
    expect(q.funds.map((f) => f.id)).toEqual([...QUANT_FUNDS]);
    for (const f of q.funds) {
      expect(f.trades, f.id).toBeGreaterThan(0);
      expect(f.target).toBeGreaterThanOrEqual(0);
      expect(f.target).toBeLessThanOrEqual(1);
      expect(f.equity).toBeGreaterThan(50_000_000);
    }
    for (const m of q.models) expect(m.n).toBeGreaterThan(200);
    expect(sim(g.s).desk.slots.filter((x) => isFund(x.def.id)).every((x) => x.errors === 0)).toBe(true);
    sim(g.s).audit();
  }, 30_000);

  it('нулевая сила убирает ставку, сломанная модель меняет её знак', () => {
    const g = god('q2');
    g.run(60);
    const before = g.quants().funds.find((f) => f.id === 'quant-book');
    g.s.handle({ type: 'quant', fund: 'quant-book', lever: { flip: true } });
    const after = g.quants().funds.find((f) => f.id === 'quant-book');
    expect((after?.target ?? 0) - 0.5).toBeCloseTo(0.5 - (before?.target ?? 0), 9);
    for (const fund of QUANT_FUNDS) g.s.handle({ type: 'quant', fund, lever: { power: 0 } });
    expect(g.quants().funds.every((f) => f.target === 0.5 && f.power === 0)).toBe(true);
    // Мусор из интерфейса рычаг не ломает.
    g.s.handle({ type: 'quant', fund: 'quant-book', lever: { power: Number.NaN } });
    g.s.handle({ type: 'quant', fund: 'maker' as never, lever: { power: 1 } });
    expect(g.quants().funds[0]?.power).toBe(0);
  }, 30_000);

  it('бегство фондов роняет цену сильнее, чем рынок-двойник без него, потом они возвращаются', () => {
    const g = god('q3', true);
    g.run(30);
    g.s.handle({ type: 'quant-run' });
    expect(g.quants().funds.every((f) => f.state === 'running')).toBe(true);
    let low = 0;
    for (let i = 0; i < 40; i++) {
      g.run(1);
      const f = g.frame();
      low = Math.min(low, f.last / (f.twin?.last ?? f.last) - 1);
    }
    expect(low).toBeLessThan(-0.01);
    g.run(60);
    expect(g.quants().funds.every((f) => f.state === 'trading')).toBe(true);
    sim(g.s).audit();
  }, 30_000);

  it('проверка на истории отвечает, а смена состава ботов фонды не трогает', () => {
    const g = god('q4');
    g.run(200);
    g.s.handle({ type: 'quant-test', spec: { model: 'revert', threshold: 1.5, hold: 15 } });
    const r = g.out.find((m) => m.type === 'backtest');
    expect(r?.type === 'backtest' && r.result.net.length).toBeGreaterThan(50);
    g.s.handle({ type: 'mix', mix: { noise: 1 } });
    expect(sim(g.s).desk.slots.filter((x) => isFund(x.def.id))).toHaveLength(5);
    g.run(20);
    sim(g.s).audit();
  }, 30_000);

  it('с одним номером рынок повторяется сделка в сделку', () => {
    const [a, b] = [god('q5'), god('q5')];
    a.run(60);
    b.run(60);
    expect(a.quants()).toEqual(b.quants());
    expect(a.frame().last).toBe(b.frame().last);
  }, 30_000);
});
