import { contact } from '../../sim/corp/cast';
import { eventSpec } from '../../sim/events/catalog';
import type { ActiveEvent, NewsItem } from '../../worker/protocol';
import { num, pct } from '../format';
import type { Market } from '../market';

/** Кто в кадре. Все люди и канал вымышлены. */
export const CREW = {
  anchor: { name: 'Анна Ветрова', job: 'ведущая' },
  field: { name: 'Олег Рябов', job: 'репортёр у биржи' },
  macro: { name: 'Инга Сотникова', job: 'аналитик рынка' },
  quant: { name: 'Павел Дрозд', job: 'следит за квантами' },
} as const;
export type Speaker = keyof typeof CREW;
export type Shot = 'wide' | 'anchor' | 'panel' | 'field';

export interface Phrase {
  readonly shot: Shot;
  readonly who: Speaker;
  readonly text: string;
}
/** Сюжет: заголовок внизу экрана и реплики по очереди. */
export interface Story {
  readonly title: string;
  readonly tone: 'up' | 'down' | 'flat';
  readonly weight: number;
  readonly talk: readonly Phrase[];
}

/** Что на самом деле видно на рынке: из этого состоят все слова в эфире. */
export interface Facts {
  readonly price: number;
  /** Движение цены за минуту и с открытия рынка, доли. */
  readonly minute: number;
  readonly day: number;
  /** Во сколько раз оборот минуты больше обычного. */
  readonly rush: number;
  /** Размах цены за минуту, доля. */
  readonly range: number;
  /** Спред, доля; null — одной из сторон стакана нет. */
  readonly spread: number | null;
  /** Доля покупателей среди тех, кто спешил, за минуту. */
  readonly buyers: number;
  readonly leader: { readonly firm: string; readonly round: number } | null;
  readonly last: { readonly firm: string; readonly round: number } | null;
  readonly halted: boolean;
}

export function facts(m: Market): Facts | null {
  const f = m.frame;
  const last = m.bars.slice(-60);
  if (!f || last.length < 5) return null;
  const sum = (bars: readonly { volume: number }[]): number => bars.reduce((s, b) => s + b.volume, 0);
  const past = m.bars.slice(-600, -60);
  const usual = past.length > 0 ? (sum(past) / past.length) * last.length : 0;
  const volume = sum(last);
  const hi = Math.max(...last.map((b) => b.high));
  const lo = Math.min(...last.map((b) => b.low));
  const rows = m.corp?.league.rows;
  const firm = (r: NonNullable<typeof rows>[number] | undefined): Facts['leader'] => (r ? { firm: contact(r.id).firm, round: r.round } : null);
  const up = last.filter((b) => b.close > b.open).reduce((s, b) => s + b.volume, 0);
  const down = last.filter((b) => b.close < b.open).reduce((s, b) => s + b.volume, 0);
  return {
    price: f.last / 100,
    minute: f.last / (last[0]?.open ?? f.last) - 1,
    day: m.startPrice > 0 ? f.last / m.startPrice - 1 : 0,
    rush: usual > 0 ? volume / usual : 1,
    range: lo > 0 ? hi / lo - 1 : 0,
    spread: f.bid !== null && f.ask !== null ? f.ask / f.bid - 1 : null,
    buyers: up + down > 0 ? up / (up + down) : 0.5,
    leader: firm(rows?.[0]),
    last: firm(rows?.at(-1)),
    halted: f.halted,
  };
}

const usd = (v: number): string => `${num(v, 2)} $`;
const moved = (v: number): string => (Math.abs(v) < 0.0005 ? 'почти не изменилась' : `${v > 0 ? 'выросла' : 'упала'} на ${pct(Math.abs(v), 1, false)}`);
const end = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);

/** Подставить в реплику то, что верно прямо сейчас. null: в реплике метка, которой нет. */
export function live(text: string, f: Facts): string | null {
  const now: Readonly<Record<string, string>> = { price: usd(f.price), minute: moved(f.minute), day: moved(f.day), leader: f.leader?.firm ?? 'лидер', last: f.last?.firm ?? 'аутсайдер' };
  const out = text.replace(/\{(\w+)\}/g, (all, k: string) => now[k] ?? all);
  return /[{}]/.test(out) ? null : out;
}

/** Репортёр у здания биржи: что происходит с ценой прямо сейчас. */
function street(f: Facts, turn: number): Phrase {
  const text = f.halted
    ? 'Торги остановлены. Двери биржи закрыты, все ждут открытия.'
    : [
        `Я у здания биржи. Аврора стоит ${usd(f.price)}, за минуту цена ${moved(f.minute)}.`,
        `За минуту цена ходила в пределах ${pct(f.range, 1, false)}. Сейчас ${usd(f.price)}, ${f.minute >= 0 ? 'покупатели держатся' : 'продавцы не отступают'}.`,
        `Сделок ${f.rush > 1.3 ? `в ${num(f.rush, 1)} раза больше обычного` : f.rush < 0.7 ? 'заметно меньше обычного' : 'столько же, сколько обычно'}. Аврора торгуется по ${usd(f.price)}.`,
      ][turn % 3] ?? '';
  return { shot: 'field', who: 'field', text };
}

/** Аналитик рынка: объёмы, спред, размах. */
function macro(f: Facts, turn: number): Phrase {
  const spread =
    f.spread === null
      ? 'В стакане осталась одна сторона. Любая заявка сейчас двигает цену.'
      : f.spread > 0.002
        ? `Спред уже ${pct(f.spread, 2, false)}. Маркет-мейкеры боятся, и это плохой знак.`
        : `Спред всего ${pct(f.spread, 2, false)}. Маркет-мейкеры спокойны, паники я не вижу.`;
  const flow = `${f.buyers >= 0.5 ? 'Растущие' : 'Падающие'} секунды собрали ${pct(Math.max(f.buyers, 1 - f.buyers), 0, false)} оборота. ${Math.abs(f.buyers - 0.5) > 0.15 ? 'Рынок выбрал сторону.' : 'Силы почти равны.'}`;
  const day = `С открытия цена ${moved(f.day)}. ${f.range > 0.012 ? 'С таким размахом я бы не спешил с выводами.' : 'Движение ровное, без рывков.'}`.replace('не спешил', 'не спешила');
  return { shot: 'panel', who: 'macro', text: [spread, flow, day][turn % 3] ?? spread };
}

/** Второй аналитик: гонка квант-фирм. */
function quant(f: Facts, turn: number): Phrase {
  // В начале раунда все стоят ровно: называть лучших и худших рано.
  if (!f.leader || !f.last || f.leader.round - f.last.round < 5e-4) return macro(f, turn);
  const text = [
    `Среди квантов минуту ведёт ${f.leader.firm}: ${pct(f.leader.round, 2)}. Хуже всех ${f.last.firm}: ${pct(f.last.round, 2)}.`,
    `${f.last.firm} сейчас последняя. Если не отыграется, вкладчики уйдут к ${f.leader.firm}.`,
    `Моделям ${f.range > 0.012 ? 'тяжело: рынок прыгает быстрее, чем они учатся' : 'сейчас хорошо: цена ходит предсказуемо'}. Впереди ${f.leader.firm}.`,
  ][turn % 3];
  return { shot: 'panel', who: 'quant', text: text ?? '' };
}

const HOW: Readonly<Record<NewsItem['kind'], string>> = { fact: 'Сообщает', rumor: 'Это слух, источник', denial: 'Опровержение, источник', confirm: 'Подтвердил источник' };

export function fromNews(n: NewsItem, f: Facts, turn: number): Story {
  const tone = n.sentiment > 0.05 ? 'up' : n.sentiment < -0.05 ? 'down' : 'flat';
  const lead: Phrase = { shot: 'anchor', who: 'anchor', text: `${n.importance === 3 ? 'Срочно. ' : ''}${end(n.headline)} ${HOW[n.kind]}: ${end(n.source)}` };
  const second = n.importance === 1 ? [] : [turn % 2 === 0 ? street(f, turn) : macro(f, turn)];
  const third = n.importance === 3 ? [turn % 2 === 0 ? macro(f, turn + 1) : quant(f, turn)] : [];
  return { title: n.headline, tone, weight: n.importance, talk: [lead, ...second, ...third] };
}

export function fromEvent(e: ActiveEvent, f: Facts, turn: number): Story {
  const s = eventSpec(e.id);
  const tone = s.tone === 'good' ? 'up' : s.tone === 'bad' ? 'down' : 'flat';
  return { title: s.name, tone, weight: s.major ? 3 : 2, talk: [{ shot: 'wide', who: 'anchor', text: `Внимание на рынок. ${s.name}: ${end(s.hint)}` }, street(f, turn)] };
}

/** Известие о гонке квант-фирм. */
export function fromWire(text: string, f: Facts, turn: number): Story {
  return { title: 'Гонка квант-фирм', tone: 'flat', weight: 1, talk: [{ shot: 'anchor', who: 'anchor', text: end(text) }, quant(f, turn)] };
}

/** Новостей нет: обзор рынка, чтобы эфир не молчал. */
export function review(f: Facts, turn: number): Story {
  const tone = f.minute > 0.0005 ? 'up' : f.minute < -0.0005 ? 'down' : 'flat';
  const open: Phrase = { shot: 'wide', who: 'anchor', text: `Вы смотрите «Аркадия 24». Аврора стоит ${usd(f.price)}, за минуту цена ${moved(f.minute)}.` };
  return { title: `Аврора ${usd(f.price)}, за минуту ${pct(f.minute, 1)}`, tone, weight: 0, talk: [open, [street, macro, quant][turn % 3]!(f, Math.floor(turn / 3))] };
}
