import { Rng } from '../../core/rng';

/** Формулы квантов без three.js и DOM. Проверяются в tests/quant-maths.test.ts. */

/** Логарифмические доходности соседних цен. */
export function logReturns(p: ArrayLike<number>): Float64Array {
  const out = new Float64Array(Math.max(0, p.length - 1));
  for (let i = 1; i < p.length; i++) out[i - 1] = Math.log(p[i]! / p[i - 1]!);
  return out;
}

export function moments(r: ArrayLike<number>): { mean: number; sd: number; kurt: number } {
  const n = r.length;
  if (n < 2) return { mean: 0, sd: 0, kurt: 0 };
  let m = 0;
  for (let i = 0; i < n; i++) m += r[i]!;
  m /= n;
  let v = 0;
  let q = 0;
  for (let i = 0; i < n; i++) {
    const d = (r[i]! - m) ** 2;
    v += d;
    q += d * d;
  }
  v /= n;
  return { mean: m, sd: Math.sqrt(v), kurt: v > 0 ? q / n / (v * v) - 3 : 0 };
}

export const pdf = (x: number): number => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
/** Функция нормального распределения, ошибка меньше 1e-7. */
export function cdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.5 * z);
  const e =
    t *
    Math.exp(
      -z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? 1 - e / 2 : e / 2;
}

export interface Greeks {
  readonly price: number;
  readonly delta: number;
  readonly gamma: number;
  readonly vega: number;
  readonly theta: number;
}
/** Блэк — Шоулз для опциона «колл» без процентной ставки. sigma и t в одних единицах времени. */
export function blackScholes(s: number, k: number, sigma: number, t: number): Greeks {
  const w = sigma * Math.sqrt(t);
  if (!(w > 0)) return { price: Math.max(0, s - k), delta: s > k ? 1 : 0, gamma: 0, vega: 0, theta: 0 };
  const d1 = (Math.log(s / k) + 0.5 * w * w) / w;
  const n1 = pdf(d1);
  return { price: s * cdf(d1) - k * cdf(d1 - w), delta: cdf(d1), gamma: n1 / (s * w), vega: s * n1 * Math.sqrt(t), theta: (-s * n1 * sigma) / (2 * Math.sqrt(t)) };
}

/** Полная волатильность σ√T, при которой формула даёт эту цену. Цены в долях форварда, лог-страйк x. */
export function impliedTotal(price: number, x: number, call: boolean): number {
  const k = Math.exp(x);
  const floor = Math.max(0, call ? 1 - k : k - 1);
  if (!(price > floor + 1e-12)) return NaN;
  let lo = 1e-7;
  let hi = 3;
  for (let i = 0; i < 46; i++) {
    const w = (lo + hi) / 2;
    const d1 = -x / w + w / 2;
    const c = call ? cdf(d1) - k * cdf(d1 - w) : k * cdf(w - d1) - cdf(-d1);
    if (c < price) lo = w;
    else hi = w;
  }
  return (lo + hi) / 2;
}

/** Плотность суммы n независимых доходностей с тем же распределением, что в истории: через характеристическую функцию. */
export function sumDensity(r: ArrayLike<number>, n: number, points: number, reach = 6): { x: Float64Array; p: Float64Array; sd: number } {
  const { mean, sd: s1 } = moments(r);
  const sd = s1 * Math.sqrt(n);
  // Цена ходит по сетке, поэтому разных доходностей мало: считаем по корзинам.
  const bins = new Map<number, number>();
  const step = s1 / 8 || 1;
  for (let i = 0; i < r.length; i++) {
    const b = Math.round((r[i]! - mean) / step);
    bins.set(b, (bins.get(b) ?? 0) + 1 / r.length);
  }
  const nu = 72;
  const du = 7 / sd / nu;
  const re = new Float64Array(nu);
  const im = new Float64Array(nu);
  for (let q = 0; q < nu; q++) {
    const u = (q + 0.5) * du;
    let a = 0;
    let b = 0;
    for (const [bin, w] of bins) {
      a += w * Math.cos(u * bin * step);
      b += w * Math.sin(u * bin * step);
    }
    const mag = Math.hypot(a, b) ** n * Math.exp(-0.5 * (u * sd * 0.08) ** 2);
    const arg = Math.atan2(b, a) * n;
    re[q] = mag * Math.cos(arg);
    im[q] = mag * Math.sin(arg);
  }
  const x = new Float64Array(points);
  const p = new Float64Array(points);
  const dx = (2 * reach * sd) / (points - 1);
  let sum = 0;
  for (let i = 0; i < points; i++) {
    const v = -reach * sd + i * dx;
    x[i] = v;
    let d = 0;
    for (let q = 0; q < nu; q++) {
      const u = (q + 0.5) * du;
      d += re[q]! * Math.cos(u * v) + im[q]! * Math.sin(u * v);
    }
    p[i] = Math.max(0, d);
    sum += p[i]!;
  }
  for (let i = 0; i < points; i++) p[i]! /= sum || 1;
  return { x, p, sd };
}

/** Строка поверхности волатильности: подразумеваемая волатильность за единицу времени по страйкам m (в σ√T от цены). */
export function smileRow(r: ArrayLike<number>, n: number, m: readonly number[]): Float64Array {
  const { x, p, sd } = sumDensity(r, n, 181);
  let f = 0;
  for (let i = 0; i < x.length; i++) f += p[i]! * Math.exp(x[i]!);
  return Float64Array.from(m, (q) => {
    const k = q * sd;
    const K = Math.exp(k);
    const call = q >= 0;
    let v = 0;
    for (let i = 0; i < x.length; i++) {
      const s = Math.exp(x[i]!) / f;
      v += p[i]! * Math.max(0, call ? s - K : K - s);
    }
    return impliedTotal(v, k, call) / Math.sqrt(n);
  });
}

export interface Garch {
  readonly alpha: number;
  readonly beta: number;
  /** Долгая дисперсия, к которой всё возвращается. */
  readonly base: number;
  /** Дисперсия следующего шага после каждой доходности. */
  readonly next: Float64Array;
}
/** GARCH(1,1): коэффициенты подобраны перебором по правдоподобию, долгая дисперсия равна исторической. */
export function garch(r: ArrayLike<number>): Garch {
  const base = Math.max(1e-14, moments(r).sd ** 2);
  const run = (a: number, b: number, out?: Float64Array): number => {
    let v = base;
    let cost = 0;
    for (let i = 0; i < r.length; i++) {
      const e = r[i]! * r[i]!;
      cost += Math.log(v) + e / v;
      v = base * (1 - a - b) + a * e + b * v;
      if (out) out[i] = v;
    }
    return cost;
  };
  let best = { a: 0.05, b: 0.9, c: Infinity };
  for (const a of [0.01, 0.02, 0.04, 0.07, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5]) {
    for (const b of [0, 0.2, 0.4, 0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.94, 0.97]) {
      if (a + b >= 0.995) continue;
      const c = run(a, b);
      if (c < best.c) best = { a, b, c };
    }
  }
  const next = new Float64Array(r.length);
  run(best.a, best.b, next);
  return { alpha: best.a, beta: best.b, base, next };
}
/** Прогноз волатильности на h-й шаг вперёд. */
export const garchAhead = (g: Garch, next: number, h: number): number => Math.sqrt(Math.max(0, g.base + (g.alpha + g.beta) ** (h - 1) * (next - g.base)));

/** Размах по скользящим окнам длины w, за единицу времени, по возрастанию. */
export function rollingVol(r: Float64Array, w: number): { sorted: Float64Array; last: number } {
  const n = r.length - w + 1;
  const out = new Float64Array(Math.max(0, n));
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    s += r[i]! ** 2;
    if (i >= w) s -= r[i - w]! ** 2;
    if (i >= w - 1) out[i - w + 1] = Math.sqrt(Math.max(0, s) / w);
  }
  const last = out.at(-1) ?? 0;
  return { sorted: out.sort(), last };
}

export function quantile(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return NaN;
  const at = Math.max(0, Math.min(1, q)) * (sorted.length - 1);
  const i = Math.floor(at);
  const a = sorted[i]!;
  return a + ((sorted[i + 1] ?? a) - a) * (at - i);
}
/** Какая доля значений не больше v. */
export function rankOf(sorted: ArrayLike<number>, v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return sorted.length > 1 ? Math.min(1, lo / (sorted.length - 1)) : 0;
}

/** Монте-Карло: пути из случайно вытянутых настоящих доходностей. Строка — путь, столбец — шаг. */
export function bootstrap(r: ArrayLike<number>, paths: number, steps: number, seed: string): Float32Array {
  const rng = new Rng(seed);
  const { mean } = moments(r);
  const out = new Float32Array(paths * steps);
  for (let p = 0; p < paths; p++) {
    let x = 0;
    for (let t = 0; t < steps; t++) {
      x += r[Math.floor(rng.next() * r.length)]! - mean;
      out[p * steps + t] = x;
    }
  }
  return out;
}

/** Возврат к среднему: x следующего шага = b·x + шум. b по наименьшим квадратам. */
export function ar1(x: ArrayLike<number>): number {
  let a = 0;
  let b = 0;
  for (let i = 1; i < x.length; i++) {
    a += x[i]! * x[i - 1]!;
    b += x[i - 1]! ** 2;
  }
  return b > 0 ? a / b : 1;
}

/** Алмгрен — Крисс: доля заказа, которая ещё не продана в момент t из T при срочности kt = κT. */
export function holdings(t: number, kt: number): number {
  if (kt < 1e-4) return 1 - t;
  return Math.sinh(kt * (1 - t)) / Math.sinh(kt);
}

/** Авелланеда — Стоиков: насколько ниже цены ставить покупку при позиции q и оставшемся времени tau. */
export function bidOffset(q: number, tau: number, sigma: number, gamma: number, k: number): number {
  const risk = gamma * sigma * sigma * tau;
  return risk / 2 + Math.log(1 + gamma / k) / gamma + q * risk;
}

/** Средний ход цены по знаку прошлого хода за look шагов на hold шагов вперёд. */
export function trendEdge(logp: Float64Array, look: number, hold: number): number {
  let s = 0;
  let n = 0;
  for (let i = look; i + hold < logp.length; i++) {
    const past = logp[i]! - logp[i - look]!;
    if (past === 0) continue;
    s += Math.sign(past) * (logp[i + hold]! - logp[i]!);
    n++;
  }
  return n > 0 ? s / n : NaN;
}

export function correlation(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const ma = moments(a);
  const mb = moments(b);
  if (ma.sd === 0 || mb.sd === 0) return NaN;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i]! - ma.mean) * (b[i]! - mb.mean);
  return s / a.length / ma.sd / mb.sd;
}

/** Ряды без общего движения: из каждого вычтена его доля среднего по всем рядам. */
export function withoutMarket(rows: readonly (readonly number[])[]): number[][] {
  const len = rows[0]?.length ?? 0;
  const mean = Array.from({ length: len }, (_, i) => rows.reduce((s, r) => s + r[i]!, 0) / rows.length);
  const sd = moments(mean).sd;
  return rows.map((r) => {
    const beta = sd === 0 ? 0 : (correlation(r, mean) * moments(r).sd) / sd || 0;
    return r.map((v, i) => v - beta * mean[i]!);
  });
}

/** Сила колебания с периодом period в окне [from, from + win): окно Ханна. */
export function wave(r: Float64Array, from: number, win: number, period: number): number {
  let a = 0;
  let b = 0;
  const w = (2 * Math.PI) / period;
  for (let i = 0; i < win; i++) {
    const v = r[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / win));
    a += v * Math.cos(w * i);
    b += v * Math.sin(w * i);
  }
  return (4 * Math.hypot(a, b)) / win;
}
