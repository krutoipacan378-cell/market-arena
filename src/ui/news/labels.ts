import type { NewsCategory, NewsItem, NewsKind } from '../../worker/protocol';
import { h } from '../dom';

export const CATEGORY: Readonly<Record<NewsCategory, string>> = {
  report: 'Отчёты',
  analyst: 'Аналитики',
  regulator: 'Регуляторы',
  economy: 'Экономика',
  market: 'Рынок',
  rumor: 'Слухи',
  tweet: 'Соцсети',
  scandal: 'Скандалы',
  hack: 'Взломы',
  tech: 'Техника',
  absurd: 'Абсурд',
};
const KIND: Readonly<Record<NewsKind, string>> = { fact: '', rumor: 'Слух', denial: 'Опровержение', confirm: 'Подтвердилось' };
const WEIGHT = { 1: '', 2: 'Важно', 3: 'Срочно' } as const;

export type NewsTone = 'up' | 'down' | 'flat';
export const newsTone = (n: NewsItem): NewsTone => (n.sentiment > 0.05 ? 'up' : n.sentiment < -0.05 ? 'down' : 'flat');
export const newsArrow = (n: NewsItem): string => ({ up: '▲', down: '▼', flat: '●' })[newsTone(n)];

/** Метки словами: цвет только помогает, но сам ничего не сообщает. */
export function tags(n: NewsItem): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (n.importance > 1) out.push(h('span', { class: `tag tag--w${n.importance}` }, WEIGHT[n.importance]));
  if (n.kind !== 'fact') out.push(h('span', { class: `tag tag--${n.kind}` }, KIND[n.kind]));
  return out;
}

/** Чем закончились слухи: id слуха → опровергнут или подтверждён. */
export function verdicts(news: readonly NewsItem[]): Map<number, 'denial' | 'confirm'> {
  const out = new Map<number, 'denial' | 'confirm'>();
  for (const n of news) if (n.about !== undefined && (n.kind === 'denial' || n.kind === 'confirm')) out.set(n.about, n.kind);
  return out;
}
