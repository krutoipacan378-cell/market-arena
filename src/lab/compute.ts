import type { BookRow } from '../worker/protocol';

/** Чистые вычисления лаборатории: ни three.js, ни DOM. Всё проверяется в tests/lab.test.ts. */

export const BOOK_ROWS = 120;

/** История стакана на общей ценовой сетке. Строка 0 — самая новая. */
export class BookHistory {
  readonly rows: BookRow[] = [];
  step = 0;

  clear(): void {
    this.rows.length = 0;
    this.step = 0;
  }

  /** Возвращает true, если появилось что-то новое. Повторы и строки задним числом отбрасываются. */
  push(fresh: readonly BookRow[]): boolean {
    let changed = false;
    for (const r of fresh) {
      if (!(r.step > 0)) continue;
      const newest = this.rows[0];
      // Шаг сетки сменился: старые строки больше не сравнимы.
      if (newest && r.step !== this.step) this.rows.length = 0;
      else if (newest && r.time <= newest.time) continue;
      this.step = r.step;
      this.rows.unshift(r);
      changed = true;
    }
    if (this.rows.length > BOOK_ROWS) this.rows.length = BOOK_ROWS;
    return changed;
  }

  /** Номер корзины на общей сетке для начала строки. */
  bin(r: BookRow): number {
    return Math.round(r.lo / this.step);
  }

  /** Окно корзин, где видна вся дорога цены. Если она длиннее окна, держимся за последнюю цену. */
  windowStart(cols: number): number {
    const last = this.rows[0];
    if (!last) return 0;
    const at = (mid: number): number => mid / this.step;
    let lo = at(last.mid);
    let hi = lo;
    const room = cols * 0.62;
    for (const r of this.rows) {
      const p = at(r.mid);
      if (Math.max(hi, p) - Math.min(lo, p) > room) break;
      lo = Math.min(lo, p);
      hi = Math.max(hi, p);
    }
    return Math.round((lo + hi) / 2 - cols / 2);
  }

  /** Объёмы строки j в корзине bin (номер на общей сетке). */
  at(j: number, bin: number): { bid: number; ask: number } {
    const r = this.rows[j];
    if (!r) return { bid: 0, ask: 0 };
    const i = bin - this.bin(r);
    return { bid: r.bids[i] ?? 0, ask: r.asks[i] ?? 0 };
  }

  /**
   * Раскладывает историю в сетку cols × BOOK_ROWS по 4 числа: объём, доля продаж 0…1, есть ли данные, 0.
   * Возвращает самый большой объём.
   */
  fill(out: Float32Array, cols: number, start: number): number {
    out.fill(0);
    let max = 0;
    for (let j = 0; j < this.rows.length; j++) {
      const r = this.rows[j] as BookRow;
      const shift = this.bin(r) - start;
      const split = r.mid / this.step - start;
      for (let c = 0; c < cols; c++) {
        const bid = r.bids[c - shift] ?? 0;
        const ask = r.asks[c - shift] ?? 0;
        const sum = bid + ask;
        const o = (j * cols + c) * 4;
        out[o] = sum;
        out[o + 1] = sum > 0 ? ask / sum : c + 0.5 < split ? 0 : 1;
        out[o + 2] = 1;
        if (sum > max) max = sum;
      }
    }
    return max;
  }
}

/** Окна для поверхности волатильности, в барах: в игре это секунды, в реплее — свечи. */
export const VOL_WINDOWS = [1, 2, 5, 10, 30, 60, 120, 300] as const;

/** Сколько баров нужно, чтобы посчитать волатильность окна w хотя бы один раз. */
export const volNeeds = (w: number): number => w + volSamples(w);
const volSamples = (w: number): number => Math.max(20, Math.ceil(w / 2));
const volSpan = (w: number): number => Math.max(30, w * 2);

/**
 * Поверхность волатильности. Для окна w берём доходности за w баров, считаем их средний размах
 * и делим на √w: у чисто случайной цены все окна дают одно и то же число, поэтому строки сравнимы.
 * unit — сколько баров в единице ответа (60 → «за минуту»).
 *
 * closes[from … from+n) — цены закрытия. Столбец c смотрит на бары до конца минус (cols−1−c)·stride.
 * out[w * cols + c] — доля (0.01 = 1 %), NaN — данных ещё мало.
 */
export function volSurface(
  closes: Float64Array,
  n: number,
  windows: readonly number[],
  cols: number,
  stride: number,
  unit: number,
  out: Float32Array,
  scratch: Float64Array,
): void {
  for (let k = 0; k < windows.length; k++) {
    const w = windows[k] as number;
    // scratch[i] — сумма квадратов доходностей, закончившихся на барах w…i.
    let sum = 0;
    for (let i = 0; i < n; i++) {
      if (i >= w) {
        const a = closes[i - w] as number;
        const b = closes[i] as number;
        const r = a > 0 && b > 0 ? Math.log(b / a) : 0;
        sum += r * r;
      }
      scratch[i] = sum;
    }
    const span = volSpan(w);
    const least = volSamples(w);
    for (let c = 0; c < cols; c++) {
      const end = n - 1 - (cols - 1 - c) * stride;
      const count = Math.min(span, end - w + 1);
      if (count < least) {
        out[k * cols + c] = NaN;
        continue;
      }
      const total = (scratch[end] as number) - (end - count >= 0 ? (scratch[end - count] as number) : 0);
      out[k * cols + c] = Math.sqrt((Math.max(0, total) / count / w) * unit);
    }
  }
}

/** Круглый шаг шкалы: 1, 2, 2.5 или 5 на степень десяти, чтобы получилось не больше n делений. */
export function niceStep(max: number, n: number): number {
  if (!(max > 0) || !Number.isFinite(max)) return 1;
  const raw = max / Math.max(1, n);
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** Высоты зданий: корень из капитала. Небоскрёб в 100 раз богаче соседа выше его в 10 раз. */
export const squash = (v: number, max: number): number => (max > 0 ? Math.sqrt(Math.max(0, v) / max) : 0);

/** Деления сжатой шкалы: значения, чьи корни стоят примерно на равном расстоянии. */
export function squashTicks(max: number, n = 4): number[] {
  const out: number[] = [];
  for (let i = 1; i <= n; i++) {
    const raw = max * (i / n) ** 2;
    if (!(raw > 0)) continue;
    const p = 10 ** Math.floor(Math.log10(raw));
    const m = raw / p;
    const v = (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
    if (v <= max * 1.02 && v !== out.at(-1)) out.push(v);
  }
  return out;
}

export interface Rect {
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
}

/** Районы города: площадь пропорциональна весу, прямоугольники близки к квадратам. */
export function squarify(weights: readonly number[], x: number, z: number, w: number, d: number): Rect[] {
  const total = weights.reduce((s, v) => s + v, 0);
  const out: Rect[] = weights.map(() => ({ x, z, w: 0, d: 0 }));
  if (total <= 0) return out;
  const order = weights.map((_, i) => i).sort((a, b) => (weights[b] as number) - (weights[a] as number));
  const area = (i: number): number => ((weights[i] as number) / total) * w * d;
  let at = 0;
  let [rx, rz, rw, rd] = [x, z, w, d];
  while (at < order.length) {
    const side = Math.min(rw, rd);
    let sum = 0;
    let best = Infinity;
    let end = at;
    for (let k = at; k < order.length; k++) {
      const next = sum + area(order[k] as number);
      const thick = next / side;
      let worst = 0;
      for (let q = at; q <= k; q++) {
        const len = area(order[q] as number) / thick;
        worst = Math.max(worst, len / thick, thick / len);
      }
      if (worst > best) break;
      best = worst;
      sum = next;
      end = k + 1;
    }
    const thick = sum / side;
    let p = 0;
    for (let q = at; q < end; q++) {
      const i = order[q] as number;
      const len = area(i) / thick;
      out[i] = rw >= rd ? { x: rx, z: rz + p, w: thick, d: len } : { x: rx + p, z: rz, w: len, d: thick };
      p += len;
    }
    if (rw >= rd) [rx, rw] = [rx + thick, rw - thick];
    else [rz, rd] = [rz + thick, rd - thick];
    at = end;
  }
  return out;
}

/** Сетка участков внутри района: места по порядку, участки близки к квадрату. */
export function lots(r: Rect, n: number): Rect[] {
  if (n <= 0 || r.w <= 0 || r.d <= 0) return [];
  let cols = 1;
  let best = 0;
  for (let c = 1; c <= n; c++) {
    const cell = Math.min(r.w / c, r.d / Math.ceil(n / c));
    if (cell > best + 1e-9) {
      best = cell;
      cols = c;
    }
  }
  const rows = Math.ceil(n / cols);
  const w = r.w / cols;
  const d = r.d / rows;
  return Array.from({ length: n }, (_, i) => ({ x: r.x + (i % cols) * w, z: r.z + Math.floor(i / cols) * d, w, d }));
}

export interface FlowSum {
  readonly paid: number;
  readonly got: number;
  /** Кому заплатила больше всего; −1, если никому. */
  readonly best: number;
}

/** Итоги строки таблицы: сколько стратегия i заплатила за акции и сколько получила. */
export function flowOf(flow: readonly number[], n: number, i: number): FlowSum {
  let paid = 0;
  let got = 0;
  let best = -1;
  let top = 0;
  for (let j = 0; j < n; j++) {
    const v = flow[i * n + j] ?? 0;
    paid += v;
    got += flow[j * n + i] ?? 0;
    if (v > top) {
      top = v;
      best = j;
    }
  }
  return { paid, got, best };
}
