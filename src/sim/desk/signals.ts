/**
 * Модели деска. Каждая раз в секунду превращает публичные данные рынка в число (признак),
 * а регрессия с забыванием переводит его в прогноз доходности на HORIZON секунд вперёд.
 * Точность считается только по прогнозам, сделанным до того, как стал известен ответ.
 */
export const HORIZON = 10;
/** По скольким последним прогнозам считается точность. */
const SCORE = 900;
const KEEP = 4000;
const FORGET = 0.999;

export type ModelId = 'book' | 'flow' | 'revert' | 'trend' | 'words';

export interface ModelSpec {
  readonly id: ModelId;
  readonly name: string;
  /** Идея в одной фразе. */
  /** Два-три слова для таблицы. */
  readonly brief: string;
  readonly idea: string;
  /** Формула признака. */
  readonly formula: string;
}

export const MODELS: readonly ModelSpec[] = [
  { id: 'book', name: 'Дисбаланс стакана', brief: 'кого больше в стакане', idea: 'Заявок на покупку больше, чем на продажу: цену скорее толкнут вверх.', formula: 'x = (Qпок − Qпрод) / (Qпок + Qпрод), 5 лучших цен' },
  { id: 'flow', name: 'Поток сделок', brief: 'кто бьёт по рынку', idea: 'Кто сейчас нетерпеливее, покупатели или продавцы, и надолго ли их хватит.', formula: 'x = EMA(Vпок − Vпрод) / EMA(V), 8 с' },
  { id: 'revert', name: 'Возврат к среднему', brief: 'цена вернётся к средней', idea: 'Цена ушла далеко от средней за две минуты и, возможно, вернётся.', formula: 'x = −(P − SMA₁₂₀) / σ₁₂₀' },
  { id: 'trend', name: 'Импульс', brief: 'движение продолжится', idea: 'Движение последних секунд сравнивается с обычной тряской цены.', formula: 'x = (EMA₅ − EMA₃₀) / (σ·√30)' },
  { id: 'words', name: 'Слова китов', brief: 'обещания из чата', idea: 'Обещания из чата, взвешенные тем, как часто каждый кит держал слово.', formula: 'x = Σ сторона · объём · доля сдержанных обещаний' },
];

/** Что известно о рынке в эту секунду. Заявки самого деска в стакан не входят. */
export interface Tick {
  /** Середина рынка, тики. */
  readonly mid: number;
  readonly bidQty: number;
  readonly askQty: number;
  readonly buyVolume: number;
  readonly sellVolume: number;
  /** Признак «Слова китов», −1…1. */
  readonly words: number;
}

const clamp = (v: number, a: number): number => Math.max(-a, Math.min(a, v));

/** Прогноз по одному признаку: r ≈ β·x. */
class Model {
  readonly x: number[] = [];
  /** Прогнозы доходности, доли. */
  readonly f: number[] = [];
  private xx = 0;
  private xy = 0;
  seen = 0;

  get beta(): number {
    return this.xx > 0 ? this.xy / (this.xx + 4) : 0;
  }

  learn(x: number, r: number): void {
    if (x === 0) return;
    this.xx = this.xx * FORGET + x * x;
    this.xy = this.xy * FORGET + x * r;
    this.seen++;
  }

  push(x: number): void {
    this.x.push(x);
    this.f.push(this.seen >= 40 ? this.beta * x : 0);
  }
}

export interface Score {
  /** Корреляция прогноза с тем, что случилось. */
  readonly ic: number;
  /** Доля верно угаданных направлений. */
  readonly hit: number;
  /** Насколько корреляция отличима от случайной: |t| > 2 уже похоже на правду. */
  readonly t: number;
  readonly n: number;
}

export function score(f: readonly number[], r: readonly number[]): Score {
  let n = 0;
  let sf = 0;
  let sr = 0;
  let ff = 0;
  let rr = 0;
  let fr = 0;
  let hits = 0;
  let calls = 0;
  for (let i = 0; i < f.length; i++) {
    const a = f[i] as number;
    const b = r[i] as number;
    if (a === 0) continue;
    n++;
    sf += a;
    sr += b;
    ff += a * a;
    rr += b * b;
    fr += a * b;
    if (b !== 0) {
      calls++;
      if (a > 0 === b > 0) hits++;
    }
  }
  if (n < 30) return { ic: 0, hit: 0, t: 0, n };
  const cov = fr / n - (sf / n) * (sr / n);
  const v = (ff / n - (sf / n) ** 2) * (rr / n - (sr / n) ** 2);
  const ic = v > 0 ? cov / Math.sqrt(v) : 0;
  // Соседние прогнозы смотрят почти на один и тот же отрезок, независимых в HORIZON раз меньше.
  return { ic, hit: calls > 0 ? hits / calls : 0, t: ic * Math.sqrt(n / HORIZON), n };
}

export class Signals {
  readonly mids: number[] = [];
  private readonly models = new Map<ModelId, Model>(MODELS.map((m) => [m.id, new Model()]));
  private flowNet = 0;
  private flowAll = 0;
  private fast = 0;
  private slow = 0;
  private var1 = 0;

  get size(): number {
    return this.mids.length;
  }

  /** Обычный размах цены за секунду, доля. */
  get sigma(): number {
    return Math.max(5e-6, Math.sqrt(this.var1));
  }

  private features(t: Tick): Record<ModelId, number> {
    const n = this.mids.length;
    const win = this.mids.slice(-120);
    const mean = win.reduce((s, v) => s + v, 0) / win.length;
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - mean) ** 2, 0) / win.length);
    const depth = t.bidQty + t.askQty;
    const sigma = this.sigma * t.mid * Math.sqrt(30);
    return {
      book: depth > 0 ? (t.bidQty - t.askQty) / depth : 0,
      flow: this.flowAll > 0 ? this.flowNet / this.flowAll : 0,
      revert: n > 30 && sd > 0 ? clamp(-(t.mid - mean) / sd, 3) : 0,
      trend: n > 30 && sigma > 0 ? clamp((this.fast - this.slow) / sigma, 3) : 0,
      words: clamp(t.words, 1),
    };
  }

  /** Одна секунда рынка. */
  second(t: Tick): void {
    const prev = this.mids.at(-1) ?? t.mid;
    const step = t.mid / prev - 1;
    this.var1 = this.mids.length === 0 ? 0 : this.mids.length < 30 ? this.var1 + (step * step - this.var1) / this.mids.length : this.var1 * 0.98 + step * step * 0.02;
    this.mids.push(t.mid);
    this.fast = this.mids.length === 1 ? t.mid : this.fast + (t.mid - this.fast) * (2 / 6);
    this.slow = this.mids.length === 1 ? t.mid : this.slow + (t.mid - this.slow) * (2 / 31);
    this.flowNet = this.flowNet * 0.88 + (t.buyVolume - t.sellVolume) * 0.12;
    this.flowAll = this.flowAll * 0.88 + (t.buyVolume + t.sellVolume) * 0.12;

    const n = this.mids.length;
    const then = this.mids[n - 1 - HORIZON];
    if (then !== undefined) {
      const r = t.mid / then - 1;
      // В этот момент модель ещё не видела нового признака: ответ приходит только к старому.
      for (const m of this.models.values()) m.learn(m.x[m.x.length - HORIZON] as number, r);
    }
    const x = this.features(t);
    for (const [id, m] of this.models) m.push(x[id]);
    if (n > KEEP + 500) {
      this.mids.splice(0, 500);
      for (const m of this.models.values()) {
        m.x.splice(0, 500);
        m.f.splice(0, 500);
      }
    }
  }

  /** Прогноз модели на ближайшие HORIZON секунд, доля. */
  forecast(id: ModelId): number {
    return this.models.get(id)?.f.at(-1) ?? 0;
  }

  feature(id: ModelId): number {
    return this.models.get(id)?.x.at(-1) ?? 0;
  }

  /** Насколько прогноз силён против обычной тряски, −1…1. */
  conviction(id: ModelId): number {
    return clamp(this.forecast(id) / (this.sigma * Math.sqrt(HORIZON) * 0.25), 1);
  }

  /** Прогнозы и то, что случилось потом, за последние SCORE секунд. */
  pairs(id: ModelId, last = SCORE): { f: number[]; r: number[] } {
    const m = this.models.get(id) as Model;
    const end = this.mids.length - HORIZON;
    const from = Math.max(0, end - last);
    const f = m.f.slice(from, end);
    return { f, r: f.map((_, i) => (this.mids[from + i + HORIZON] as number) / (this.mids[from + i] as number) - 1) };
  }

  score(id: ModelId): Score {
    const { f, r } = this.pairs(id);
    return score(f, r);
  }

  raw(id: ModelId): readonly number[] {
    return (this.models.get(id) as Model).x;
  }
}

export interface BacktestSpec {
  readonly model: ModelId;
  /** Порог входа: во сколько раз прогноз должен превысить обычный прогноз модели. */
  readonly threshold: number;
  /** Сколько секунд держать позицию. */
  readonly hold: number;
}

export interface Backtest extends BacktestSpec {
  /** Прибыль нарастающим итогом, тики на лот: до издержек и после. Начинается с отложенного отрезка. */
  readonly gross: readonly number[];
  readonly net: readonly number[];
  readonly seconds: number;
  readonly trades: number;
  readonly wins: number;
  readonly drawdown: number;
  /** Доход к риску на одну сделку, после издержек. */
  readonly tstat: number;
  /** Издержки сделки туда и обратно, тики. */
  readonly cost: number;
}

/**
 * Проверка на истории. Первые 60 % записи учат β, торговля идёт только на оставшихся 40 %:
 * модель не видит данных, на которых её оценивают.
 */
export function backtest(s: Signals, o: BacktestSpec, cost: number): Backtest {
  const x = s.raw(o.model);
  const { mids } = s;
  const cut = Math.floor(mids.length * 0.6);
  let xx = 0;
  let xy = 0;
  for (let i = 0; i + HORIZON < cut; i++) {
    const v = x[i] as number;
    xx += v * v;
    xy += v * ((mids[i + HORIZON] as number) / (mids[i] as number) - 1);
  }
  const beta = xx > 0 ? xy / (xx + 4) : 0;
  const usual = Math.abs(beta) * Math.sqrt(xx / Math.max(1, cut));
  const gross: number[] = [0];
  const net: number[] = [0];
  let g = 0;
  let paid = 0;
  let side = 0;
  let until = 0;
  let entry = 0;
  let trades = 0;
  const results: number[] = [];
  let peak = 0;
  let drawdown = 0;
  const last = mids.length - 1;
  for (let i = cut; i < last; i++) {
    const f = beta * (x[i] as number);
    if (side !== 0 && i >= until) {
      results.push(side * ((mids[i] as number) - entry) - cost);
      side = 0;
    }
    if (side === 0 && usual > 0 && Math.abs(f) > usual * o.threshold && i + o.hold <= last) {
      side = Math.sign(f);
      entry = mids[i] as number;
      until = i + o.hold;
      trades++;
      paid += cost;
    }
    g += side * ((mids[i + 1] as number) - (mids[i] as number));
    gross.push(g);
    net.push(g - paid);
    peak = Math.max(peak, g - paid);
    drawdown = Math.max(drawdown, peak - (g - paid));
  }
  if (side !== 0) results.push(side * ((mids[last] as number) - entry) - cost);
  const mean = results.reduce((a, b) => a + b, 0) / Math.max(1, results.length);
  const sd = Math.sqrt(results.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, results.length - 1));
  return { ...o, gross, net, seconds: last - cut, trades, wins: results.filter((v) => v > 0).length, drawdown, tstat: sd > 0 ? (mean / sd) * Math.sqrt(results.length) : 0, cost };
}
