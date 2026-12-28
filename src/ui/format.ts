import { cash, num, short } from '../core/money';
import type { Scale } from '../worker/protocol';

const NB = '\u00a0';
const MINUS = '\u2212';

export { cash, num, short };

export const pct = (share: number, digits = 2, sign = true): string => `${num(share * 100, digits, sign)}${NB}%`;

/** мс → «4:05», до старта «−1:20». */
export function clock(ms: number): string {
  const s = Math.floor(Math.abs(ms) / 1000);
  return `${ms <= -1000 ? MINUS : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** «1 234,5» → 1234.5; мусор → NaN. */
export function parseNum(s: string): number {
  const t = s.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  return /^\d*\.?\d+$|^\d+\.$/.test(t) ? Number(t) : NaN;
}

export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  return b > 1 && b < 5 ? few : many;
}

const utc = (o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', ...o });
const DAY = utc({ day: 'numeric', month: 'short', year: 'numeric' });
const DAY_TIME = utc({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const MONTH = utc({ month: 'short', year: 'numeric' });
const DAY_MONTH = utc({ day: 'numeric', month: 'short' });
const clean = (s: string): string => s.replace(/\s?г\.$/, '').replace(/\./g, '');

export const day = (unix: number): string => clean(DAY.format(unix * 1000));
export const dayTime = (unix: number): string => clean(DAY_TIME.format(unix * 1000));
export const month = (unix: number): string => clean(MONTH.format(unix * 1000));
export const dayMonth = (unix: number): string => clean(DAY_MONTH.format(unix * 1000));

/** Перевод целых единиц движка в текст для экрана. */
export class Fmt {
  readonly qtyDigits: number;
  constructor(readonly scale: Scale) {
    this.qtyDigits = Math.max(0, Math.round(Math.log10(scale.qty)));
  }
  price(ticks: number, sign = false): string {
    return num(ticks / this.scale.price, 2, sign);
  }
  qty(lots: number, sign = false): string {
    return num(lots / this.scale.qty, this.qtyDigits, sign);
  }
  dollars(units: number): number {
    return units / (this.scale.price * this.scale.qty);
  }
  money(units: number, o: { digits?: number; sign?: boolean } = {}): string {
    // Когда лот это тысяча акций, копейки не нужны: пишем миллионами.
    if (this.scale.qty < 1) return cash(this.dollars(units), o.sign ?? false);
    return `${num(this.dollars(units), o.digits ?? 2, o.sign ?? false)}${NB}$`;
  }
}

export const arrow = (v: number): string => (v > 0 ? '▲' : v < 0 ? '▼' : '▬');
/** Класс цвета по знаку; рядом всегда есть знак или стрелка. */
export const tone = (v: number): 'up' | 'down' | 'flat' => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');

/** «Возврат к среднему 15» → «Возврат к с… 15»: номер бота важнее конца названия. */
export function shortName(name: string, max = 16): string {
  if (name.length <= max) return name;
  const cut = name.lastIndexOf(' ');
  const tail = name.slice(cut);
  if (cut < 0 || !/^ \d+$/.test(tail)) return name;
  return `${name.slice(0, max - tail.length - 1).trimEnd()}…${tail}`;
}
