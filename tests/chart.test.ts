import { describe, expect, it } from 'vitest';
import type { NewsItem, PlayerFill } from '../src/worker/protocol';
import type { Bar } from '../src/core/market-data';
import { Rng } from '../src/core/rng';
import { Series } from '../src/ui/chart/candles';
import { fibPrices, measure, toBar, toKey, toSegment } from '../src/ui/chart/drawings';
import { bollinger, Calc, ema, heikin, macd, rsi, sma, Vwap } from '../src/ui/chart/indicators';
import { changesAfter, cluster, verdict } from '../src/ui/chart/marks';
import { parsePrefs } from '../src/ui/chart/prefs';
import { duration } from '../src/ui/chart/time';
import { timeSlot, timeStep, View } from '../src/ui/chart/view';

const bar = (i: number, open: number, high: number, low: number, close: number, volume = 10): Bar => ({ i, open, high, low, close, volume, buyVolume: 0 });

function walk(n: number, seed = 'chart'): Bar[] {
  const rng = new Rng(seed);
  let p = 10_000;
  return Array.from({ length: n }, (_, i) => {
    const open = p;
    p = Math.round(p + (rng.next() - 0.5) * 40);
    return bar(i, open, Math.max(open, p) + 5, Math.min(open, p) - 5, p, 1 + Math.floor(rng.next() * 50));
  });
}

describe('свечи', () => {
  it('группирует бары и обновляет последнюю свечу', () => {
    const s = new Series(3);
    const bars = [bar(0, 10, 12, 9, 11), bar(1, 11, 15, 11, 14), bar(2, 14, 14, 7, 8), bar(3, 8, 9, 8, 9)];
    s.sync(bars, bar(4, 9, 20, 9, 18, 4));
    expect(s.groups).toEqual([
      { key: 0, open: 10, high: 15, low: 7, close: 8, volume: 30, first: 0 },
      { key: 1, open: 8, high: 20, low: 8, close: 18, volume: 14, first: 3 },
    ]);
    // Тот же бар закрылся ниже: старый максимум незакрытого бара не остаётся.
    bars.push(bar(4, 9, 10, 9, 10, 2));
    s.sync(bars, bar(5, 10, 10, 10, 10, 0));
    expect(s.groups[1]).toEqual({ key: 1, open: 8, high: 10, low: 8, close: 10, volume: 12, first: 3 });
  });

  it('досчёт по одному бару равен расчёту сразу, даже когда рынок забывает старое', () => {
    const all = walk(900);
    const vw = new Vwap();
    const live = new Calc(5, vw);
    const window: Bar[] = [];
    const cols = (c: Calc): (readonly number[])[] => [...c.sma(20), ...c.ema(9), ...c.bollinger(20), ...c.rsi(14), ...c.macd(), ...c.heikin(), ...c.vwap()];
    all.forEach((b, i) => {
      if (i > 0 && i % 300 === 0) window.splice(0, 100);
      if (i > 0) window.push(all[i - 1]!);
      live.sync(window, b);
      cols(live);
    });
    const once = new Calc(5, new Vwap());
    once.sync(all.slice(0, -1), all.at(-1)!);
    const a = cols(live);
    const z = cols(once);
    const cut = once.series.groups.length - live.series.groups.length;
    expect(cut).toBeGreaterThan(0);
    a.forEach((col, k) => {
      const want = z[k]!.slice(cut);
      expect(col.length).toBe(want.length);
      col.forEach((v, i) => (Number.isNaN(want[i]) ? expect(v).toBeNaN() : expect(v).toBeCloseTo(want[i]!, 6)));
    });
  });
});

describe('индикаторы', () => {
  // Учебный ряд StockCharts для RSI(14) со сглаживанием Уайлдера.
  const WILDER = [
    44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328,
    46.4116, 46.2222, 45.6439, 46.2122, 46.2521, 45.7137, 46.4515, 45.7835, 45.3548, 44.0288, 44.1783, 44.2181, 44.5672, 43.4205, 42.6628, 43.1314,
  ];

  it('RSI Уайлдера', () => {
    const out: number[] = [];
    rsi(WILDER, 14, out, [], []);
    expect(out[13]).toBeNaN();
    const want = [70.53, 66.32, 66.55, 69.41, 66.36, 57.97, 62.93, 63.26, 56.06, 62.38, 54.71, 50.42, 39.99, 41.46, 41.87, 45.46, 37.3, 33.08, 37.77];
    want.forEach((v, i) => expect(Math.abs(out[14 + i]! - v)).toBeLessThan(0.06));
  });

  it('RSI на прямой цене 50, на сплошном росте 100', () => {
    const flat: number[] = [];
    rsi(Array(20).fill(5), 14, flat, [], []);
    expect(flat[19]).toBe(50);
    const up: number[] = [];
    rsi(Array.from({ length: 20 }, (_, i) => i), 14, up, [], []);
    expect(up[19]).toBe(100);
  });

  it('SMA и EMA: в прогреве пусто', () => {
    const a: number[] = [];
    sma([1, 2, 3, 4, 5], 3, a);
    expect(a).toEqual([NaN, NaN, 2, 3, 4]);
    // EMA(10), пример StockCharts.
    const src = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36];
    const e: number[] = [];
    ema(src, 10, e);
    expect(e[8]).toBeNaN();
    [22.22, 22.21, 22.24, 22.27, 22.33, 22.52].forEach((v, i) => expect(e[9 + i]).toBeCloseTo(v, 1));
  });

  it('Bollinger 20/2 считает отклонение по всей выборке', () => {
    const src = Array.from({ length: 20 }, (_, i) => i + 1);
    const [m, u, l]: [number[], number[], number[]] = [[], [], []];
    bollinger(src, 20, 2, m, u, l);
    expect(u[18]).toBeNaN();
    expect(m[19]).toBe(10.5);
    // Дисперсия чисел 1…20 равна (20² − 1) / 12.
    expect(u[19]).toBeCloseTo(10.5 + 2 * Math.sqrt(33.25), 10);
    expect(l[19]).toBeCloseTo(10.5 - 2 * Math.sqrt(33.25), 10);
  });

  it('MACD 12/26/9 на прямой: линия ровно 7, сигнал 7, гистограмма 0', () => {
    // EMA(n) прямой линии отстаёт от неё ровно на (n − 1) / 2, поэтому разность (26 − 12) / 2 = 7.
    const src = Array.from({ length: 60 }, (_, i) => 100 + i);
    const c = { fast: [], slow: [], line: [] as number[], signal: [] as number[], hist: [] as number[] };
    macd(src, c);
    expect(c.line[24]).toBeNaN();
    expect(c.line[25]).toBeCloseTo(7, 9);
    expect(c.signal[32]).toBeNaN();
    expect(c.signal[33]).toBeCloseTo(7, 9);
    expect(c.hist[59]).toBeCloseTo(0, 9);
  });

  it('Heikin Ashi', () => {
    const g = (key: number, open: number, high: number, low: number, close: number) => ({ key, open, high, low, close, volume: 1, first: key });
    const [o, h, l, c]: number[][] = [[], [], [], []];
    heikin([g(0, 10, 14, 8, 12), g(1, 12, 13, 5, 6)], o!, h!, l!, c!);
    expect([o, h, l, c]).toEqual([
      [11, 11],
      [14, 13],
      [8, 5],
      [11, 9],
    ]);
  });

  it('VWAP: деньги делить на акции, вместе с незакрытым баром', () => {
    const v = new Vwap();
    v.sync([bar(0, 10, 12, 9, 9, 100), bar(1, 9, 21, 18, 21, 300)]);
    expect(v.at(0, null)).toBe(10);
    expect(v.at(1, null)).toBe((10 * 100 + 20 * 300) / 400);
    expect(v.at(2, bar(2, 30, 30, 30, 30, 100))).toBe((7000 + 3000) / 500);
    expect(new Vwap().at(0, null)).toBeNaN();
  });
});

describe('окно', () => {
  const make = (): View => {
    const v = new View();
    v.top = 20;
    v.bot = 220;
    v.reset();
    v.place(800, 0, 400, 401);
    v.range = { lo: 9000, hi: 11_000 };
    return v;
  };

  it('зум держит точку под курсором', () => {
    const v = make();
    for (const [f, x, y] of [[1.3, 200, 80], [0.6, 640, 150], [0.8, 10, 60]] as const) {
      const [k, p] = [v.key(x), v.price(y)];
      v.zoom(f, x);
      v.refitAround({ lo: 9400, hi: 10_700 }, y);
      expect(v.key(x)).toBeCloseTo(k, 9);
      expect(v.price(y)).toBeCloseTo(p, 6);
    }
  });

  it('в истории стоит на месте, у края идёт за ценой', () => {
    const v = make();
    v.panTo(300);
    v.settle(10_000);
    expect(v.away).toBe(true);
    v.place(800, 0, 450, 451);
    expect(v.end).toBe(300);
    v.toNow();
    v.place(800, 0, 450, 451);
    expect(v.end).toBe(452.5);
    v.place(800, 0, 460, 461);
    expect(v.end).toBe(462.5);
    expect(v.away).toBe(false);
  });

  it('далеко за край не уйти', () => {
    const v = make();
    v.panTo(-1e6);
    expect(v.end).toBeGreaterThan(0);
    v.panTo(1e6);
    expect(v.key(0)).toBeLessThan(400);
  });

  it('деления времени', () => {
    expect(timeStep(7)).toBe(10);
    expect(timeStep(70)).toBe(120);
    const jan = Date.UTC(2020, 0, 31) / 1000;
    const feb = Date.UTC(2020, 1, 1) / 1000;
    expect(timeSlot(feb, 2592000) - timeSlot(jan, 2592000)).toBe(1);
    expect(duration(95)).toBe('1\u00a0мин 35\u00a0с');
    expect(duration(3600)).toBe('1\u00a0ч');
  });
});

describe('рисунки', () => {
  it('точка не зависит от интервала', () => {
    expect(toKey(toBar(12, 5), 5)).toBe(12);
    expect(toKey(62.5, 15)).toBeCloseTo(3.667, 3);
  });
  it('линейка и уровни', () => {
    expect(measure({ b: 2.5, p: 10_000 }, { b: 52.5, p: 10_250 }, 5)).toEqual({ change: 250, share: expect.closeTo(0.025, 9), candles: 10 });
    const f = fibPrices({ b: 0, p: 100 }, { b: 9, p: 200 });
    expect(f[0]).toBe(200);
    expect(f[3]).toBe(150);
    expect(f[4]).toBeCloseTo(138.2, 9);
    expect(f[6]).toBe(100);
    expect(toSegment(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(toSegment(13, 4, 0, 0, 10, 0)).toBe(5);
  });
});

describe('метки', () => {
  const news = (id: number, sec: number, o: Partial<NewsItem> = {}): NewsItem => ({
    id, time: sec * 1000, sentiment: 0.5, headline: `n${id}`, category: 'market', kind: 'fact', source: 's', importance: 1, ...o,
  });

  it('метки одной свечи схлопываются, главная — самая важная', () => {
    const fills = [{ id: 1, bar: 11, side: 'buy' }, { id: 2, bar: 12, side: 'buy' }, { id: 3, bar: 12, side: 'sell' }] as PlayerFill[];
    const out = cluster([news(1, 10), news(2, 12, { importance: 3 }), news(3, 40)], [{ uid: 1, id: 'cat', power: 1, startedAt: 11_000, until: 0 }], fills, 5, 1);
    const top = out.filter((m) => m.lane === 'top');
    expect(top.map((m) => m.items.length)).toEqual([3, 1]);
    expect(top[0]!.lead).toEqual({ type: 'news', news: news(2, 12, { importance: 3 }) });
    expect(out.find((m) => m.lane === 'buy')!.items.length).toBe(2);
    expect(out.find((m) => m.lane === 'sell')!.items.length).toBe(1);
  });

  it('слух опровергнут или подтверждён', () => {
    const all = [news(1, 1, { kind: 'rumor' }), news(2, 5, { kind: 'denial', about: 1 }), news(3, 6, { kind: 'rumor' })];
    expect(verdict(all[0]!, all)).toBe('denial');
    expect(verdict(all[2]!, all)).toBeNull();
  });

  it('цена после события: только прошедшее время и настоящие бары', () => {
    const bars = Array.from({ length: 40 }, (_, i) => bar(100 + i, 0, 0, 0, 1000 + i));
    const steps = [10, 30, 60].map((n) => ({ label: String(n), bars: n }));
    expect(changesAfter(bars, 105, 1005, steps).map((c) => c.value)).toEqual([expect.closeTo(1015 / 1005 - 1, 12), expect.closeTo(1035 / 1005 - 1, 12), 'wait']);
    expect(changesAfter(bars, 20, 1000, steps)[0]!.value).toBeNull();
  });
});

describe('настройки', () => {
  it('испорченное хранилище не ломает график', () => {
    const d = parsePrefs(null);
    for (const raw of ['', '{', '1', '"x"', '[]', 'null', '{"kind":7,"on":null,"n":"x"}', '{"on":{"sma":"да"},"n":{"sma":1e9,"ema":-3,"rsi":2.5}}'])
      expect(parsePrefs(raw)).toEqual(d);
  });
  it('верные поля сохраняются', () => {
    const p = parsePrefs('{"kind":"line","on":{"rsi":true},"n":{"sma":33}}');
    expect([p.kind, p.on.rsi, p.on.volume, p.n.sma, p.n.ema]).toEqual(['line', true, true, 33, 50]);
  });
});
