import type { NewsCategory } from '../../bots/types';
import { SOURCES } from './templates';

/** Новость, которую сочинил ИИ. Силу по важности выбирает рынок, а не автор. */
export interface PressItem {
  readonly text: string;
  readonly dir: 1 | -1;
  readonly category: NewsCategory;
  readonly importance: 1 | 2 | 3;
  readonly source: string;
  /** Есть у слухов: чем кончится, если это ложь и если правда. */
  readonly rumor?: { readonly denial: string; readonly confirm: string };
}

/** Что пишут о событиях. ИИ пересказывает каждую строку своими словами, смысл остаётся: от него зависит, что сделают боты. */
export const LINES = [
  'Банк Аркадии неожиданно повысил ставку',
  'Банк Аркадии неожиданно снизил ставку',
  'Цены в Аркадии растут быстрее, чем ждали',
  'Экономика Аркадии сокращается',
  'Заводы Аркадии урезают заказы',
  'Банки Аркадии перестали давать кредиты',
  'Безработица в Аркадии растёт третий месяц',
  'Правительство Аркадии начинает скупать акции',
  'В Аркадии ввели налог на срочные сделки',
  'Аврора признала дыру в отчётности',
  'Банки требуют от фондов срочно закрыть позиции в Авроре',
  'Завод Авроры остановлен на неопределённый срок',
  'Биржа: падение вызвал сбой торгового робота, с Авророй всё в порядке',
  'Все говорят: Аврора будет расти вечно',
  'Таксисты советуют пассажирам Аврору',
  'Пузырь лопнул: первые продавцы забирают прибыль',
  'Инсайд: завтра Аврору купят втрое дороже, успей',
  'Никакой сделки по Авроре нет: слух запустили сами продавцы',
  'Надзор заметил сговор маркет-мейкеров и начал проверку',
  'Фонд «{name}» разорён и распродаёт всё',
  'Толпы новичков открывают счета на бирже',
  'Биржа сообщает о сбое: часть заявок теряется',
  'Хакеры захватили торговые счета, биржа разбирается',
  'Торги Авророй остановлены',
  'Торги Авророй возобновлены',
  'Над биржей завис светящийся диск, часть трейдеров исчезла',
  'Трейдеры вернулись и скупают Аврору, объяснить ничего не могут',
  'Мем про Аврору посмотрели миллионы, её покупают ради шутки',
  '{name} видел сон: Аврора пойдёт вверх',
  '{name} видел сон: Аврора пойдёт вниз',
  'Пророк угадал: у него просят автограф',
  'Пророк ошибся: сон был про другую компанию',
  'Опрос: все трейдеры хотят ещё',
  'Полнолуние: трейдеры не спят и нажимают всё подряд',
  'На клавиатуру фонда «{name}» лёг кот',
  'Слух пугает рынок: Аврора подешевела на {n} %',
  'Слух разогрел рынок: Аврора подорожала на {n} %',
  'Финансовый надзор ищет тех, кто двигал цену Авроры',
] as const;
export type Line = (typeof LINES)[number];

export interface Press {
  /** Лента: выходит по расписанию рынка. */
  readonly wire: readonly PressItem[];
  /** Про запас для кнопок «Хорошая новость» и «Плохая новость». */
  readonly spare: readonly PressItem[];
  /** Номер строки из LINES → та же мысль словами ИИ. */
  readonly lines: Readonly<Record<number, string>>;
}
/** Сколько осталось в редакции: по этому интерфейс решает, когда просить ещё. */
export interface PressStock {
  readonly wire: number;
  readonly good: number;
  readonly bad: number;
  readonly missing: readonly number[];
}

const holes = (s: string): string => [...s.matchAll(/\{\w*\}/g)].map((m) => m[0]).sort().join();
const words = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  return s.length >= 8 && s.length <= max && /[а-яё]/i.test(s) ? s : null;
};

function item(v: unknown): PressItem | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const text = words(o.text, 150);
  const category = o.category as NewsCategory;
  if (!text || holes(text) || !Object.hasOwn(SOURCES, category) || (o.dir !== 1 && o.dir !== -1)) return null;
  const rumor = o.rumor as { denial?: unknown; confirm?: unknown } | undefined;
  const denial = words(rumor?.denial, 150);
  const confirm = words(rumor?.confirm, 150);
  // Слух без развязки не выпускаем: рынок ждал бы её вечно.
  if (category === 'rumor' && !(denial && confirm)) return null;
  const n = Math.round(Number(o.importance));
  const source = typeof o.source === 'string' ? o.source.trim().slice(0, 50) : '';
  return {
    text,
    dir: o.dir,
    category,
    importance: n === 1 || n === 3 ? n : 2,
    source: source || SOURCES[category][0]!,
    ...(denial && confirm ? { rumor: { denial, confirm } } : {}),
  };
}

/** Проверить работу редакции: всё негодное отбрасывается, рынок получает только целое. */
export function cleanPress(v: { readonly wire?: unknown; readonly spare?: unknown; readonly lines?: unknown } | null | undefined): Press {
  const list = (x: unknown): PressItem[] => (Array.isArray(x) ? x : []).slice(0, 20).flatMap((i) => item(i) ?? []);
  const lines: Record<number, string> = {};
  LINES.forEach((line, i) => {
    const s = words((v?.lines as Record<number, unknown> | undefined)?.[i], 150);
    if (s && holes(s) === holes(line)) lines[i] = s;
  });
  return { wire: list(v?.wire), spare: list(v?.spare).filter((x) => !x.rumor), lines };
}

/** Слова ИИ для событий на одном рынке. Каждая строка звучит один раз, потом нужна новая. */
export class Wording {
  private lines: Record<number, string> = {};

  add(lines: Press['lines']): void {
    Object.assign(this.lines, lines);
  }

  say(line: Line, vars: Readonly<Record<string, string>> = {}): string {
    const i = LINES.indexOf(line);
    const text = this.lines[i] ?? line;
    delete this.lines[i];
    return text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
  }

  get missing(): number[] {
    return LINES.flatMap((_, i) => (this.lines[i] === undefined ? [i] : []));
  }
}
