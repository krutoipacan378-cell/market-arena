import type { TradeMsg } from '../../worker/protocol';
import { h, txt } from '../dom';
import { clock, shortName } from '../format';
import type { Market } from '../market';
import { look } from '../theme';

const ROWS = 40;

interface Row {
  readonly el: HTMLElement;
  readonly time: HTMLElement;
  readonly price: HTMLElement;
  readonly qty: HTMLElement;
  readonly who: HTMLElement;
  readonly dot: HTMLElement;
  bot: number;
}

/** Лента сделок. Строки переиспользуются: нижняя переезжает наверх. */
export class Tape {
  readonly el: HTMLElement;
  private rows: Row[] = [];
  private readonly list: HTMLElement;
  private lastId = -1;

  constructor(
    private readonly market: Market,
    onPick: (id: number) => void,
  ) {
    this.rows = Array.from({ length: ROWS }, () => {
      const time = h('span', { class: 'deal__time' }, '');
      const price = h('span', { class: 'deal__price' }, '');
      const qty = h('span', { class: 'deal__qty' }, '');
      const dot = h('i', { class: 'dot' });
      const name = h('span', null, '');
      const who = h('span', { class: 'deal__who' }, dot, name);
      const r: Row = { el: h('li', { class: 'deal' }, time, price, qty, who), time, price, qty, who: name, dot, bot: -1 };
      r.el.addEventListener('click', () => {
        if (r.bot >= 0) onPick(r.bot);
      });
      return r;
    });
    this.list = h('ul', { class: 'deals', 'aria-label': 'Последние сделки, новые сверху' }, ...this.rows.map((r) => r.el));
    this.el = h(
      'section',
      { class: 'tape num', 'aria-label': 'Лента сделок', 'data-testid': 'tape' },
      h(
        'div',
        { class: 'deal deal--head', 'aria-hidden': 'true' },
        h('span', { class: 'deal__time' }, 'Время'),
        h('span', { class: 'deal__price' }, 'Цена'),
        h('span', { class: 'deal__qty' }, 'Объём'),
        h('span', { class: 'deal__who' }, 'Кто начал'),
      ),
      this.list,
    );
  }

  reset(): void {
    this.lastId = -1;
    for (const r of this.rows) {
      r.el.className = 'deal';
      r.bot = -1;
      for (const c of [r.time, r.price, r.qty, r.who]) txt(c, '');
      r.dot.style.background = 'transparent';
    }
  }

  update(): void {
    const fresh = this.market.tape.filter((t) => t.id > this.lastId).slice(-ROWS);
    for (const t of fresh) this.add(t);
    this.lastId = fresh.at(-1)?.id ?? this.lastId;
  }

  private add(t: TradeMsg): void {
    const r = this.rows.pop();
    if (!r) return;
    const { fmt, init } = this.market;
    const buy = t.taker === 'buy';
    const starter = buy ? t.buyer : t.seller;
    const strategyId = this.market.strategyOf(starter);
    txt(r.time, clock(t.time - (init?.t0 ?? 0)));
    txt(r.price, `${buy ? '▲' : '▼'} ${fmt.price(t.price)}`);
    txt(r.qty, fmt.qty(t.qty));
    txt(r.who, shortName(this.market.nameOf(starter), 13));
    r.dot.style.background = look(strategyId).color;
    const mine = !this.market.names.has(t.buyer) || !this.market.names.has(t.seller);
    r.el.className = `deal deal--${buy ? 'up' : 'down'}${mine ? ' deal--mine' : ''}`;
    const other = buy ? t.seller : t.buyer;
    r.bot = this.market.names.has(starter) ? starter : other;
    this.list.prepend(r.el);
    this.rows.unshift(r);
  }
}
