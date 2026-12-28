import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { ar1, bidOffset, blackScholes, bootstrap, cdf, correlation, garch, garchAhead, holdings, impliedTotal, logReturns, moments, quantile, rankOf, rollingVol, smileRow, sumDensity, trendEdge, wave, withoutMarket } from '../src/lab/quant/maths';
import { QUANT_MODELS, type Input } from '../src/lab/quant/models';

const gauss = (n: number, sd: number, seed = 'g'): Float64Array => {
  const r = new Rng(seed);
  return Float64Array.from({ length: n }, () => r.gauss() * sd);
};
/** Изредка большой рывок: толстые хвосты. */
const jumpy = (n: number): Float64Array => {
  const r = new Rng('j');
  return Float64Array.from({ length: n }, () => r.gauss() * (r.next() < 0.05 ? 0.004 : 0.0006));
};

describe('формулы квантов', () => {
  it('нормальное распределение и Блэк — Шоулз совпадают с известными числами', () => {
    expect(cdf(0)).toBeCloseTo(0.5, 6);
    expect(cdf(1.959964)).toBeCloseTo(0.975, 5);
    const g = blackScholes(100, 100, 0.2, 1);
    expect(g.price).toBeCloseTo(7.9656, 3);
    expect(g.delta).toBeCloseTo(0.5398, 3);
    // Чувствительности совпадают с приращениями цены.
    const p = (s: number, v: number, t: number): number => blackScholes(s, 100, v, t).price;
    expect((p(100.01, 0.2, 1) - p(99.99, 0.2, 1)) / 0.02).toBeCloseTo(g.delta, 4);
    expect((p(100.5, 0.2, 1) - 2 * p(100, 0.2, 1) + p(99.5, 0.2, 1)) / 0.25).toBeCloseTo(g.gamma, 3);
    expect((p(100, 0.201, 1) - p(100, 0.199, 1)) / 0.002).toBeCloseTo(g.vega, 2);
    expect(-(p(100, 0.2, 1.001) - p(100, 0.2, 0.999)) / 0.002).toBeCloseTo(g.theta, 2);
  });

  it('подразумеваемая волатильность возвращает ту, что заложили', () => {
    for (const w of [0.01, 0.2, 0.6]) {
      for (const x of [-0.3 * w, 0, 0.8 * w]) {
        const g = blackScholes(1, Math.exp(x), w, 1);
        expect(impliedTotal(g.price, x, true)).toBeCloseTo(w, 4);
      }
    }
    expect(impliedTotal(0, 0.1, true)).toBeNaN();
  });

  it('плотность суммы: вероятность 1, разброс растёт как корень из времени', () => {
    const r = gauss(3000, 0.001);
    const d = sumDensity(r, 50, 201);
    let sum = 0;
    let v = 0;
    d.p.forEach((p, i) => {
      sum += p;
      v += p * d.x[i]! ** 2;
    });
    expect(sum).toBeCloseTo(1, 9);
    expect(Math.sqrt(v)).toBeCloseTo(moments(r).sd * Math.sqrt(50), 4);
  });

  it('улыбка: плоская у нормальных доходностей, с поднятыми краями у рваных, со сроком распрямляется', () => {
    const m = [-2, 0, 2];
    const flat = smileRow(gauss(4000, 0.001), 10, m);
    expect(flat[0]! / flat[1]!).toBeCloseTo(1, 1);
    const near = smileRow(jumpy(4000), 5, m);
    const far = smileRow(jumpy(4000), 300, m);
    expect(near[0]!).toBeGreaterThan(near[1]! * 1.15);
    expect(near[2]!).toBeGreaterThan(near[1]! * 1.15);
    expect(near[0]! / near[1]!).toBeGreaterThan(far[0]! / far[1]!);
  });

  it('GARCH находит стаи рывков и возвращается к долгой волатильности', () => {
    const rng = new Rng('garch');
    const r = new Float64Array(6000);
    let v = 1e-6;
    for (let i = 0; i < r.length; i++) {
      r[i] = Math.sqrt(v) * rng.gauss();
      v = 1e-6 * 0.1 + 0.2 * r[i]! ** 2 + 0.7 * v;
    }
    const g = garch(r);
    expect(g.alpha).toBeGreaterThan(0.1);
    expect(g.alpha + g.beta).toBeGreaterThan(0.75);
    const hot = g.base * 9;
    expect(garchAhead(g, hot, 1)).toBeCloseTo(Math.sqrt(hot), 9);
    expect(garchAhead(g, hot, 500)).toBeCloseTo(Math.sqrt(g.base), 6);
    expect(garch(gauss(3000, 0.001)).alpha).toBeLessThan(0.1);
  });

  it('окна, доли и ранги', () => {
    const v = rollingVol(Float64Array.from([1, -1, 1, -1, 3]), 2);
    expect(v.last).toBeCloseTo(Math.sqrt(5), 9);
    expect(v.sorted[0]).toBeCloseTo(1, 9);
    expect(quantile([1, 2, 3, 4, 5], 0.5)).toBe(3);
    expect(rankOf([1, 2, 3, 4, 5], 5)).toBe(1);
    expect(rankOf([1, 2, 3, 4, 5], 0)).toBe(0);
  });

  it('Монте-Карло повторяется с тем же зерном и не уходит в сторону', () => {
    const r = gauss(500, 0.001).map((x) => x + 0.0005);
    const a = bootstrap(r, 2000, 40, 'x');
    expect(a).toEqual(bootstrap(r, 2000, 40, 'x'));
    const ends = Float64Array.from({ length: 2000 }, (_, p) => a[p * 40 + 39]!);
    expect(Math.abs(moments(ends).mean)).toBeLessThan(5e-4);
    expect(moments(ends).sd / (0.001 * Math.sqrt(40))).toBeCloseTo(1, 0);
  });

  it('пружина, котировки, план продажи', () => {
    const rng = new Rng('ou');
    const x = new Float64Array(8000);
    for (let i = 1; i < x.length; i++) x[i] = 0.9 * x[i - 1]! + rng.gauss();
    expect(ar1(x)).toBeCloseTo(0.9, 1);
    // С лишними акциями мейкер отходит, к концу дня позиция не важна.
    expect(bidOffset(5, 100, 0.1, 0.05, 20)).toBeGreaterThan(bidOffset(0, 100, 0.1, 0.05, 20));
    expect(bidOffset(5, 0, 0.1, 0.05, 20)).toBeCloseTo(bidOffset(-5, 0, 0.1, 0.05, 20), 12);
    expect(holdings(0, 3)).toBeCloseTo(1, 12);
    expect(holdings(1, 3)).toBeCloseTo(0, 12);
    expect(holdings(0.5, 5)).toBeLessThan(holdings(0.5, 0.1));
  });

  it('общее движение рынка вычитается из корреляций', () => {
    const m = gauss(400, 1, 'm');
    const [x, y] = [gauss(400, 0.1, 'x'), gauss(400, 0.1, 'y')];
    // Две пары играют друг против друга, но у всех есть акции.
    const rows = [1, -1, 1, -1].map((k, j) => Array.from(m, (v, i) => v * (1 + j / 10) + k * (j < 2 ? x : y)[i]!));
    expect(correlation(rows[0]!, rows[1]!)).toBeGreaterThan(0.95);
    const own = withoutMarket(rows);
    expect(correlation(own[0]!, own[1]!)).toBeLessThan(-0.8);
    expect(Math.abs(correlation(own[0]!, own[2]!))).toBeLessThan(0.3);
  });

  it('тренд, корреляция, волна', () => {
    const up = Float64Array.from({ length: 200 }, (_, i) => i * 0.001);
    expect(trendEdge(up, 5, 10)).toBeCloseTo(0.01, 9);
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 12);
    expect(correlation([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 12);
    expect(correlation([1, 1, 1], [3, 2, 1])).toBeNaN();
    const s = Float64Array.from({ length: 128 }, (_, i) => Math.sin((2 * Math.PI * i) / 8));
    expect(wave(s, 0, 64, 8)).toBeGreaterThan(wave(s, 0, 64, 20) * 5);
  });
});

describe('поверхности моделей', () => {
  const r = jumpy(1500);
  const close = new Float64Array(1501);
  close[0] = 100;
  for (let i = 0; i < 1500; i++) close[i + 1] = close[i]! * Math.exp(r[i]!);
  const bars = Array.from(close, (c, i) => ({ i, open: Math.round((close[i - 1] ?? c) * 100), close: Math.round(c * 100), high: Math.round(c * 100) + 3, low: Math.round(c * 100) - 3, volume: 10 }));
  const last = bars.at(-1)!.close;
  const levels = (d: number): { price: number; qty: number }[] => [1, 2, 3, 4, 5].map((k) => ({ price: last + d * k, qty: 100 }));
  const ids = ['maker', 'whale', 'news', 'herd'];
  const rng = new Rng('s');
  const store = { strategies: ids.map((strategyId) => ({ strategyId, trades: 5, ret: 0 })), rets: new Map(ids.map((id) => [id, Array.from({ length: 40 }, () => rng.gauss())])) };
  const q = {
    market: { bars, fmt: { scale: { price: 100, qty: 1 } }, frame: { takerPpm: 500, bid: last - 1, ask: last + 1, bids: levels(-1), asks: levels(1) } },
    store,
    close,
    r: logReturns(close),
    real: false,
    unit: 60,
    span: (n: number) => `${n} с`,
  } as unknown as Input;

  it.each(QUANT_MODELS.map((m) => [m.id, m] as const))('%s считается целиком и без мусора', (_, m) => {
    const calc = m.make();
    const out = calc(q);
    if (typeof out === 'string') throw new Error(out);
    expect(out.z.length).toBe(m.cols * m.rows);
    const good = out.z.filter((v) => Number.isFinite(v)).length;
    expect(out.z.some((v) => v === Infinity || v === -Infinity)).toBe(false);
    expect(good / out.z.length).toBeGreaterThan(m.id === 'corr' ? 0.05 : 0.95);
    for (const [name, value] of out.params) expect(`${name} ${value}`).not.toMatch(/NaN|undefined|Infinity/);
    for (const [at] of [...out.xt]) expect(at).toBeGreaterThanOrEqual(0);
    for (const t of [...out.xt, ...out.yt]) expect(t[0]).toBeLessThanOrEqual(Math.max(m.cols, m.rows));
    expect(`${out.x(0)} ${out.y(m.rows - 1)} ${out.show(out.z.find((v) => Number.isFinite(v))!)}`).not.toMatch(/NaN|undefined/);
  });

  it('считается быстро: поверхность не должна ронять кадры', () => {
    for (const m of QUANT_MODELS) {
      const calc = m.make();
      calc(q);
      const t = performance.now();
      calc(q);
      const ms = performance.now() - t;
      expect(ms, m.id).toBeLessThan(150);
    }
  });
});
