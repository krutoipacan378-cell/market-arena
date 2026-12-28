import { lots } from '../../sim/desk/cast';
import type { Source } from '../../sim/desk/quant-desk';
import { num } from '../format';

const NB = '\u00a0';

/** Центы движка → доллары книги: лот — тысяча акций. */
export const usd = (cents: number): number => cents * 10;

/** Крупные деньги коротко: «+1,24 млн $», «−853 тыс. $». */
export function big(cents: number, sign = false): string {
  const v = usd(cents);
  const a = Math.abs(v);
  if (a >= 1e6) return `${num(v / 1e6, a >= 1e8 ? 0 : 2, sign)}${NB}млн${NB}$`;
  if (a >= 1000) return `${num(v / 1000, 0, sign)}${NB}тыс.${NB}$`;
  return `${num(v, 0, sign)}${NB}$`;
}

/** Акции: «+350 тыс.», «−1,2 млн». */
export function shares(n: number, sign = false): string {
  if (n === 0) return '0';
  return `${n < 0 ? '−' : sign ? '+' : ''}${lots(n)}`;
}

/** Доля → базисные пункты: 0,0001 = 1 б. п. */
export const bp = (share: number, digits = 1): string => num(share * 1e4, digits, true);

export const SOURCE_NAME: Readonly<Record<Source, string>> = {
  maker: 'Маркет-мейкер',
  alpha: 'Альфа-робот',
  block: 'Блоки с китами',
  manual: 'Руками',
};
