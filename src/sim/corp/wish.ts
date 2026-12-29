import { LOT, units } from '../../core/money';

/** Приказ личному кванту. Цены в центах; entry null: войти по рынку. */
export interface Deal {
  readonly dir: 1 | -1;
  readonly entry: number | null;
  readonly exit: number;
  /** Сколько денег дать, центы движка. null: квант решит сам. */
  readonly money: number | null;
  /** Его доля прибыли, 0…0,5. */
  readonly cut: number;
}
export const CUT = 0.03;
export const MAX_CUT = 0.5;

const WORDS: Readonly<Record<string, number>> = { один: 1, два: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10, пятнадцать: 15, двадцать: 20 };
const SCALE: readonly (readonly [RegExp, number])[] = [
  [/^(млрд|миллиард)/, 1e9],
  [/^(млн|миллион|лям|кк|м$)/, 1e6],
  [/^(тыс|к$)/, 1e3],
];
const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const val = (s: string): number => Number(s.replace(',', '.'));

type Verb = 'buy' | 'sell' | 'long' | 'short' | 'close';
const VERBS: readonly (readonly [RegExp, Verb])[] = [
  [/^(куп|покуп|закуп|откуп|докуп|возьм|бери|взять|набер|набир)/, 'buy'],
  [/^(прод|сброс|сбрас|слей|слив|слит)/, 'sell'],
  [/^(лонг|long)/, 'long'],
  [/^(шорт|зашорт|short)/, 'short'],
  [/^(закр|выйд|выход|отмен|сним)/, 'close'],
];

/**
 * Понять приказ без ИИ: «купи по 100 и продай по 110 на 50 млн, 3 процента твои».
 * Кто первым назван, покупка или продажа, тот и вход. null: это не приказ или в нём не хватает цены.
 */
export function wish(said: string, last: number): Deal | 'close' | null {
  let text = said.toLowerCase().replace(/ё/g, 'е').replace(/(\d)[\u00a0\u202f](?=\d{3})/g, '$1');
  let cut = CUT;
  let money: number | null = null;
  let lots: number | null = null;
  text = text.replace(new RegExp(`(?:${NUM}|([а-я]+))\\s*(?:%|проц[а-я]*)`, 'g'), (all, n: string | undefined, w: string | undefined) => {
    const v = n === undefined ? WORDS[w ?? ''] : val(n);
    if (v === undefined) return all;
    cut = Math.min(MAX_CUT, v / 100);
    return ' ';
  });
  text = text.replace(new RegExp(`${NUM}\\s*(тыс[а-я]*\\.?|млн\\.?|миллион[а-я]*)?\\s*акци[а-я]*`), (_, n: string, s: string | undefined) => {
    lots = Math.floor((val(n) * (SCALE.find(([re]) => re.test(s ?? ''))?.[1] ?? 1)) / LOT);
    return ' ';
  });
  text = text.replace(new RegExp(`${NUM}\\s*(млрд|миллиард[а-я]*|млн|миллион[а-я]*|лям[а-я]*|кк|тыс[а-я]*|[мк](?![а-я]))`), (_, n: string, s: string) => {
    money = units(val(n) * (SCALE.find(([re]) => re.test(s))?.[1] ?? 1));
    return ' ';
  });

  const verbs: Verb[] = [];
  const prices: { v: number; of: Verb | null; till: boolean }[] = [];
  let now = false;
  let before = '';
  for (const t of text.match(/[а-яa-z]+|\d+(?:[.,]\d+)?/g) ?? []) {
    if (/^\d/.test(t)) {
      const v = Math.round(val(t) * 100);
      // Такой цены не бывает, это сумма, написанная цифрами.
      if (v > last * 20) money ??= units(val(t));
      else if (v > 0) prices.push({ v, of: verbs.at(-1) ?? null, till: before === 'до' });
    } else {
      const verb = VERBS.find(([re]) => re.test(t))?.[1];
      if (verb && before === 'не') return null;
      if (verb) verbs.push(verb);
      if (/^(сейчас|рынку|сразу)$/.test(t)) now = true;
    }
    before = t;
  }
  const side = verbs.find((v) => v === 'short' || v === 'long') ?? verbs.find((v) => v === 'buy' || v === 'sell');
  if (prices.length === 0) return verbs.includes('close') ? 'close' : null;
  if (!side || prices.length > 2) return null;
  const dir = side === 'long' || side === 'buy' ? 1 : -1;
  const [a, b] = prices;
  if (!a) return null;
  const out: Verb = dir > 0 ? 'sell' : 'buy';
  const leaves = (p: typeof a): boolean => p.of === out || p.of === 'close' || p.till;
  let entry: number | null;
  let exit: number;
  if (b) {
    [entry, exit] = leaves(a) && !leaves(b) ? [b.v, a.v] : [a.v, b.v];
    // «Купи и продай по 100 и 110»: обе цены после одного слова, порядок ничего не значит.
    if (a.of === b.of && (a.v - b.v) * dir > 0) [entry, exit] = [b.v, a.v];
  } else {
    if (!leaves(a) || !(now || a.till)) return null;
    entry = null;
    exit = a.v;
  }
  if (lots !== null && money === null) money = lots * (entry ?? last);
  return { dir, entry, exit, money, cut };
}
