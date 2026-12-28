const NB = '\u00a0';

/** 1234567.8 → «1 234 567,80». Нуль никогда не бывает с минусом. */
export function num(v: number, digits = 0, sign = false): string {
  const s = Math.abs(v).toFixed(digits);
  const [int = '0', frac] = s.split('.');
  const body = int.replace(/\B(?=(\d{3})+(?!\d))/g, NB) + (frac ? `,${frac}` : '');
  const zero = Number(s) === 0;
  return (zero ? '' : v < 0 ? '\u2212' : sign ? '+' : '') + body;
}

const STEPS = [
  [1e9, 'млрд'],
  [1e6, 'млн'],
  [1e3, 'тыс.'],
] as const;

/** Крупное число коротко, три значащие цифры: 213 428 000 → «213 млн». */
export function short(v: number, sign = false): string {
  const a = Math.abs(v);
  // 999 600 округлилось бы до «1 000 тыс.», поэтому граница чуть ниже ступени.
  const step = STEPS.find(([k]) => a >= k * 0.9995);
  if (!step) return num(v, 0, sign);
  const x = v / step[0];
  const digits = Math.abs(x) >= 99.95 ? 0 : Math.abs(x) >= 9.995 ? 1 : 2;
  return `${num(x, digits, sign).replace(/,(\d*?)0+$/, (_, d: string) => (d ? `,${d}` : ''))}${NB}${step[1]}`;
}

export const cash = (dollars: number, sign = false): string => `${short(dollars, sign)}${NB}$`;

/** В «Боге» лот движка это тысяча акций, поэтому и деньги на экране в тысячу раз больше. */
export const LOT = 1000;
/** Центы движка → доллары на экране и обратно. */
export const dollars = (units: number): number => (units / 100) * LOT;
export const units = (usd: number): number => Math.round((usd / LOT) * 100);
/** Центы движка → «45 млн $». */
export const usd = (c: number): string => cash(dollars(c));
/** Лоты движка → «350 тыс. акций». */
export const stock = (lots: number): string => `${short(lots * LOT)} акций`;
