import type { NewsCategory, NewsItem } from '../../worker/protocol';
import { attr, h, txt } from '../dom';
import { clock, num, pct, plural, tone } from '../format';
import type { Market } from '../market';
import { sheet } from '../screens/dialog';
import { CATEGORY, newsArrow, newsTone, tags, verdicts } from './labels';

const PAGE = 80;
const AFTER_MS = 30_000;

export interface FeedHandle {
  refresh(): void;
  close(): void;
}

/** Окно «Лента новостей»: вся история, фильтры, поиск, переход к моменту на графике. */
export function openFeed(market: Market, focus: NewsItem | null, act: { go(n: NewsItem): void; closed(): void }): FeedHandle {
  const s = sheet({ id: 'news-feed', title: 'Лента новостей', wide: true, onClose: act.closed });
  s.el.classList.add('sheet--feed');
  let category: NewsCategory | null = null;
  let weight: 1 | 2 | 3 = 1;
  let rumors = false;
  let limit = PAGE;
  let count = -1;

  const list = h('ul', { class: 'feed__list num', 'data-testid': 'feed-list' });
  const total = h('p', { class: 'card__hint num', role: 'status' }, '');
  const more = h('button', { type: 'button', class: 'key key--plain', hidden: true, 'data-testid': 'feed-more', onclick: () => ((limit += PAGE), draw()) }, 'Показать ещё');
  const search = h('input', { type: 'search', placeholder: 'Слово из новости или источник', 'aria-label': 'Поиск по новостям', 'data-testid': 'feed-search', autocomplete: 'off' });
  search.addEventListener('input', () => reset());

  const press = (box: HTMLElement, on: Element): void => {
    for (const b of box.children) attr(b, 'aria-pressed', String(b === on));
  };
  const cats = h('div', { class: 'chips', role: 'group', 'aria-label': 'Категория' });
  const chip = (id: NewsCategory | null, label: string): HTMLButtonElement =>
    h(
      'button',
      {
        type: 'button',
        class: 'chipbtn',
        'data-testid': `feed-cat-${id ?? 'all'}`,
        'aria-pressed': String(id === null),
        onclick: (e: MouseEvent) => {
          category = id;
          press(cats, e.currentTarget as Element);
          reset();
        },
      },
      label,
    );
  cats.append(chip(null, 'Все'), ...(Object.keys(CATEGORY) as NewsCategory[]).map((c) => chip(c, CATEGORY[c])));
  const weights = h('div', { class: 'seg', role: 'group', 'aria-label': 'Важность' });
  for (const [v, label] of [
    [1, 'Любые'],
    [2, 'Важные'],
    [3, 'Срочные'],
  ] as const) {
    weights.append(
      h(
        'button',
        {
          type: 'button',
          'data-testid': `feed-weight-${v}`,
          'aria-pressed': String(v === 1),
          onclick: (e: MouseEvent) => {
            weight = v;
            press(weights, e.currentTarget as Element);
            reset();
          },
        },
        label,
      ),
    );
  }
  const onlyRumors = h('button', { type: 'button', class: 'chipbtn', 'aria-pressed': 'false', 'data-testid': 'feed-rumors' }, 'Только слухи');
  onlyRumors.addEventListener('click', () => {
    rumors = !rumors;
    attr(onlyRumors, 'aria-pressed', String(rumors));
    reset();
  });

  const row = (n: NewsItem, fate: 'denial' | 'confirm' | undefined): HTMLElement => {
    const move = market.moveAfter(n.time, AFTER_MS);
    return h(
      'li',
      { 'data-id': n.id },
      h(
        'button',
        {
          type: 'button',
          class: 'feed__item',
          'data-tone': newsTone(n),
          'data-weight': n.importance,
          'data-fate': fate,
          'data-testid': 'feed-item',
          title: 'Показать этот момент на графике',
          onclick: () => {
            s.close();
            act.go(n);
          },
        },
        h('span', { class: 'feed__time' }, clock(n.time - (market.init?.t0 ?? 0))),
        h('i', { class: 'feed__dir', 'aria-hidden': 'true' }, newsArrow(n)),
        h('b', { class: 'feed__head' }, n.headline),
        h(
          'span',
          { class: 'feed__meta' },
          ...tags(n),
          fate ? h('span', { class: `tag tag--${fate}` }, fate === 'denial' ? 'Оказалось неправдой' : 'Оказалось правдой') : null,
          `${n.source}, ${CATEGORY[n.category].toLowerCase()}`,
        ),
        h('span', { class: 'feed__move', 'data-tone': move === null ? 'flat' : tone(move) }, move === null ? '' : pct(move)),
      ),
    );
  };

  const draw = (): void => {
    const all = market.news;
    count = all.length;
    const fates = verdicts(all);
    const q = search.value.trim().toLowerCase();
    const hit: NewsItem[] = [];
    for (let i = all.length - 1; i >= 0; i--) {
      const n = all[i];
      if (!n || n.importance < weight || (category && n.category !== category) || (rumors && n.kind !== 'rumor')) continue;
      if (q && !`${n.headline} ${n.source}`.toLowerCase().includes(q)) continue;
      hit.push(n);
    }
    list.replaceChildren(...hit.slice(0, limit).map((n) => row(n, fates.get(n.id))));
    more.hidden = hit.length <= limit;
    txt(
      total,
      hit.length > 0
        ? `${num(hit.length)} ${plural(hit.length, 'новость', 'новости', 'новостей')}. Справа: как изменилась цена за 30 секунд после.`
        : all.length === 0
          ? 'На этом рынке ещё ничего не случилось.'
          : 'Ничего не нашлось. Убери часть фильтров.',
    );
  };
  const reset = (): void => {
    limit = PAGE;
    draw();
    s.body.scrollTop = 0;
  };

  s.body.append(h('div', { class: 'feed__tools' }, search, h('div', { class: 'feed__row' }, weights, onlyRumors), cats), total, list, more);
  const at = focus ? market.news.length - market.news.findIndex((n) => n.id === focus.id) : 0;
  limit = Math.max(PAGE, at + 5);
  draw();
  const target = focus ? list.querySelector<HTMLElement>(`[data-id="${focus.id}"] button`) : null;
  if (target) {
    target.classList.add('feed__item--on');
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'center' });
  } else search.blur();

  return {
    close: s.close,
    refresh: () => {
      if (market.news.length === count) return;
      // Новое добавляется сверху: держим на месте то, что сейчас читают.
      const was = s.body.scrollHeight;
      const top = s.body.scrollTop;
      const focused = (document.activeElement?.closest('[data-id]') as HTMLElement | null)?.dataset.id;
      draw();
      if (top > 0) s.body.scrollTop = top + s.body.scrollHeight - was;
      if (focused) list.querySelector<HTMLElement>(`[data-id="${focused}"] button`)?.focus({ preventScroll: true });
    },
  };
}
