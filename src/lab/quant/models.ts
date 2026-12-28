import { cash, num, pct, short } from '../../ui/format';
import { look } from '../../ui/theme';
import type { Market } from '../../ui/market';
import type { LabStore } from '../data';
import { ar1, bidOffset, blackScholes, bootstrap, correlation, garch, garchAhead, type Greeks, holdings, logReturns, moments, quantile, rankOf, rollingVol, smileRow, trendEdge, wave, withoutMarket } from './maths';

export type QuantId =
  | 'smile' | 'cone' | 'garch' | 'spectrum'
  | 'call' | 'delta' | 'gamma' | 'vega' | 'theta'
  | 'mc' | 'var' | 'kelly' | 'corr'
  | 'ou' | 'trend' | 'quotes' | 'exec';

export type Ramp = 'heat' | 'ice' | 'rose' | 'moss' | 'split';
type Tick = readonly [at: number, text: string];

/** Линия поверх поверхности: точки в клетках сетки и значение. */
export interface Track {
  readonly pts: readonly (readonly [i: number, j: number, v: number])[];
  readonly bold: boolean;
}
export interface Result {
  readonly z: Float32Array;
  /** Подписи столбца i и строки j для подсказки. */
  readonly x: (i: number) => string;
  readonly y: (j: number) => string;
  readonly xt: readonly Tick[];
  readonly yt: readonly Tick[];
  readonly show: (v: number) => string;
  readonly params: readonly (readonly [string, string])[];
  readonly tracks?: readonly Track[];
}
export interface Input {
  readonly market: Market;
  readonly store: LabStore;
  /** Цены закрытия, $, самые свежие в конце. */
  readonly close: Float64Array;
  readonly r: Float64Array;
  readonly real: boolean;
  /** Длина в барах словами. */
  readonly span: (n: number) => string;
  /** Баров в единице, к которой приведена волатильность: минута или свеча. */
  readonly unit: number;
}

export interface QuantModel {
  readonly id: QuantId;
  readonly name: string;
  readonly about: string;
  readonly formula: string;
  readonly ramp: Ramp;
  readonly names: readonly [x: string, y: string, z: string];
  readonly cols: number;
  readonly rows: number;
  /** Высоту мерить от самого низкого места, а не от нуля. */
  readonly fit?: boolean;
  /** Сколько баров истории нужно. */
  readonly bars: number;
  /** Нужны боты или стакан: в реальной истории их нет. */
  readonly live?: string;
  /** Новые данные рынка: для моделей со своей памятью. */
  readonly make: () => (q: Input) => Result | string;
}

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
const at = (from: number, to: number, i: number, n: number): number => from + ((to - from) * i) / (n - 1);
const geo = (from: number, to: number, i: number, n: number): number => from * (to / from) ** (i / (n - 1));
/** Место значения на геометрической сетке. */
const place = (from: number, to: number, n: number, v: number): number => ((n - 1) * Math.log(v / from)) / Math.log(to / from);
/** Сколько акций в лоте движка: в «Боге» тысяча. */
const lotOf = (q: { market: Market }): number => Math.max(1, 1 / q.market.fmt.scale.qty);
const usd = (v: number, d = 2, sign = false): string => `${num(v, d, sign)} $`;
const bps = (v: number, sign = true): string => `${num(v * 1e4, 1, sign)} б. п.`;
const fill = (cols: number, rows: number, f: (i: number, j: number) => number): Float32Array => {
  const z = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) z[j * cols + i] = f(i, j);
  return z;
};
const spans = (q: Input, from: number, to: number, n: number, list: readonly number[]): Tick[] => list.filter((v) => v >= from && v <= to).map((v) => [place(from, to, n, v), q.span(v)]);
const vol = (q: Input): string => (q.real ? 'Волатильность за свечу' : 'Волатильность за минуту');
const last = <T extends { at(i: number): number | undefined }>(a: T): number => a.at(-1) ?? 0;

// ---------- опционы ----------

const OPT_COLS = 57;
const OPT_ROWS = 41;
const T0 = 5;
const T1 = 300;

/** Пять поверхностей одной формулы: цена колла и её чувствительности. */
function option(id: QuantId, name: string, about: string, formula: string, ramp: Ramp, z: string, pick: (g: Greeks) => number, show: (v: number) => string): QuantModel {
  return {
    id,
    name,
    about,
    formula,
    ramp,
    names: ['Цена акции', 'До исполнения', z],
    cols: OPT_COLS,
    rows: OPT_ROWS,
    bars: 60,
    make: () => (q) => {
      const { sd } = moments(q.r.subarray(-600));
      if (sd === 0) return 'Цена стоит на месте, волатильность нулевая. Формуле не с чем работать.';
      const s = last(q.close);
      // Страйк — цена минуту назад: видно, как рынок уезжает от него.
      const k = Math.round((q.close.at(-61) ?? s) * 100) / 100;
      const half = Math.max(k * sd * Math.sqrt(T1) * 1.8, Math.abs(s - k) * 1.15);
      const px = (i: number): number => at(k - half, k + half, i, OPT_COLS);
      const tau = (j: number): number => geo(T0, T1, j, OPT_ROWS);
      const val = (p: number, j: number): number => pick(blackScholes(p, k, sd, tau(j)));
      const now = ((s - k + half) / (2 * half)) * (OPT_COLS - 1);
      const g = blackScholes(s, k, sd, 60);
      return {
        z: fill(OPT_COLS, OPT_ROWS, (i, j) => val(px(i), j)),
        x: (i) => usd(px(i)),
        y: (j) => q.span(Math.round(tau(j))),
        xt: [0, 14, 28, 42, 56].map((i) => [i, usd(px(i))]),
        yt: spans(q, T0, T1, OPT_ROWS, [5, 15, 60, 300]),
        show,
        params: [
          ['Цена акции S', usd(s)],
          ['Страйк K', usd(k)],
          [q.real ? 'σ за свечу' : 'σ за минуту', pct(sd * Math.sqrt(q.unit), 2, false)],
          [`Сейчас, срок ${q.span(60)}`, show(pick(g))],
        ],
        tracks: [{ bold: true, pts: range(OPT_ROWS).map((j) => [now, j, val(s, j)] as const) }],
      };
    },
  };
}

const SMILE_COLS = 49;
const SMILE_ROWS = 25;
const CONE_COLS = 40;
const CONE_ROWS = 41;
const GARCH_COLS = 121;
const GARCH_ROWS = 41;
const MC_COLS = 61;
const MC_ROWS = 73;
const MC_PATHS = 2400;
const CELL = 7;
const CORR = 14;

export const QUANT_MODELS: readonly QuantModel[] = [
  {
    id: 'smile',
    name: 'Улыбка волатильности',
    about: 'Поверхность подразумеваемой волатильности. Берём настоящие рывки цены, считаем честную цену опциона на каждый страйк и срок и спрашиваем формулу Блэка и Шоулза, какая волатильность даёт такую цену. Края подняты, потому что рынок прыгает чаще, чем думает формула.',
    formula: 'σ(K, T): C(K, T) = S·N(d₁) − K·N(d₂)',
    ramp: 'heat',
    names: ['Страйк, в σ√T от цены', 'Срок опциона', 'Подразумеваемая σ'],
    cols: SMILE_COLS,
    rows: SMILE_ROWS,
    fit: true,
    bars: 120,
    make: () => (q) => {
      const r = q.r.subarray(-900);
      const { sd, kurt } = moments(r);
      if (sd === 0) return 'Цена стоит на месте: волатильности нет.';
      const m = range(SMILE_COLS).map((i) => at(-2.4, 2.4, i, SMILE_COLS));
      const T = range(SMILE_ROWS).map((j) => Math.round(geo(T0, T1, j, SMILE_ROWS)));
      const rows = T.map((n) => smileRow(r, n, m));
      const k = Math.sqrt(q.unit);
      const mid = (SMILE_COLS - 1) / 2;
      const show = (v: number): string => pct(v, 2, false);
      return {
        z: fill(SMILE_COLS, SMILE_ROWS, (i, j) => rows[j]![i]! * k),
        x: (i) => (Math.abs(m[i]!) < 0.05 ? 'страйк у цены' : `страйк ${num(m[i]!, 1, true)} σ√T`),
        y: (j) => q.span(T[j]!),
        xt: [-2, -1, 0, 1, 2].map((v) => [((v + 2.4) / 4.8) * (SMILE_COLS - 1), v === 0 ? 'у цены' : `${num(v, 0, true)}σ`]),
        yt: spans(q, T0, T1, SMILE_ROWS, [5, 15, 60, 300]),
        show,
        params: [
          [vol(q), show(sd * k)],
          ['Хвосты, эксцесс', num(kurt, 1)],
          ['Срок 5, у цены', show(rows[0]![mid]! * k)],
          ['Срок 5, край −2σ', show(rows[0]![4]! * k)],
        ],
      };
    },
  },
  {
    id: 'cone',
    name: 'Конус волатильности',
    about: 'Насколько необычен сегодняшний размах. Для каждого окна поверхность показывает весь набор волатильностей этого рынка, от самой тихой до самой бурной. Яркая линия отмечает, где рынок стоит сейчас.',
    formula: 'σ(w) = √( Σ r² / w )',
    ramp: 'heat',
    names: ['Окно измерения', 'Было тише', 'Волатильность'],
    cols: CONE_COLS,
    rows: CONE_ROWS,
    bars: 120,
    make: () => (q) => {
      const r = q.r.subarray(-1500);
      const top = Math.max(30, Math.min(300, Math.floor(r.length / 4)));
      const w = range(CONE_COLS).map((i) => Math.max(2, Math.round(geo(5, top, i, CONE_COLS))));
      const sets = w.map((n) => rollingVol(r, n));
      const k = Math.sqrt(q.unit);
      const show = (v: number): string => pct(v, 2, false);
      const rank = sets.map((s) => rankOf(s.sorted, s.last));
      const one = sets.length >> 1;
      return {
        z: fill(CONE_COLS, CONE_ROWS, (i, j) => quantile(sets[i]!.sorted, j / (CONE_ROWS - 1)) * k),
        x: (i) => `окно ${q.span(w[i]!)}`,
        y: (j) => `${pct(j / (CONE_ROWS - 1), 0, false)} времени`,
        xt: spans(q, 5, top, CONE_COLS, [5, 15, 30, 60, 120, 300]),
        yt: [0, 10, 20, 30, 40].map((j) => [j, pct(j / 40, 0, false)]),
        show,
        params: [
          [`Сейчас, окно ${q.span(w[one]!)}`, show(sets[one]!.last * k)],
          ['Тише было', `${pct(rank[one]!, 0, false)} времени`],
          ['Обычно', show(quantile(sets[one]!.sorted, 0.5) * k)],
        ],
        tracks: [{ bold: true, pts: sets.map((s, i) => [i, rank[i]! * (CONE_ROWS - 1), s.last * k] as const) }],
      };
    },
  },
  {
    id: 'garch',
    name: 'Прогноз GARCH',
    about: 'Рывки ходят стаями: после большого движения ждут ещё одно. Модель каждую секунду предсказывала волатильность на две минуты вперёд. Гребни показывают, как страх вспыхивал и как быстро должен был остыть.',
    formula: 'σ²(t+1) = ω + α·r² + β·σ²(t)',
    ramp: 'rose',
    names: ['Когда делали прогноз', 'На сколько вперёд', 'Ожидаемая σ'],
    cols: GARCH_COLS,
    rows: GARCH_ROWS,
    bars: 150,
    make: () => (q) => {
      const r = q.r.subarray(-900);
      if (moments(r).sd === 0) return 'Цена стоит на месте: предсказывать нечего.';
      const g = garch(r);
      const n = r.length;
      const k = Math.sqrt(q.unit);
      const h = (j: number): number => Math.round(geo(1, 120, j, GARCH_ROWS));
      const now = g.next[n - 1]!;
      const half = Math.log(0.5) / Math.log(g.alpha + g.beta);
      const show = (v: number): string => pct(v, 2, false);
      return {
        z: fill(GARCH_COLS, GARCH_ROWS, (i, j) => garchAhead(g, g.next[n - GARCH_COLS + i]!, h(j)) * k),
        x: (i) => (i === GARCH_COLS - 1 ? 'прогноз сейчас' : `прогноз ${q.span(GARCH_COLS - 1 - i)} назад`),
        y: (j) => `на ${q.span(h(j))} вперёд`,
        xt: [0, 40, 80, 120].map((i) => [i, i === 120 ? 'сейчас' : `−${q.span(120 - i)}`]),
        yt: spans(q, 1, 120, GARCH_ROWS, [1, 5, 15, 60, 120]),
        show,
        params: [
          ['α, память о рывке', num(g.alpha, 2)],
          ['β, инерция', num(g.beta, 2)],
          ['Долгая σ', show(Math.sqrt(g.base) * k)],
          ['σ на следующий шаг', show(Math.sqrt(now) * k)],
          ['Остывает вдвое за', q.span(Math.max(1, Math.round(half)))],
        ],
      };
    },
  },
  {
    id: 'spectrum',
    name: 'Спектр цены',
    about: 'Преобразование Фурье ищет в шуме ритм. Каждая полоса это волна своей длины, высота показывает её силу в тот момент. Ровное поле значит, что ритма нет и угадывать нечего. Хребет выдаёт робота, который торгует по расписанию.',
    formula: 'X(f) = Σ r(t)·e^(−2πi·f·t)',
    ramp: 'ice',
    names: ['Время', 'Длина волны', 'Сила волны'],
    cols: 81,
    rows: 41,
    bars: 150,
    make: () => (q) => {
      const win = 64;
      const step = Math.max(1, Math.min(4, Math.floor((q.r.length - win) / 80)));
      const from = q.r.length - win - 80 * step;
      const p = range(41).map((j) => geo(2, 48, j, 41));
      const z = fill(81, 41, (i, j) => (from + i * step < 0 ? NaN : wave(q.r, from + i * step, win, p[j]!)));
      let best = 0;
      for (let j = 0; j < 41; j++) if (z[j * 81 + 80]! > z[best * 81 + 80]!) best = j;
      const show = (v: number): string => bps(v, false);
      const ago = (i: number): number => (80 - i) * step;
      return {
        z,
        x: (i) => (i === 80 ? 'сейчас' : `${q.span(ago(i))} назад`),
        y: (j) => `волна ${num(p[j]!, 1)} ${q.real ? 'св.' : 'с'}`,
        xt: [0, 27, 54, 80].map((i) => [i, i === 80 ? 'сейчас' : `−${q.span(ago(i))}`]),
        yt: spans(q, 2, 48, 41, [2, 5, 10, 20, 40]),
        show,
        params: [
          ['Окно', q.span(win)],
          ['Самая сильная волна', `${num(p[best]!, 1)} ${q.real ? 'св.' : 'с'}`],
          ['Её размах', show(z[best * 81 + 80]!)],
        ],
      };
    },
  },
  option('call', 'Цена опциона', 'Формула Блэка и Шоулза: сколько стоит право купить Аврору по страйку. Близко к сроку поверхность ломается углом, а с запасом времени становится гладкой: у цены ещё есть время уйти. Опционов на этой бирже нет, но так их оценил бы квант.', 'C = S·N(d₁) − K·N(d₂)', 'ice', 'Цена опциона', (g) => g.price, (v) => usd(v)),
  option('delta', 'Дельта', 'Сколько акций держать против одного опциона, чтобы не зависеть от цены. У самого срока это обрыв от нуля до единицы: опцион либо сгорит, либо превратится в акцию.', 'Δ = N(d₁)', 'moss', 'Дельта', (g) => g.delta, (v) => num(v, 2)),
  option('gamma', 'Гамма', 'Как быстро меняется дельта. Пик над страйком перед самым сроком это место, где страховка требует покупать и продавать без остановки. На нём взрываются фонды.', 'Γ = φ(d₁) / (S·σ·√T)', 'rose', 'Гамма', (g) => g.gamma, (v) => num(v, 2)),
  option('vega', 'Вега', 'Сколько опцион прибавит, если волатильность вырастет на сотую долю процента. Чем дольше срок, тем важнее угадать страх рынка, а не его направление.', 'ν = S·φ(d₁)·√T', 'heat', 'Вега на 1 б. п. σ', (g) => g.vega / 1e4, (v) => usd(v, 4)),
  option('theta', 'Тета', 'Цена времени: сколько опцион теряет каждую секунду, даже если рынок стоит. Яма над страйком у самого срока показывает, где время стоит дороже всего.', 'Θ = −S·φ(d₁)·σ / (2√T)', 'split', 'Потеря за шаг', (g) => g.theta, (v) => usd(v, 4, true)),
  {
    id: 'mc',
    name: 'Монте-Карло',
    about: 'Две тысячи четыреста возможных будущих. Каждый путь собран из настоящих движений этого рынка в случайном порядке. Хребет стоит там, куда цена придёт вероятнее всего, а линии это отдельные судьбы.',
    formula: 'S(T) = S·exp( Σ rᵢ ),  rᵢ из истории',
    ramp: 'ice',
    names: ['Сколько прошло', 'Цена', 'Вероятность'],
    cols: MC_COLS,
    rows: MC_ROWS,
    bars: 90,
    make: () => (q) => {
      const r = q.r.subarray(-900);
      const { sd } = moments(r);
      if (sd === 0) return 'Цена стоит на месте: все будущие одинаковы.';
      const s = last(q.close);
      const steps = 120;
      const sims = bootstrap(r, MC_PATHS, steps, 'лаборатория');
      const top = sd * Math.sqrt(steps) * 3;
      const t = (i: number): number => 12 + Math.round((i * (steps - 12)) / (MC_COLS - 1));
      const row = (x: number): number => ((x + top) / (2 * top)) * (MC_ROWS - 1);
      const z = new Float32Array(MC_COLS * MC_ROWS);
      const cell = (2 * top) / (MC_ROWS - 1);
      let above = 0;
      const ends = new Float64Array(MC_PATHS);
      for (let p = 0; p < MC_PATHS; p++) {
        const end = sims[p * steps + steps - 1]!;
        ends[p] = end;
        if (end > 0.005) above++;
        for (let i = 0; i < MC_COLS; i++) {
          const j = Math.round(row(sims[p * steps + t(i) - 1]!));
          // Сглаживание: путь засчитан соседним полосам по колоколу.
          for (let d = -4; d <= 4; d++) if (j + d >= 0 && j + d < MC_ROWS) z[(j + d) * MC_COLS + i]! += Math.exp(-d * d / 5.4) / 4.12 / MC_PATHS;
        }
      }
      ends.sort();
      const price = (x: number): number => s * Math.exp(x);
      const val = (i: number, j: number): number => z[Math.max(0, Math.min(MC_ROWS - 1, Math.round(j))) * MC_COLS + i]!;
      return {
        z,
        x: (i) => `через ${q.span(t(i))}`,
        y: (j) => `полоса у ${usd(price(-top + j * cell))}`,
        xt: [12, 30, 60, 90, 120].map((v) => [((v - 12) / (steps - 12)) * (MC_COLS - 1), q.span(v)]),
        yt: [0, 18, 36, 54, 72].map((j) => [j, usd(price(-top + j * cell))]),
        show: (v) => pct(v, 1, false),
        params: [
          ['Путей', num(MC_PATHS)],
          ['Цена сейчас', usd(s)],
          [`Через ${q.span(steps)}, 5 % худших`, `ниже ${usd(price(quantile(ends, 0.05)))}`],
          ['5 % лучших', `выше ${usd(price(quantile(ends, 0.95)))}`],
          ['Вырастет больше чем на 0,5 %', pct(above / MC_PATHS, 0, false)],
        ],
        tracks: range(14).map((p) => ({
          bold: false,
          pts: range(MC_COLS).flatMap((i) => {
            const j = row(sims[p * 7 * steps + t(i) - 1]!);
            return j < 0 || j > MC_ROWS - 1 ? [] : [[i, j, val(i, j)] as const];
          }),
        })),
      };
    },
  },
  {
    id: 'var',
    name: 'Риск VaR',
    about: 'Сколько можно потерять. Выбери срок и уверенность, и поверхность покажет убыток, который за это время превышали только в редких случаях. Считается по настоящим падениям этого рынка, без красивой теории.',
    formula: 'P( убыток > VaR ) = 1 − α',
    ramp: 'rose',
    names: ['Сколько держим акции', 'Уверенность α', 'Убыток'],
    cols: 41,
    rows: 41,
    bars: 180,
    make: () => (q) => {
      const p = q.close.subarray(-1500);
      const top = Math.max(30, Math.min(300, Math.floor(p.length / 4)));
      const h = range(41).map((i) => Math.max(1, Math.round(geo(3, top, i, 41))));
      const sets = h.map((n) => {
        const out = new Float64Array(p.length - n);
        for (let i = 0; i < out.length; i++) out[i] = 1 - p[i + n]! / p[i]!;
        return out.sort();
      });
      const a = (j: number): number => 0.8 + (0.195 * j) / 40;
      const one = h.findIndex((n) => n >= Math.min(60, top));
      const show = (v: number): string => pct(v, 2, false);
      const tail = sets[one]!.subarray(Math.floor(sets[one]!.length * 0.95));
      return {
        z: fill(41, 41, (i, j) => Math.max(0, quantile(sets[i]!, a(j)))),
        x: (i) => `держим ${q.span(h[i]!)}`,
        y: (j) => `уверенность ${pct(a(j), 1, false)}`,
        xt: spans(q, 3, top, 41, [3, 10, 30, 60, 120, 300]),
        yt: [0.8, 0.85, 0.9, 0.95, 0.99].map((v) => [((v - 0.8) / 0.195) * 40, pct(v, 0, false)]),
        show,
        params: [
          [`VaR 95 %, ${q.span(h[one]!)}`, show(Math.max(0, quantile(sets[one]!, 0.95)))],
          [`VaR 99 %, ${q.span(h[one]!)}`, show(Math.max(0, quantile(sets[one]!, 0.99)))],
          ['Средний убыток в худших 5 %', show(moments(tail).mean)],
          ['Наблюдений', num(sets[one]!.length)],
        ],
      };
    },
  },
  {
    id: 'kelly',
    name: 'Критерий Келли',
    about: 'Сколько ставить, чтобы капитал рос быстрее всего. Гребень это лучшая ставка. Чуть больше, и рост падает, вдвое больше, и ты разоришься даже на верной идее. Перевес взят из последних пяти минут рынка.',
    formula: 'g(f) = f·μ − f²·σ² / 2,  f* = μ / σ²',
    ramp: 'split',
    names: ['Ставка, в долях от лучшей', 'Ошибка в σ', 'Рост капитала'],
    cols: 49,
    rows: 41,
    bars: 90,
    make: () => (q) => {
      const { mean, sd } = moments(q.r.subarray(-300));
      const mu = Math.abs(mean) * q.unit;
      const v = sd * sd * q.unit;
      if (v === 0 || mu === 0) return 'У рынка сейчас нет направления: лучшая ставка равна нулю.';
      const best = mu / v;
      const f = (i: number): number => at(0, 2.6, i, 49);
      const m = (j: number): number => at(0.6, 1.6, j, 41);
      const g = (x: number, y: number): number => x * best * mu - (x * best) ** 2 * v * y * y * 0.5;
      return {
        z: fill(49, 41, (i, j) => g(f(i), m(j))),
        x: (i) => `ставка ${num(f(i), 2)} от лучшей`,
        y: (j) => `σ в ${num(m(j), 2)} раза от оценки`,
        xt: [0, 0.5, 1, 1.5, 2, 2.5].map((x) => [(x / 2.6) * 48, num(x, 1)]),
        yt: [0.6, 0.8, 1, 1.2, 1.4, 1.6].map((y) => [(y - 0.6) * 40, `×${num(y, 1)}`]),
        show: (x) => pct(x, 3),
        params: [
          [q.real ? 'Перевес μ за свечу' : 'Перевес μ за минуту', pct(mu, 3, false)],
          [vol(q), pct(Math.sqrt(v), 2, false)],
          ['Лучшее плечо f*', `×${num(best, 1)}`],
          ['Рост с ним', pct(g(1, 1), 3)],
          ['Направление', mean > 0 ? 'вверх' : 'вниз'],
        ],
        tracks: [{ bold: true, pts: range(41).filter((j) => 1 / m(j) ** 2 <= 2.6).map((j) => [(1 / m(j) ** 2 / 2.6) * 48, j, g(1 / m(j) ** 2, m(j))] as const) }],
      };
    },
  },
  {
    id: 'corr',
    name: 'Матрица корреляций',
    about: 'Кто зарабатывает и теряет вместе. Акции есть у всех, поэтому общее движение цены вычтено: осталось только то, что стратегия делает сама. Столб вверх: две стратегии ходят парой, и держать обе значит удвоить риск. Яма: когда одна теряет, другая зарабатывает, это и есть настоящая диверсификация.',
    formula: 'ρ(a, b) = cov(a, b) / (σ(a)·σ(b))',
    ramp: 'split',
    names: ['Стратегия', 'Стратегия', 'Корреляция'],
    cols: CORR * CELL,
    rows: CORR * CELL,
    bars: 0,
    live: 'В истории биржи не записано, кто торговал, поэтому сравнить стратегии нельзя.',
    make: () => (q) => {
      const hist = q.store.rets;
      const len = Math.max(0, ...[...hist.values()].map((h) => h.length));
      if (len < 15) return `Записываем доходности стратегий: ${pct(len / 15, 0, false)}.`;
      const list = [...q.store.strategies]
        .filter((s) => s.trades > 0 && hist.get(s.strategyId)?.length === len)
        .sort((a, b) => b.trades - a.trades)
        .slice(0, CORR)
        .map((s) => ({ name: (s.strategyId === 'player' ? 'Ты' : look(s.strategyId).name), d: (hist.get(s.strategyId) ?? []).slice(1).map((v, i) => v - hist.get(s.strategyId)![i]!) }));
      const n = list.length;
      if (n < 3) return 'Стратегии ещё не начали торговать.';
      const own = withoutMarket(list.map((s) => s.d));
      const m = own.map((a) => own.map((b) => correlation(a, b)));
      let hi = [0, 1, -2];
      let lo = [0, 1, 2];
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < a; b++) {
          const v = m[a]![b]!;
          if (v > hi[2]!) hi = [a, b, v];
          if (v < lo[2]!) lo = [a, b, v];
        }
      }
      const who = (k: number): string => list[Math.floor(k / CELL)]?.name ?? '';
      const pair = (p: number[]): string => `${list[p[0]!]!.name} и ${list[p[1]!]!.name}, ${num(p[2]!, 2)}`;
      return {
        z: fill(CORR * CELL, CORR * CELL, (i, j) => (i % CELL === CELL - 1 || j % CELL === CELL - 1 ? 0 : (m[Math.floor(i / CELL)]?.[Math.floor(j / CELL)] ?? NaN))),
        x: who,
        y: who,
        xt: list.map((s, k) => [k * CELL + CELL / 2 - 0.5, s.name]),
        yt: list.map((s, k) => [k * CELL + CELL / 2 - 0.5, s.name]),
        show: (v) => num(v, 2, true),
        params: [
          ['Стратегий', num(n)],
          ['Измерений', num(len - 1)],
          ['Ходят вместе', pair(hi)],
          ['Ходят порознь', pair(lo)],
        ],
      };
    },
  },
  {
    id: 'ou',
    name: 'Возврат к среднему',
    about: 'Модель Орнштейна и Уленбека: цена привязана к средней пружиной. Поверхность говорит, на сколько цена должна вернуться за выбранное время. Чем круче склон, тем быстрее зарабатывает фирма, которая ставит на возврат.',
    formula: 'E[Δx] = −x·(1 − e^(−θ·h))',
    ramp: 'split',
    names: ['Отклонение от средней', 'Сколько ждать', 'Ожидаемый ход'],
    cols: 49,
    rows: 41,
    bars: 150,
    make: () => (q) => {
      const w = 60;
      const p = q.close.subarray(-900);
      const x = new Float64Array(p.length - w + 1);
      let s = 0;
      for (let i = 0; i < p.length; i++) {
        s += p[i]!;
        if (i >= w) s -= p[i - w]!;
        if (i >= w - 1) x[i - w + 1] = Math.log(p[i]! / (s / w));
      }
      const b = Math.min(0.9999, ar1(x));
      const { sd } = moments(x);
      if (sd === 0 || b <= 0) return 'Цена не отходит от средней: пружина не натянута.';
      const half = Math.log(0.5) / Math.log(b);
      const dev = (i: number): number => at(-3, 3, i, 49);
      const h = (j: number): number => geo(1, 120, j, 41);
      const f = (d: number, t: number): number => -d * sd * (1 - b ** t);
      const now = last(x) / sd;
      return {
        z: fill(49, 41, (i, j) => f(dev(i), h(j))),
        x: (i) => `цена ${dev(i) >= 0 ? 'выше' : 'ниже'} средней на ${bps(Math.abs(dev(i) * sd), false)}`,
        y: (j) => `через ${q.span(Math.round(h(j)))}`,
        xt: [-3, -2, -1, 0, 1, 2, 3].map((v) => [((v + 3) / 6) * 48, v === 0 ? 'средняя' : `${num(v, 0, true)}σ`]),
        yt: spans(q, 1, 120, 41, [1, 5, 15, 60, 120]),
        show: (v) => bps(v),
        params: [
          ['θ, сила пружины', num(-Math.log(b), 3)],
          ['Половина пути за', q.span(Math.max(1, Math.round(half)))],
          ['Сейчас от средней', bps(last(x))],
          [`Ждём за ${q.span(30)}`, bps(f(now, 30))],
        ],
        ...(Math.abs(now) <= 3 ? { tracks: [{ bold: true, pts: range(41).map((j) => [((now + 3) / 6) * 48, j, f(now, h(j))] as const) }] } : {}),
      };
    },
  },
  {
    id: 'trend',
    name: 'Сила тренда',
    about: 'Проверка простейшей стратегии на истории: цена росла, покупаем, падала, продаём. Каждая точка это свой срок памяти и свой срок сделки. Холмы дают прибыль, ямы убыток. Одинокий пик почти всегда случайность, широкий холм похож на правду.',
    formula: 'E[ sign(r прошлый) · r будущий ]',
    ramp: 'split',
    names: ['Память о прошлом', 'Сколько держим', 'Прибыль на сделку'],
    cols: 33,
    rows: 33,
    bars: 240,
    make: () => (q) => {
      const p = Float64Array.from(q.close.subarray(-1200), Math.log);
      const n = range(33).map((i) => geo(1, 60, i, 33));
      const len = n.map((v) => Math.max(1, Math.round(v)));
      const z = fill(33, 33, (i, j) => trendEdge(p, len[i]!, len[j]!));
      let best = 0;
      for (let i = 0; i < z.length; i++) if (z[i]! > z[best]!) best = i;
      const f = q.market.frame;
      const cost = f ? (f.takerPpm / 1e6) * 2 + (f.bid !== null && f.ask !== null ? f.ask / f.bid - 1 : 0) : 0;
      return {
        z,
        x: (i) => `помним ${q.span(len[i]!)}`,
        y: (j) => `держим ${q.span(len[j]!)}`,
        xt: spans(q, 1, 60, 33, [1, 3, 10, 30, 60]),
        yt: spans(q, 1, 60, 33, [1, 3, 10, 30, 60]),
        show: (v) => bps(v),
        params: [
          ['Лучшая память', q.span(len[best % 33]!)],
          ['Лучший срок', q.span(len[Math.floor(best / 33)]!)],
          ['Прибыль до издержек', bps(z[best]!)],
          ['Издержки сделки', bps(cost, false)],
          ['После издержек', bps(z[best]! - cost)],
        ],
      };
    },
  },
  {
    id: 'quotes',
    name: 'Котировки маркет-мейкера',
    about: 'Модель Авелланеды и Стоикова: где ставить покупку, если на руках уже есть акции. Набрал лишнего, отходи от цены. Продал лишнее, подходи вплотную или даже плати за спешку. К концу дня наклон исчезает.',
    formula: 'δ = γσ²τ/2 + ln(1 + γ/k)/γ + q·γσ²τ',
    ramp: 'split',
    names: ['Акций на руках', 'До конца торгов', 'Отступ покупки от цены'],
    cols: 41,
    rows: 41,
    bars: 90,
    make: () => (q) => {
      const n = Math.min(600, q.market.bars.length);
      const bars = q.market.bars.slice(-n);
      // Частота исполнения падает как e^(−k·δ): k из того, как далеко цена отходит от открытия бара.
      const reach = bars.reduce((s, b) => s + (b.high - b.open) + (b.open - b.low), 0) / (2 * n) / q.market.fmt.scale.price;
      const sigma = moments(q.r.subarray(-600)).sd * last(q.close);
      if (reach <= 0 || sigma === 0) return 'Цена стоит на месте: котировать можно вплотную.';
      const k = 1 / reach;
      const horizon = 300;
      // Осторожность такая, чтобы полная позиция сдвигала цену на один обычный пятиминутный ход.
      const gamma = 1 / (10 * sigma * Math.sqrt(horizon));
      const pos = (i: number): number => at(-10, 10, i, 41);
      const tau = (j: number): number => (horizon * j) / 40;
      const f = (x: number, t: number): number => bidOffset(x, t, sigma, gamma, k);
      return {
        z: fill(41, 41, (i, j) => f(pos(i), tau(j))),
        x: (i) => `на руках ${short(pos(i) * 100 * lotOf(q), true)} акций`,
        y: (j) => `осталось ${j === 0 ? 'нисколько' : q.span(Math.round(tau(j)))}`,
        xt: [-10, -5, 0, 5, 10].map((v) => [(v + 10) * 2, short(v * 100 * lotOf(q), true)]),
        yt: [0, 10, 20, 30, 40].map((j) => [j, j === 0 ? 'конец' : q.span(Math.round(tau(j)))]),
        show: (v) => usd(v, 3, true),
        params: [
          ['σ, $ за √бар', num(sigma, 3)],
          ['k, спад исполнения', num(k, 1)],
          ['γ, осторожность', num(gamma, 3)],
          ['Отступ без позиции', usd(f(0, horizon), 3)],
          [`Если на руках ${short(500 * lotOf(q))}`, usd(f(5, horizon), 3)],
        ],
      };
    },
  },
  {
    id: 'exec',
    name: 'Как продать пакет',
    about: 'Модель Алмгрена и Крисса: как распродать крупный пакет за минуту. Продашь сразу, обвалишь цену сам. Будешь тянуть, рынок уйдёт. Чем больше страх риска, тем круче обрыв в начале. Цена спешки измерена по настоящему стакану.',
    formula: 'x(t) = X·sinh(κ(T−t)) / sinh(κT),  κ = √(λσ²/η)',
    ramp: 'moss',
    names: ['Время', 'Страх риска κT', 'Осталось продать'],
    cols: 49,
    rows: 41,
    bars: 60,
    live: 'Цена спешки считается по стакану, а в истории биржи его нет.',
    make: () => (q) => {
      const f = q.market.frame;
      const { price } = q.market.fmt.scale;
      const mid = f && f.bid !== null && f.ask !== null ? (f.bid + f.ask) / 2 : null;
      if (!f || mid === null || f.bids.length < 2) return 'В стакане нет покупателей: продавать некому.';
      let v = 0;
      let paid = 0;
      for (const l of f.bids) {
        v += l.qty;
        paid += l.qty * (mid - l.price);
      }
      // Средняя скидка растёт с размером: её наклон и есть цена спешки.
      v /= q.market.fmt.scale.qty;
      const slip = paid / q.market.fmt.scale.qty / v / price;
      const eta = slip / v;
      const sigma = moments(q.r.subarray(-600)).sd * last(q.close);
      if (!(eta > 0) || sigma === 0) return 'Цена стоит на месте: спешить незачем.';
      const T = 60;
      const lot = lotOf(q);
      const X = 10_000 * lot;
      const kt = (j: number): number => geo(0.2, 10, j, 41);
      const lambda = (j: number): number => ((kt(j) / T) ** 2 * eta) / sigma ** 2;
      // Затраты плана: скорость² × η, риск: σ² × ∫x².
      const plan = (j: number): { cost: number; risk: number } => {
        let cost = 0;
        let risk = 0;
        for (let t = 0; t < T; t++) {
          const a = holdings(t / T, kt(j));
          const n = (a - holdings((t + 1) / T, kt(j))) * X;
          cost += eta * n * n;
          risk += (a * X) ** 2 * sigma ** 2;
        }
        return { cost, risk: Math.sqrt(risk) };
      };
      const calm = plan(0);
      const fast = plan(40);
      return {
        z: fill(49, 41, (i, j) => holdings(i / 48, kt(j))),
        x: (i) => `прошло ${num((i / 48) * T)} с`,
        y: (j) => `κT ${num(kt(j), 1)}, λ ${num(lambda(j) * 1e6 * lot, 2)} на ${short(1e6 * lot)} $`,
        xt: [0, 12, 24, 36, 48].map((i) => [i, `${num((i / 48) * T)} с`]),
        yt: [0.2, 0.5, 1, 3, 10].map((v2) => [place(0.2, 10, 41, v2), num(v2, 1)]),
        show: (x) => `${short(x * X)} акций`,
        params: [
          ['η, цена спешки', `${num(eta * 1000 * lot, 3)} $ на ${short(1000 * lot)} акций`],
          ['σ, $ за секунду', num(sigma, 3)],
          ['Не спеша: потери', cash(calm.cost)],
          ['Не спеша: риск', cash(calm.risk)],
          ['Срочно: потери', cash(fast.cost)],
          ['Срочно: риск', cash(fast.risk)],
        ],
      };
    },
  },
];

export { logReturns };
