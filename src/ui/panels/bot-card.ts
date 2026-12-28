import type { BotDetail } from '../../worker/protocol';
import { attr, bar, h, icon, txt } from '../dom';
import { arrow, clock, dayTime, num, pct, tone } from '../format';
import type { Market } from '../market';
import { look } from '../theme';

const STATE: Readonly<Record<BotDetail['state'], string>> = {
  normal: 'Торгует как обычно',
  panic: 'Паникует и продаёт',
  forced: 'Срочно закрывает позицию',
  whale: 'Проводит крупную сделку',
  greed: 'Жадничает: покупает и не хочет продавать',
  idle: 'Ничего не делает: ждёт или похищен',
  hacked: 'Взломан и торгует как попало',
  cat: 'По клавиатуре ходит кот: заявки без смысла',
  close: 'Закрывается: распродаёт всё',
  dormant: 'Зритель: деньги есть, но на рынок ещё не вышел',
  closed: 'Банкрот: больше не торгует',
};
const FILLS = 8;
const ORDERS = 6;

const line = (): { el: HTMLElement; cells: HTMLElement[] } => {
  const cells = Array.from({ length: 4 }, () => h('span', null, ''));
  return { el: h('li', { class: 'card__line' }, ...cells), cells };
};

/** Карточка бота: кто он, что на счёте, что делает. */
export class BotCard {
  readonly el: HTMLElement;
  private readonly dot = h('i', { class: 'dot dot--big' });
  private readonly name = h('h2', { 'data-testid': 'bot-name' }, ' ');
  private readonly about = h('p', { class: 'card__about' }, ' ');
  private readonly state = h('p', { class: 'card__state' }, ' ');
  private readonly equity = h('b', null, ' ');
  private readonly pnl = h('b', null, ' ');
  private readonly cash = h('b', null, ' ');
  private readonly shares = h('b', null, ' ');
  private readonly split = h('i', null);
  private readonly splitText = h('p', { class: 'card__hint' }, ' ');
  private readonly params = h('dl', { class: 'card__params' });
  private readonly orders = Array.from({ length: ORDERS }, line);
  private readonly fills = Array.from({ length: FILLS }, line);
  private readonly noOrders = h('p', { class: 'card__hint' }, 'Сейчас заявок нет');
  private readonly noFills = h('p', { class: 'card__hint' }, 'Сделок пока не было');
  private shown = -1;

  constructor(
    private readonly market: Market,
    onClose: () => void,
  ) {
    const pair = (label: string, v: HTMLElement): HTMLElement => h('div', null, h('dt', null, label), h('dd', null, v));
    this.el = h(
      'aside',
      { class: 'card num', hidden: true, 'aria-label': 'Карточка бота', 'data-testid': 'bot-card' },
      h(
        'header',
        { class: 'card__head' },
        this.dot,
        this.name,
        h('button', { type: 'button', class: 'card__close', 'aria-label': 'Закрыть карточку', 'data-testid': 'bot-close', onclick: onClose }, icon('close')),
      ),
      h(
        'div',
        { class: 'card__body' },
        this.about,
        this.state,
        h('dl', { class: 'card__sum' }, pair('Капитал', this.equity), pair('Прибыль', this.pnl), pair('Деньги', this.cash), pair('Акции', this.shares)),
        h('div', { class: 'card__split', 'aria-hidden': 'true' }, this.split),
        this.splitText,
        h('h3', null, 'Последние сделки'),
        h('ul', null, ...this.fills.map((l) => l.el)),
        this.noFills,
        h('h3', null, 'Заявки в стакане'),
        h('ul', null, ...this.orders.map((l) => l.el)),
        this.noOrders,
        h('h3', null, 'Характер'),
        this.params,
      ),
    );
  }

  open(id: number): void {
    this.shown = id;
    this.el.hidden = false;
    const strategyId = this.market.strategyOf(id);
    txt(this.name, this.market.nameOf(id));
    txt(this.about, look(strategyId).description);
    this.dot.style.background = look(strategyId).color;
    this.params.replaceChildren();
  }

  close(): void {
    this.shown = -1;
    this.el.hidden = true;
  }

  get id(): number {
    return this.shown;
  }

  update(): void {
    const d = this.market.frame?.detail;
    if (!d || d.id !== this.shown) return;
    const { fmt, init, real } = this.market;
    const gain = d.equity - d.startEquity;
    const ret = d.startEquity > 0 ? gain / d.startEquity : 0;
    txt(this.state, STATE[d.state]);
    attr(this.state, 'data-alarm', d.state === 'normal' ? null : '1');
    txt(this.equity, fmt.money(d.equity, { digits: 0 }));
    txt(this.pnl, `${fmt.money(gain, { digits: 0, sign: true })} (${pct(ret, 1)})`);
    attr(this.pnl, 'data-tone', tone(gain));
    txt(this.cash, fmt.money(d.cash, { digits: 0 }));
    txt(this.shares, `${fmt.qty(d.shares)}${real ? '' : ' шт.'}`);
    const share = d.equity > 0 ? 1 - d.cash / d.equity : 0;
    bar(this.split, share);
    txt(this.splitText, `В ${real ? 'монетах' : 'акциях'} ${Math.round(share * 100)} % капитала. Сделок ${num(d.tradeCount)}, комиссий ${fmt.money(d.feesPaid)}.`);
    if (this.params.childElementCount !== d.params.length) {
      this.params.replaceChildren(
        ...d.params.map((p) => h('div', null, h('dt', null, p.label), h('dd', null, num(p.value, Number.isInteger(p.value) ? 0 : Math.abs(p.value) < 0.01 ? 4 : 2)))),
      );
    }
    this.orders.forEach((l, i) => {
      const o = d.orders[i];
      l.el.hidden = !o;
      if (o) this.fillLine(l.cells, '', o.side, fmt.price(o.price), fmt.qty(o.qty));
    });
    this.noOrders.hidden = d.orders.length > 0;
    this.fills.forEach((l, i) => {
      const f = d.fills[i];
      l.el.hidden = !f;
      if (!f) return;
      const idx = this.market.times.length - 1 - Math.round(((this.market.frame?.now ?? 0) - f.time) / 1000);
      const unix = this.market.times[idx];
      const when = real ? (unix === undefined ? '' : dayTime(unix)) : clock(f.time - (init?.t0 ?? 0));
      this.fillLine(l.cells, when, f.side, fmt.price(f.price), fmt.qty(f.qty));
    });
    this.noFills.hidden = d.fills.length > 0;
  }

  private fillLine(cells: readonly HTMLElement[], when: string, side: 'buy' | 'sell', price: string, qty: string): void {
    const [a, b, c, e] = cells;
    if (!a || !b || !c || !e) return;
    txt(a, `${arrow(side === 'buy' ? 1 : -1)} ${side === 'buy' ? 'Купил' : 'Продал'}`);
    if (cells[0]) attr(a, 'data-tone', side === 'buy' ? 'up' : 'down');
    txt(b, qty);
    txt(c, price);
    txt(e, when);
  }
}
