import { contact } from '../../../sim/corp/cast';
import type { CorpCommand, CorpState } from '../../../worker/protocol';
import { attr, bar, h, key, txt } from '../../dom';
import { clock } from '../../format';
import type { Market } from '../../market';

type Contract = CorpState['contracts'][number];

interface Card {
  readonly el: HTMLElement;
  readonly time: HTMLElement;
  readonly status: HTMLElement;
  readonly fill: HTMLElement;
  readonly foot: HTMLElement;
}

/** Карточка заказа: кто платит, за что, сколько и как идёт. Одна и та же в списке заказов и в переписке. */
export class OrderList {
  readonly el = h('div', { class: 'ords' });
  private readonly cards = new Map<number, Card>();

  constructor(
    private readonly market: Market,
    private readonly send: (c: CorpCommand) => void,
    private readonly talk: ((client: Contract['client']) => void) | null,
  ) {}

  private card(c: Contract): Card {
    const who = contact(c.client);
    const time = h('span', { class: 'ord__time' }, ' ');
    const status = h('p', { class: 'ord__status' }, ' ');
    const fill = h('i', null);
    const { fmt } = this.market;
    const foot = h(
      'div',
      { class: 'ord__foot' },
      key('Взяться', { id: 'order-accept', kind: 'primary', onclick: () => this.send({ type: 'accept', id: c.id }) }),
      key('Отказать', { id: 'order-decline', kind: 'quiet', onclick: () => this.send({ type: 'decline', id: c.id }) }),
    );
    const name = this.talk
      ? h('button', { type: 'button', class: 'ord__who', title: 'Открыть переписку', onclick: () => this.talk?.(c.client) }, who.firm)
      : h('span', { class: 'ord__who' }, who.firm);
    const el = h(
      'article',
      { class: 'ord', style: `--who:${who.color}`, 'data-testid': 'order', 'data-kind': c.kind },
      h('header', null, name, h('b', { class: 'ord__pay' }, fmt.money(c.reward, { digits: 0 }))),
      h('h3', null, c.title),
      h('p', { class: 'ord__why' }, c.why),
      h('div', { class: 'ord__row' }, status, time),
      h('span', { class: 'hud__bar', 'aria-hidden': 'true' }, fill),
      foot,
    );
    return { el, time, status, fill, foot };
  }

  update(list: readonly Contract[]): void {
    const ids = new Set(list.map((c) => c.id));
    for (const [id, c] of this.cards) {
      if (ids.has(id)) continue;
      c.el.remove();
      this.cards.delete(id);
    }
    for (const c of list) {
      let k = this.cards.get(c.id);
      if (!k) {
        this.cards.set(c.id, (k = this.card(c)));
        this.el.append(k.el);
      }
      if (c.active && k.el.dataset.active !== '1') this.el.prepend(k.el);
      attr(k.el, 'data-active', c.active ? '1' : null);
      txt(k.status, c.status);
      txt(k.time, clock(c.left));
      bar(k.fill, c.progress);
      attr(k.time, 'data-soon', c.active && c.left < 15_000 ? '1' : null);
      k.foot.hidden = c.active;
    }
  }
}

/** Вкладка «Заказы». */
export class OrdersPanel {
  readonly el: HTMLElement;
  private readonly list: OrderList;
  private readonly none = h('p', { class: 'card__hint' }, 'Заказчики скоро позвонят. Новый заказ приходит примерно раз в 40 секунд.');

  constructor(market: Market, send: (c: CorpCommand) => void, talk: (client: Contract['client']) => void) {
    this.list = new OrderList(market, send, talk);
    this.el = h('div', { 'data-testid': 'corp-orders' }, h('p', { class: 'card__hint ords__hint' }, 'Компании платят за поведение рынка. Как ты этого добьёшься, твоё дело: события, киты, маркет-мейкеры, наводки фирмам или свои деньги.'), this.list.el, this.none);
  }

  update(c: CorpState): void {
    this.list.update(c.contracts);
    this.none.hidden = c.contracts.length > 0;
  }
}
