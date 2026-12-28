import { describe, expect, it } from 'vitest';
import { STRATEGIES } from '../src/bots/registry';
import { BOOK_ROWS, BookHistory, flowOf, lots, niceStep, squarify, squash, squashTicks, volNeeds, volSurface, VOL_WINDOWS } from '../src/lab/compute';
import { hasForms, paidSentence } from '../src/lab/names';
import type { BookRow } from '../src/worker/protocol';

const row = (time: number, mid: number, lo: number, bids: number[], asks: number[], step = 10): BookRow => ({ time, mid, lo, step, bids, asks });

describe('история стакана', () => {
  it('кладёт строки с разным началом на одну ценовую сетку', () => {
    const h = new BookHistory();
    h.push([row(1000, 10_000, 9980, [5, 7, 0, 0], [0, 0, 3, 4]), row(2000, 10_020, 10_000, [6, 8, 0, 0], [0, 0, 2, 1])]);
    const bin = (price: number): number => price / 10;
    // Цена 9990: была в первой (старой) строке, во второй её нет.
    expect(h.at(1, bin(9990))).toEqual({ bid: 7, ask: 0 });
    expect(h.at(0, bin(9990))).toEqual({ bid: 0, ask: 0 });
    // Одна и та же цена 10 010 — один столбец сетки в обеих строках.
    const cols = 16;
    const start = h.windowStart(cols);
    const out = new Float32Array(cols * BOOK_ROWS * 4);
    expect(h.fill(out, cols, start)).toBe(8);
    const c = bin(10_010) - start;
    expect(out[c * 4]).toBe(8);
    expect(out[(cols + c) * 4]).toBe(4);
    expect(out[c * 4 + 1]).toBe(0);
    expect(out[(cols + c) * 4 + 1]).toBe(1);
  });

  it('отбрасывает повторы, держит 120 строк и сбрасывается при смене шага', () => {
    const h = new BookHistory();
    for (let i = 0; i < 200; i++) h.push([row(i * 1000, 10_000, 9900, [1], [1])]);
    expect(h.rows).toHaveLength(BOOK_ROWS);
    expect(h.rows[0]?.time).toBe(199_000);
    expect(h.push([row(199_000, 10_000, 9900, [1], [1])])).toBe(false);
    h.push([row(200_000, 10_000, 9900, [1], [1], 20)]);
    expect(h.rows).toHaveLength(1);
  });

  it('держит последнюю цену в окне даже после обвала', () => {
    const h = new BookHistory();
    for (let i = 0; i < 100; i++) h.push([row(i * 1000, 10_000 - i * 30, 9000, [1], [1])]);
    const start = h.windowStart(64);
    const last = (10_000 - 99 * 30) / 10;
    expect(last).toBeGreaterThan(start);
    expect(last).toBeLessThan(start + 64);
  });
});

describe('поверхность волатильности', () => {
  const run = (closes: number[], cols = 4, unit = 1): Float32Array => {
    const out = new Float32Array(VOL_WINDOWS.length * cols);
    volSurface(Float64Array.from(closes), closes.length, VOL_WINDOWS, cols, 1, unit, out, new Float64Array(closes.length));
    return out;
  };
  const walk = (n: number, s: number): number[] => {
    let seed = 12345;
    let p = 100;
    return Array.from({ length: n }, () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      p *= Math.exp((seed / 0x7fffffff - 0.5) * 2 * s);
      return p;
    });
  };

  it('совпадает с прямым подсчётом', () => {
    const c = walk(900, 0.004);
    const out = run(c, 3);
    VOL_WINDOWS.forEach((w, k) => {
      const span = Math.max(30, w * 2);
      for (let col = 0; col < 3; col++) {
        const end = c.length - 1 - (2 - col);
        let sum = 0;
        let n = 0;
        for (let i = end; i > end - span && i >= w; i--, n++) sum += Math.log(c[i]! / c[i - w]!) ** 2;
        expect(out[k * 3 + col]).toBeCloseTo(Math.sqrt(sum / n / w), 6);
      }
    });
  });

  it('неподвижная цена даёт ноль, качели видны только на коротких окнах', () => {
    expect([...run(Array(900).fill(100))].every((v) => v === 0)).toBe(true);
    const saw = run(Array.from({ length: 900 }, (_, i) => (i % 2 ? 101 : 100)));
    expect(saw[0]).toBeGreaterThan(0.009);
    expect(saw[1 * 4]).toBe(0);
  });

  it('пока баров мало, честно возвращает NaN', () => {
    const w = 60;
    const k = VOL_WINDOWS.indexOf(60);
    const need = volNeeds(w);
    expect(run(walk(need - 1, 0.01), 1)[k]).toBeNaN();
    expect(run(walk(need, 0.01), 1)[k]).toBeGreaterThan(0);
  });

  it('единица времени масштабирует через корень', () => {
    const c = walk(400, 0.01);
    expect(run(c, 1, 60)[0]! / run(c, 1, 1)[0]!).toBeCloseTo(Math.sqrt(60), 4);
  });
});

describe('шкалы', () => {
  it('круглый шаг', () => {
    expect(niceStep(97, 5)).toBe(20);
    expect(niceStep(0.013, 4)).toBeCloseTo(0.005);
    expect(niceStep(0, 4)).toBe(1);
  });
  it('капитал сжат корнем, деления не выходят за максимум', () => {
    expect(squash(100, 10_000)).toBeCloseTo(0.1);
    const t = squashTicks(240_000);
    expect(t.length).toBeGreaterThanOrEqual(3);
    expect(Math.max(...t)).toBeLessThanOrEqual(240_000 * 1.02);
    expect([...t].sort((a, b) => a - b)).toEqual(t);
  });
});

describe('план города', () => {
  it('районы заполняют площадь, не пересекаются и пропорциональны весам', () => {
    const w = [40, 5, 18, 18, 2, 30, 9];
    const rs = squarify(w, -10, -8, 20, 16);
    const sum = w.reduce((a, b) => a + b);
    rs.forEach((r, i) => {
      expect(r.w * r.d).toBeCloseTo((w[i]! / sum) * 320, 4);
      expect(r.x).toBeGreaterThanOrEqual(-10.001);
      expect(r.x + r.w).toBeLessThanOrEqual(10.001);
      expect(r.z + r.d).toBeLessThanOrEqual(8.001);
      for (let j = 0; j < i; j++) {
        const q = rs[j]!;
        const over = Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x);
        const deep = Math.min(r.z + r.d, q.z + q.d) - Math.max(r.z, q.z);
        expect(over < 1e-6 || deep < 1e-6).toBe(true);
      }
    });
  });
  it('участков ровно столько, сколько ботов, и все внутри района', () => {
    for (const n of [1, 2, 7, 36, 121]) {
      const ls = lots({ x: 0, z: 0, w: 5, d: 3 }, n);
      expect(ls).toHaveLength(n);
      for (const l of ls) {
        expect(l.x + l.w).toBeLessThanOrEqual(5.0001);
        expect(l.z + l.d).toBeLessThanOrEqual(3.0001);
      }
    }
  });
});

describe('поток денег', () => {
  it('у каждой стратегии есть падежные формы', () => {
    for (const s of STRATEGIES) expect(hasForms(s.id), s.id).toBe(true);
    expect(paidSentence('herd', 'maker', '12 300 $')).toBe('Толпа заплатила маркет-мейкерам 12 300 $ за минуту');
    expect(paidSentence('whale', 'whale', '5 $')).toBe('Киты заплатили друг другу 5 $ за минуту');
  });

  it('считает уплаченное, полученное и главного получателя', () => {
    //      a   b   c
    const f = [1, 20, 3, 4, 5, 6, 7, 8, 9];
    expect(flowOf(f, 3, 0)).toEqual({ paid: 24, got: 12, best: 1 });
    expect(flowOf([0, 0, 0, 0], 2, 1)).toEqual({ paid: 0, got: 0, best: -1 });
  });
});
