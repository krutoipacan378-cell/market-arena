import type { NewsItem } from '../../worker/protocol';
import { attr, h, icon, txt } from '../dom';
import { clock } from '../format';
import type { Market } from '../market';
import { newsArrow, newsTone, tags } from './labels';

const MAX_SHOWN = 3;
/** Больше ждать нет смысла: новость устареет. Всё пропущенное есть в ленте. */
const MAX_QUEUE = 5;
const LIFE_MS = { 1: 5000, 2: 8000, 3: 12_000 } as const;
const URGENT_MS = 14_000;
const FLASH_GAP_MS = 3000;

interface Toast {
  readonly n: NewsItem;
  readonly el: HTMLElement;
  left: number;
}

/** Новости на главном экране: карточки в углу сцены, строка под шапкой и вспышка по краям. */
export class NewsDesk {
  /** Карточки: стоят внутри сцены и не заходят на панели. */
  readonly toasts = h('div', { class: 'toasts num', role: 'status', 'data-testid': 'news' });
  /** Строка новостей под шапкой. */
  readonly wire: HTMLButtonElement;
  readonly flash = h('div', { class: 'flash', 'aria-hidden': 'true' });
  private readonly wireTime = h('span', { class: 'wire__time' }, '');
  private readonly wireTag = h('b', { class: 'wire__tag' }, '');
  private readonly wireText = h('span', { class: 'wire__run' }, '');
  private queue: NewsItem[] = [];
  private shown: Toast[] = [];
  private head: NewsItem | null = null;
  private urgentUntil = 0;
  private lastFlash = -FLASH_GAP_MS;
  private room = MAX_SHOWN;
  private held = false;

  constructor(
    private readonly market: Market,
    private readonly calm: () => boolean,
    private readonly open: (n: NewsItem | null) => void,
  ) {
    this.wire = h(
      'button',
      { type: 'button', class: 'wire num', 'data-testid': 'news-wire', 'aria-label': 'Открыть ленту новостей', onclick: () => this.open(this.head) },
      this.wireTime,
      this.wireTag,
      h('span', { class: 'wire__view' }, this.wireText),
    );
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      this.tick(Math.min(500, now - last), now);
      last = now;
    }, 200);
    this.reset();
  }

  reset(): void {
    this.queue = [];
    for (const t of this.shown) t.el.remove();
    this.shown = [];
    this.urgentUntil = 0;
    this.head = null;
    this.headline(this.market.news.at(-1) ?? null, false);
  }

  /** Сколько карточек помещается. 0 — карточки ждут: сейчас они закрыли бы кнопки или стакан. */
  setRoom(n: number): void {
    this.room = Math.min(MAX_SHOWN, n);
    while (this.shown.length > this.room) this.drop(this.shown[0]);
  }

  /** Окно поверх сцены: карточки не показываем и не тратим их время. */
  hold(on: boolean): void {
    this.held = on;
    this.toasts.hidden = on;
  }

  push(news: readonly NewsItem[]): void {
    for (const n of news) {
      this.queue.push(n);
      if (n.importance === 3) this.urgent(n);
      else if (performance.now() > this.urgentUntil) this.headline(n, false);
    }
    // Сначала уходят мелкие, среди равных самые старые.
    while (this.queue.length > MAX_QUEUE) {
      const least = Math.min(...this.queue.map((n) => n.importance));
      this.queue.splice(this.queue.findIndex((n) => n.importance === least), 1);
    }
    this.fill();
  }

  private urgent(n: NewsItem): void {
    const now = performance.now();
    this.urgentUntil = now + URGENT_MS;
    this.headline(n, true);
    if (this.calm() || now - this.lastFlash < FLASH_GAP_MS) return;
    this.lastFlash = now;
    attr(this.flash, 'data-tone', newsTone(n));
    this.flash.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: 1100, easing: 'ease-out' });
  }

  private headline(n: NewsItem | null, urgent: boolean): void {
    this.head = n;
    attr(this.wire, 'data-urgent', urgent ? '1' : null);
    attr(this.wire, 'data-tone', n ? newsTone(n) : null);
    if (!n) {
      txt(this.wireTime, '');
      txt(this.wireTag, '');
      this.wire.querySelector('.wire__run')?.replaceWith(h('span', { class: 'wire__run' }, this.market.real ? 'Цены настоящие, а новостей в этой истории нет' : 'Новостей пока нет'));
      return;
    }
    txt(this.wireTime, clock(n.time - (this.market.init?.t0 ?? 0)));
    txt(this.wireTag, urgent ? 'Срочно' : newsArrow(n));
    // Новый элемент запускает прокрутку сначала.
    const run = h('span', { class: 'wire__run' }, `${n.headline}. ${n.source}`);
    this.wire.querySelector('.wire__run')?.replaceWith(run);
    if (urgent) run.style.animationDuration = `${Math.max(9, (run.scrollWidth + this.wire.clientWidth) / 95).toFixed(1)}s`;
  }

  private tick(dt: number, now: number): void {
    if (this.urgentUntil > 0 && now > this.urgentUntil) {
      this.urgentUntil = 0;
      this.headline(this.market.news.at(-1) ?? this.head, false);
    }
    if (this.held || document.hidden) return;
    // Очередь торопит: чем она длиннее, тем быстрее уходят карточки.
    const rush = 1 + this.queue.length * 0.4;
    for (const t of [...this.shown]) {
      if (t.el.matches(':hover, :focus-within')) continue;
      t.left -= dt * rush;
      if (t.left <= 0) this.drop(t);
    }
    this.fill();
  }

  private fill(): void {
    if (this.held) return;
    while (this.shown.length < this.room && this.queue.length > 0) {
      const n = this.queue.shift();
      if (!n) return;
      const t: Toast = { n, el: this.card(n), left: LIFE_MS[n.importance] };
      this.shown.push(t);
      this.toasts.prepend(t.el);
    }
  }

  private card(n: NewsItem): HTMLElement {
    return h(
      'article',
      { class: 'toast', 'data-tone': newsTone(n), 'data-weight': n.importance, 'data-testid': 'toast' },
      h(
        'button',
        { type: 'button', class: 'toast__open', title: 'Открыть в ленте новостей', onclick: () => this.open(n) },
        h('span', { class: 'toast__meta' }, h('i', { 'aria-hidden': 'true' }, newsArrow(n)), ...tags(n), h('span', { class: 'toast__src' }, n.source)),
        h('b', null, n.headline),
      ),
      h(
        'button',
        { type: 'button', class: 'toast__x', 'aria-label': 'Убрать новость', 'data-testid': 'toast-close', onclick: () => this.drop(this.shown.find((t) => t.n === n)) },
        icon('close'),
      ),
    );
  }

  private drop(t: Toast | undefined): void {
    if (!t) return;
    this.shown = this.shown.filter((x) => x !== t);
    t.el.remove();
    this.fill();
  }
}
