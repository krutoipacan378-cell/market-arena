import type { DepthLevel, PlayerOrder } from '../../worker/protocol';
import { attr, bar, h, txt } from '../dom';
import { pct } from '../format';
import type { Market } from '../market';

const MAX = 12;
export const BOOK_ROW = 20;

interface Row {
  readonly el: HTMLElement;
  readonly price: HTMLElement;
  readonly qty: HTMLElement;
  readonly mine: HTMLElement;
  readonly fill: HTMLElement;
}

const row = (): Row => {
  const fill = h('i', { class: 'lvl__bar', 'aria-hidden': 'true' });
  const mine = h('span', { class: 'lvl__mine' }, '');
  const qty = h('span', { class: 'lvl__qty' }, '');
  const price = h('span', { class: 'lvl__price' }, '');
  return { el: h('li', { class: 'lvl' }, fill, mine, qty, price), price, qty, mine, fill };
};

/** Стакан: лучшие цены у середины, спред между ними. */
export class Book {
  readonly el: HTMLElement;
  private readonly asks = Array.from({ length: MAX }, row);
  private readonly bids = Array.from({ length: MAX }, row);
  private readonly spread = h('b', { 'data-testid': 'book-spread' }, ' ');
  private readonly spreadPct = h('span', null, ' ');
  private readonly note = h('p', { class: 'book__note' }, '');

  constructor(private readonly market: Market) {
    this.el = h(
      'section',
      { class: 'book num', 'aria-label': 'Стакан заявок', 'data-testid': 'book' },
      h('div', { class: 'book__cols', 'aria-hidden': 'true' }, h('span', null, 'Твои'), h('span', null, 'Объём'), h('span', null, 'Цена, $')),
      h(
        'div',
        { class: 'book__asks' },
        h('h3', null, 'Продажа (ask)'),
        h('ul', { 'aria-label': 'Заявки на продажу, лучшая первой' }, ...this.asks.map((r) => r.el)),
      ),
      h('div', { class: 'book__mid' }, h('span', null, 'Спред'), this.spread, this.spreadPct),
      h(
        'div',
        { class: 'book__bids' },
        h('h3', null, 'Покупка (bid)'),
        h('ul', { 'aria-label': 'Заявки на покупку, лучшая первой' }, ...this.bids.map((r) => r.el)),
      ),
      this.note,
    );
  }

  reset(): void {
    this.el.classList.toggle('book--model', this.market.real);
    txt(this.note, this.market.real ? 'Спред рассчитан моделью: в исторических данных его нет.' : '');
    this.note.hidden = !this.market.real;
  }

  update(): void {
    const f = this.market.frame;
    if (!f) return;
    const { fmt } = this.market;
    let max = 1;
    for (const l of f.bids) max = Math.max(max, l.qty);
    for (const l of f.asks) max = Math.max(max, l.qty);
    const orders = f.player?.orders ?? [];
    this.side(this.asks, f.asks, max, orders, 'sell');
    this.side(this.bids, f.bids, max, orders, 'buy');
    if (f.bid !== null && f.ask !== null) {
      txt(this.spread, `${fmt.price(f.ask - f.bid)} $`);
      txt(this.spreadPct, pct((f.ask - f.bid) / f.ask, 3, false));
    } else {
      txt(this.spread, f.ask === null && f.bid === null ? 'Стакан пуст' : f.ask === null ? 'Нет продавцов' : 'Нет покупателей');
      txt(this.spreadPct, '');
    }
  }

  private side(rows: readonly Row[], levels: readonly DepthLevel[], max: number, orders: readonly PlayerOrder[], side: 'buy' | 'sell'): void {
    const { fmt } = this.market;
    rows.forEach((r, i) => {
      const l = levels[i];
      if (!l) {
        attr(r.el, 'data-empty', '1');
        txt(r.price, '');
        txt(r.qty, '');
        txt(r.mine, '');
        attr(r.el, 'data-mine', null);
        bar(r.fill, 0);
        return;
      }
      attr(r.el, 'data-empty', null);
      let own = 0;
      for (const o of orders) if (o.side === side && o.price === l.price) own += o.remaining;
      txt(r.price, fmt.price(l.price));
      txt(r.qty, fmt.qty(l.qty));
      txt(r.mine, own > 0 ? fmt.qty(own) : '');
      attr(r.el, 'data-mine', own > 0 ? '1' : null);
      bar(r.fill, l.qty / max);
    });
  }
}
