import type { EventId } from '../events/catalog';

export type Topic = 'good-news' | 'bad-news' | 'stimulus' | 'crash' | 'whale-buy' | 'whale-sell';
export const TOPICS: readonly { readonly id: Topic; readonly event: EventId; readonly dir: 1 | -1; readonly name: string; readonly say: string }[] = [
  { id: 'good-news', event: 'good-news', dir: 1, name: 'Выйдет хорошая новость', say: 'Через 20 секунд выйдет хорошая новость об Авроре.' },
  { id: 'bad-news', event: 'bad-news', dir: -1, name: 'Выйдет плохая новость', say: 'Через 20 секунд выйдет плохая новость об Авроре.' },
  { id: 'stimulus', event: 'stimulus', dir: 1, name: 'Начнётся госпрограмма', say: 'Через 20 секунд правительство начнёт скупать акции.' },
  { id: 'crash', event: 'crash', dir: -1, name: 'Будет обвал', say: 'Через 20 секунд рынок посыплется. Выходи.' },
  { id: 'whale-buy', event: 'whale-buy', dir: 1, name: 'Кит будет покупать', say: 'Через 20 секунд крупный игрок начнёт скупать акции.' },
  { id: 'whale-sell', event: 'whale-sell', dir: -1, name: 'Кит будет продавать', say: 'Через 20 секунд крупный игрок начнёт сбрасывать пакет.' },
];
export const isTopic = (id: unknown): id is Topic => TOPICS.some((t) => t.id === id);
