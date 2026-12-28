import type { HistoryMeta } from '../../worker/protocol';
import { clock, day, dayMonth, dayTime, month } from '../format';
import { BAR_MS, type Market } from '../market';
import { MONTH, timeSlot } from './view';

export interface Interval {
  readonly label: string;
  readonly bars: number;
}
const SIM: readonly Interval[] = [
  { label: '1с', bars: 1 },
  { label: '5с', bars: 5 },
  { label: '15с', bars: 15 },
  { label: '1м', bars: 60 },
  { label: '5м', bars: 300 },
];
const REAL: Readonly<Record<HistoryMeta['interval'], readonly Interval[]>> = {
  '15m': [
    { label: '15м', bars: 1 },
    { label: '1ч', bars: 4 },
    { label: '4ч', bars: 16 },
    { label: '1д', bars: 96 },
  ],
  '1h': [
    { label: '1ч', bars: 1 },
    { label: '4ч', bars: 4 },
    { label: '1д', bars: 24 },
  ],
  '4h': [
    { label: '4ч', bars: 1 },
    { label: '1д', bars: 6 },
    { label: '7д', bars: 42 },
  ],
  '1d': [
    { label: '1д', bars: 1 },
    { label: '7д', bars: 7 },
    { label: '30д', bars: 30 },
  ],
};
const BAR_SEC: Readonly<Record<HistoryMeta['interval'], number>> = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };

export const intervalsOf = (m: Market): readonly Interval[] => (m.init?.history ? REAL[m.init.history.interval] : SIM);
export const barSec = (m: Market): number => (m.init?.history ? BAR_SEC[m.init.history.interval] : BAR_MS / 1000);

/** 70 → «1 мин 10 с»: не больше двух единиц. */
export function duration(sec: number): string {
  const units = [
    ['д', 86400],
    ['ч', 3600],
    ['мин', 60],
    ['с', 1],
  ] as const;
  const i = Math.max(0, units.findIndex(([, s]) => sec >= s));
  if (sec < 1) return '0\u00a0с';
  const [name, size] = units[i] ?? ['с', 1];
  const rest = units[i + 1];
  const n = rest ? Math.floor((sec % size) / rest[1]) : 0;
  return `${Math.floor(sec / size)}\u00a0${name}${rest && n > 0 ? ` ${n}\u00a0${rest[0]}` : ''}`;
}

/** Время бара, с: в симуляции от старта рынка, в реплее unix. За краем истории — продолжение по шагу. */
export function secOf(m: Market, bar: number): number {
  const head = m.bars[0]?.i ?? 0;
  if (!m.real) return (bar * BAR_MS - (m.init?.t0 ?? 0)) / 1000;
  const n = bar - head;
  const { times } = m;
  const last = times.length - 1;
  if (n > last) return (times[last] ?? 0) + (n - last) * barSec(m);
  return times[Math.max(0, n)] ?? 0;
}

/** Бар, в который попадает рыночное время ms (в реплее — unix, мс). */
export function barAt(m: Market, ms: number): number {
  if (!m.real) return Math.floor(ms / BAR_MS);
  const { times } = m;
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] ?? 0) <= ms / 1000) lo = mid + 1;
    else hi = mid;
  }
  return (m.bars[0]?.i ?? 0) + Math.max(0, lo - 1);
}

/** Полное время свечи: для строки сверху и подписи перекрестия. */
export function stamp(m: Market, bar: number): string {
  const s = secOf(m, bar);
  if (!m.real) return clock(s * 1000);
  return m.init?.history?.interval === '1d' ? day(s) : dayTime(s);
}

/** Подпись деления: внутри дня часы, на границе дня дата, на крупном шаге месяц. */
export function tick(m: Market, sec: number, step: number, prev: number): string {
  if (!m.real) return clock(sec * 1000);
  if (step >= MONTH) return month(sec);
  if (step >= 86400 || timeSlot(sec, 86400) !== timeSlot(prev, 86400)) return dayMonth(sec);
  return new Date(sec * 1000).toISOString().slice(11, 16);
}
