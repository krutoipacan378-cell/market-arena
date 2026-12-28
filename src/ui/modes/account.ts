import type { FrameMsg } from '../../worker/protocol';
import { attr, bar, h, txt } from '../dom';
import { clock, tone } from '../format';
import type { Market } from '../market';

const FILLS = 10;

/** Счёт маркет-мейкера: прибыль, запас, риск, из чего сложился результат. */
export class AccountView {
  /** Главные показатели: всегда на виду. */
  readonly head: HTMLElement;
  readonly el: HTMLElement;
  private readonly pnl = h('b', { class: 'pnlbig', 'data-testid': 'pnl' }, ' ');
  private readonly rank = h('span', { 'data-testid': 'rank' }, ' ');
  private readonly stock = h('b', { 'data-testid': 'inventory' }, ' ');
  private readonly risk = h('b', { 'data-testid': 'risk' }, ' ');
  private readonly needle = h('i', { class: 'scale__needle' });
  private readonly scale: HTMLElement;
  private readonly ends = [h('span', null, ' '), h('span', null, ' '), h('span', null, ' ')] as const;
  private readonly cash = h('b', { 'data-testid': 'cash' }, ' ');
  private readonly parts: Record<'spread' | 'inventory' | 'hold' | 'fees', { v: HTMLElement; bar: HTMLElement }>;
  private readonly sum = h('b', null, ' ');
  private readonly fills = Array.from({ length: FILLS }, () => {
    const cells = Array.from({ length: 4 }, () => h('span', null, ''));
    return { el: h('li', { class: 'card__line', hidden: true }, ...cells), cells };
  });
  private readonly empty = h('p', { class: 'card__hint' }, 'Сделок ещё нет. Выстави цены рядом с рынком.');

  constructor(private readonly market: Market) {
    this.scale = h('div', { class: 'scale', role: 'img', 'aria-label': 'Запас акций' }, h('i', { class: 'scale__zero' }), this.needle);
    this.head = h(
      'div',
      { class: 'acct' },
      h('div', { class: 'acct__pnl' }, h('span', { title: 'Спред и лишний запас за вычетом комиссии. Цена стартовых акций не входит' }, 'Прибыль от игры'), this.pnl, this.rank),
      h(
        'div',
        { class: 'acct__stock' },
        h('span', null, 'Запас акций'),
        this.stock,
        this.scale,
        h('div', { class: 'scale__ends', 'aria-hidden': 'true' }, ...this.ends),
      ),
      h('p', { class: 'acct__risk' }, 'Цена \u22121 % = ', this.risk),
    );
    const part = (): { v: HTMLElement; bar: HTMLElement } => ({ v: h('b', null, ' '), bar: h('i', null) });
    this.parts = { spread: part(), inventory: part(), hold: part(), fees: part() };
    const row = (label: string, hint: string, p: { v: HTMLElement; bar: HTMLElement }): HTMLElement =>
      h('div', { class: 'part', title: hint }, h('dt', null, label), h('dd', null, p.v), h('span', { class: 'part__bar', 'aria-hidden': 'true' }, p.bar));
    this.el = h(
      'div',
      { class: 'acctmore', 'data-testid': 'account' },
      h('h3', null, 'Из чего сложилась прибыль'),
      h(
        'dl',
        { class: 'parts' },
        row('Спред', 'Заработано на разнице покупки и продажи', this.parts.spread),
        row('Лишний запас', 'Как изменилась цена акций, которые ты набрал или распродал', this.parts.inventory),
        row('Комиссия', 'Отдано бирже', this.parts.fees),
        h('div', { class: 'part part--sum' }, h('dt', null, 'Итого от игры'), h('dd', null, this.sum)),
        row('Стартовые акции', 'Их цена меняется и без тебя, поэтому в прибыль от игры не входит', this.parts.hold),
      ),
      h('p', { class: 'acct__cash' }, 'Деньги ', this.cash),
      h('h3', null, 'Твои сделки'),
      h('ul', null, ...this.fills.map((f) => f.el)),
      this.empty,
    );
  }

  flash(side: 'buy' | 'sell'): void {
    this.head.classList.remove('acct--buy', 'acct--sell');
    void this.head.offsetWidth;
    this.head.classList.add(`acct--${side}`);
  }

  update(f: FrameMsg): void {
    const p = f.player;
    if (!p) return;
    const { fmt, init } = this.market;
    txt(this.pnl, fmt.money(Math.round(p.result), { sign: true }));
    attr(this.pnl, 'data-tone', tone(Math.round(p.result)));
    txt(this.rank, p.rank > 0 ? `${p.rank}-е место из ${this.market.rivals}` : ' ');
    const diff = p.shares - p.startShares;
    txt(this.stock, `${fmt.qty(p.shares)} (${diff === 0 ? '±0' : fmt.qty(diff, true)})`);
    // Шкала расширяется вдвое, когда запас выходит за край.
    let half = 100;
    while (Math.abs(diff) > half) half *= 2;
    const x = `translateX(${((diff / half) * 50).toFixed(2)}cqw)`;
    if (this.needle.style.transform !== x) this.needle.style.transform = x;
    attr(this.scale, 'data-heavy', Math.abs(diff) > 200 ? '1' : null);
    txt(this.ends[0], fmt.qty(-half, true));
    txt(this.ends[1], 'старт');
    txt(this.ends[2], fmt.qty(half, true));
    txt(this.risk, fmt.money(-p.lossAt1pct, { digits: 0 }));
    txt(this.cash, fmt.money(p.cash));
    const parts = { spread: p.spread, inventory: p.inventory, hold: p.hold, fees: -p.fees };
    const max = Math.max(100, ...Object.values(parts).map(Math.abs));
    for (const k of ['spread', 'inventory', 'hold', 'fees'] as const) {
      const cell = this.parts[k];
      txt(cell.v, fmt.money(parts[k], { sign: true }));
      attr(cell.bar, 'data-tone', tone(parts[k]));
      bar(cell.bar, Math.abs(parts[k]) / max);
    }
    txt(this.sum, fmt.money(Math.round(p.result), { sign: true }));
    this.fills.forEach((r, i) => {
      const t = p.fills[i];
      r.el.hidden = !t;
      const [a, b, c, d] = r.cells;
      if (!t || !a || !b || !c || !d) return;
      txt(a, t.side === 'buy' ? '▲ Купил' : '▼ Продал');
      attr(a, 'data-tone', t.side === 'buy' ? 'up' : 'down');
      txt(b, fmt.qty(t.qty));
      txt(c, fmt.price(t.price));
      txt(d, clock(t.time - (init?.t0 ?? 0)));
    });
    this.empty.hidden = p.fills.length > 0;
  }
}
