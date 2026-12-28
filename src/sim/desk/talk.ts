import type { Side } from '../../core/exchange';

/** Что игрок имел в виду. */
export type Intent =
  | { readonly kind: 'quote'; readonly bid: number; readonly ask: number }
  | { readonly kind: 'offer'; readonly side: Side; readonly qty: number; readonly price: number | null }
  | { readonly kind: 'pitch'; readonly side: Side }
  | { readonly kind: 'plans' }
  | { readonly kind: 'whole' }
  | { readonly kind: 'wait' }
  | { readonly kind: 'yes' }
  | { readonly kind: 'no' }
  | { readonly kind: 'hello' }
  | { readonly kind: 'thanks' }
  | { readonly kind: 'unknown' };

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const val = (s: string): number => Number(s.replace(',', '.'));

/** «800 тыс.», «1,2 млн», «500к», «300000» → лоты по тысяче акций. */
export function parseQty(text: string): number | null {
  const m = new RegExp(`${NUM}\\s*(млн|миллион|лям|м(?![а-яё])|тыс|к(?![а-яё])|k)`, 'i').exec(text);
  if (m) return Math.round(val(m[1] as string) * (/^(млн|миллион|лям|м)/i.test(m[2] as string) ? 1000 : 1));
  const plain = /(?<![\d.,])(\d{4,9})(?![\d.,]*\d)/.exec(text);
  return plain ? Math.round(Number(plain[1]) / 1000) : null;
}

/**
 * Разбор реплики. Это набор правил, а не языковая модель: он понимает цифры и короткие
 * деловые фразы, на остальное кит просит уточнить.
 */
export function parse(raw: string, expectsQuote: boolean): Intent {
  // Пробелы внутри чисел: «300 000» → «300000».
  const t = raw.toLowerCase().replace(/ё/g, 'е').replace(/(\d)[\s\u00a0](?=\d{3}(?!\d))/g, '$1').trim();
  const pair = new RegExp(`${NUM}\\s*(?:/|на|—|–|-|и)\\s*${NUM}`).exec(t);
  if (expectsQuote && pair) return { kind: 'quote', bid: Math.round(val(pair[1] as string) * 100), ask: Math.round(val(pair[2] as string) * 100) };
  // Порядок важен: «не продавай» — это просьба подождать, а не совет продавать.
  if (/не (прода|покуп|дави|сли|спеши|тороп)|подожд|придерж|останов|пауз/.test(t)) return { kind: 'wait' };
  const qty = parseQty(t);
  const sell = /прода(м|ю|л)|отда(м|ю)|предлагаю купить/.test(t);
  const buy = /купл(ю|им)|покупаю|забер|возьму|беру/.test(t);
  if (qty !== null && qty > 0 && sell !== buy) {
    const p = new RegExp(`по\\s*${NUM}`).exec(t);
    return { kind: 'offer', side: buy ? 'buy' : 'sell', qty, price: p ? Math.round(val(p[1] as string) * 100) : null };
  }
  if (/весь об|это вс|еще есть|полный об/.test(t)) return { kind: 'whole' };
  if (/план|что дела|что думае|куда ид|настрой|что по рынк|покупаешь или|чем занят/.test(t)) return { kind: 'plans' };
  if (/покупай|вырас|рост|вверх|лонг/.test(t)) return { kind: 'pitch', side: 'buy' };
  if (/продавай|сливай|упад|пад(ен|ае)|вниз|шорт/.test(t)) return { kind: 'pitch', side: 'sell' };
  if (/^да нет(?![а-я])/.test(t)) return { kind: 'no' };
  if (/^((да|ок|окей|ладно|хорошо|идет|беру|по рукам)(?![а-я])|договор|согла)/.test(t)) return { kind: 'yes' };
  if (/^((нет|не|пас)(?![а-я])|откаж|без меня)/.test(t)) return { kind: 'no' };
  if (/привет|здравст|добр(ый|ое)|салют/.test(t)) return { kind: 'hello' };
  if (/спасиб|благодар/.test(t)) return { kind: 'thanks' };
  return { kind: 'unknown' };
}
