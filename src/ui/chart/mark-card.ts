import { eventSpec } from '../../sim/events/catalog';
import { attr, h, icon, txt } from '../dom';
import { clock, num, pct, tone } from '../format';
import type { Market } from '../market';
import { changesAfter, closeAt, itemBar, itemTime, itemTone, type MarkItem, toneArrow, verdict } from './marks';
import { barSec, duration, stamp } from './time';

const AFTER_SIM = [
  { label: '10 с', bars: 10 },
  { label: '30 с', bars: 30 },
  { label: '1 мин', bars: 60 },
  { label: '5 мин', bars: 300 },
];
const AFTER_REAL = [1, 4, 24, 96];
const KIND = { fact: 'Новость', rumor: 'Слух', denial: 'Опровержение', confirm: 'Подтверждение' } as const;
const WEIGHT = { 1: '', 2: ', важно', 3: ', срочно' } as const;

/** Карточка метки: что случилось и куда после этого пошла цена. */
export class MarkCard {
  readonly el: HTMLElement;
  private items: readonly MarkItem[] = [];
  private at = 0;
  private readonly kind = h('b', null, ' ');
  private readonly pager: HTMLElement;
  private readonly count = h('span', null, ' ');
  private readonly title = h('p', { class: 'mcard__title', 'data-testid': 'mark-title' }, ' ');
  private readonly note = h('p', { class: 'mcard__note' }, ' ');
  private readonly fate = h('p', { class: 'mcard__state', 'data-testid': 'mark-state', hidden: true }, ' ');
  private readonly base = h('p', { class: 'mcard__base' }, ' ');
  private readonly after: { name: HTMLElement; value: HTMLElement }[];
  private readonly shut: HTMLButtonElement;

  constructor(
    private readonly market: Market,
    private readonly changed: () => void,
  ) {
    const btn = (id: string, aria: string, d: 'back' | 'next' | 'close', onclick: () => void): HTMLButtonElement =>
      h('button', { type: 'button', class: 'cbtn', 'aria-label': aria, 'data-testid': id, onclick }, icon(d));
    this.shut = btn('mark-close', 'Закрыть карточку', 'close', () => this.close());
    this.pager = h(
      'span',
      { class: 'mcard__pager' },
      btn('mark-prev', 'Предыдущее', 'back', () => this.turn(-1)),
      this.count,
      btn('mark-next', 'Следующее', 'next', () => this.turn(1)),
    );
    this.after = AFTER_SIM.map(() => ({ name: h('dt', null, ' '), value: h('dd', null, ' ') }));
    this.el = h(
      'div',
      { class: 'mcard num', role: 'dialog', 'aria-label': 'Что случилось', popover: 'manual', tabindex: -1, 'data-testid': 'mark-card' },
      h('header', { class: 'mcard__head' }, this.kind, this.pager, this.shut),
      this.title,
      this.note,
      this.fate,
      this.base,
      h('dl', { class: 'mcard__after' }, ...this.after.map((a) => h('div', null, a.name, a.value))),
    );
  }

  get item(): MarkItem | null {
    return this.items[this.at] ?? null;
  }

  /** Бар события: у него стоит карточка. */
  get bar(): number {
    return this.item ? itemBar(this.item) : 0;
  }

  state(): { items: readonly MarkItem[]; at: number } {
    return { items: this.items, at: this.at };
  }

  open(items: readonly MarkItem[], at = items.length - 1): void {
    this.items = items;
    this.at = at;
    this.el.showPopover?.();
    this.fill();
    this.changed();
  }

  close(): void {
    if (this.items.length === 0) return;
    this.items = [];
    this.el.hidePopover?.();
    this.changed();
  }

  private turn(d: number): void {
    this.at = (this.at + d + this.items.length) % this.items.length;
    this.fill();
    this.changed();
  }

  /**
   * box — холст, below — полоса меток, head — верх всей панели. Карточка стоит слева от метки,
   * чтобы не закрывать то, что было после. На узком графике места рядом нет: она над панелью или внизу.
   */
  place(x: number, box: DOMRect, below: number, head: number): void {
    const { offsetWidth: w, offsetHeight: H } = this.el;
    const left = Math.max(8, Math.min(innerWidth - w - 8, box.left + x + (x > w + 22 ? -w - 14 : 14)));
    const over = Math.max(8, head - H - 8);
    const fits = box.height - below > H + 12;
    const top = box.width < 700 && head > H ? over : box.width < 700 && fits ? box.bottom - H - 28 : fits ? box.top + below : over;
    const v = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    if (this.el.style.transform !== v) this.el.style.transform = v;
  }

  /** Цены после события досчитываются, пока карточка открыта. */
  update(): void {
    const m = this.item;
    if (!m) return;
    const { bars, real, fmt, news } = this.market;
    const bar = itemBar(m);
    // База: последняя цена до события; для сделки — её цена.
    const from = m.type === 'fill' ? bar : bar - 1;
    const c = m.type === 'fill' ? m.fill.price : closeAt(bars, from);
    const base = typeof c === 'number' ? c : null;
    txt(this.base, base === null ? 'Цена после этого' : `Цена ${m.type === 'fill' ? 'сделки' : 'до этого'} ${fmt.price(base)} $. Дальше:`);
    const steps = real ? AFTER_REAL.map((n) => ({ label: duration(n * barSec(this.market)), bars: n })) : AFTER_SIM;
    changesAfter(bars, from, base, steps).forEach(({ label, value }, i) => {
      const a = this.after[i];
      if (!a) return;
      txt(a.name, label);
      txt(a.value, value === 'wait' ? 'ещё не прошло' : value === null ? 'нет данных' : pct(value));
      attr(a.value, 'data-tone', typeof value === 'number' ? tone(Math.round(value * 1e4)) : 'none');
    });
    if (m.type !== 'news') return;
    const v = verdict(m.news, news);
    this.fate.hidden = v === null;
    if (v) {
      txt(this.fate, v === 'denial' ? 'Опровергнуто' : 'Подтвердилось');
      attr(this.fate, 'data-verdict', v);
    }
  }

  private fill(): void {
    const m = this.item;
    if (!m) return;
    const { market } = this;
    const { fmt } = market;
    this.pager.hidden = this.items.length < 2;
    txt(this.count, `${this.at + 1} из ${this.items.length}`);
    this.fate.hidden = true;
    const when = market.real ? stamp(market, itemBar(m)) : clock(itemTime(m) - (market.init?.t0 ?? 0));
    const t = itemTone(m);
    if (m.type === 'news') {
      const n = m.news;
      txt(this.kind, `${toneArrow(t)} ${KIND[n.kind]}${WEIGHT[n.importance]}`);
      txt(this.title, n.headline);
      const about = n.about === undefined ? undefined : market.news.find((o) => o.id === n.about);
      txt(this.note, `${when}, источник: ${n.source}${about ? `. Речь о новости «${about.headline}»` : ''}`);
    } else if (m.type === 'event') {
      const s = eventSpec(m.event.id);
      const sec = Math.round((m.event.until - m.event.startedAt) / 1000);
      txt(this.kind, `${toneArrow(t)} Событие «Бога»`);
      txt(this.title, s.name);
      txt(this.note, `${when}, сила ${num(m.event.power * 100)}\u00a0%, ${duration(sec)}: ${s.hint}`);
    } else {
      const f = m.fill;
      const buy = f.side === 'buy';
      txt(this.kind, `${buy ? '▲' : '▼'} Твоя ${buy ? 'покупка' : 'продажа'}`);
      txt(this.title, `${fmt.qty(f.qty)} ${market.init?.history?.coin ?? 'шт.'} по ${fmt.price(f.price)} $`);
      txt(this.note, `${when}, комиссия ${fmt.money(f.fee)}${market.real ? '' : `, ${buy ? 'продавец' : 'покупатель'} ${f.counterparty}`}`);
    }
    attr(this.kind, 'data-tone', m.type === 'fill' ? 'you' : t === 'good' ? 'up' : t === 'bad' ? 'down' : 'none');
    this.update();
  }
}
