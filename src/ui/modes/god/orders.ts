import { units, usd } from '../../../core/money';
import { contact } from '../../../sim/corp/cast';
import { appraise, type OfferKind } from '../../../sim/corp/contracts';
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

const SERVICES: readonly { readonly kind: OfferKind; readonly name: string; readonly sizes: readonly number[]; readonly start: number }[] = [
  { kind: 'raise', name: 'Поднять цену', sizes: [0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2, 0.3], start: 0.05 },
  { kind: 'sink', name: 'Опустить цену', sizes: [0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2, 0.3], start: 0.05 },
  { kind: 'calm', name: 'Удержать цену', sizes: [0.002, 0.003, 0.005, 0.01, 0.02, 0.03], start: 0.01 },
  { kind: 'volume', name: 'Разогнать оборот', sizes: [1.5, 2, 3, 4, 6], start: 2 },
];
const SPANS = [30, 60, 90, 120, 180, 300];

/** Своё предложение: что сделать с ценой, за какой срок и за сколько. */
class Pitch {
  readonly el: HTMLElement;
  private readonly kind = h('select', { class: 'select', 'aria-label': 'Что сделать', 'data-testid': 'offer-kind' }, ...SERVICES.map((s) => h('option', { value: s.kind }, s.name)));
  private readonly size = h('select', { class: 'select', 'aria-label': 'На сколько', 'data-testid': 'offer-size' });
  private readonly span = h('select', { class: 'select', 'aria-label': 'За какое время', 'data-testid': 'offer-time' }, ...SPANS.map((s) => h('option', { value: s, selected: s === 90 }, s < 120 ? `за ${s} с` : `за ${s / 60} мин`)));
  private readonly price = h('input', { class: 'input num', type: 'number', min: 1, max: 5000, step: 1, value: 60, 'aria-label': 'Твоя цена, млн долларов', 'data-testid': 'offer-price' });
  private readonly hint = h('p', { class: 'card__hint', role: 'status', 'data-testid': 'offer-hint' }, ' ');
  private readonly go = h('button', { type: 'submit', class: 'key key--primary', 'data-testid': 'offer-send' }, 'Предложить');

  constructor(send: (c: CorpCommand) => void) {
    const form = h(
      'form',
      { class: 'pitch__form' },
      this.kind,
      this.size,
      this.span,
      h('label', { class: 'pitch__price' }, this.price, h('span', null, 'млн $')),
      this.go,
    );
    this.el = h('section', { class: 'pitch', 'aria-label': 'Своё предложение' }, h('h3', null, 'Предложить свою услугу'), form, this.hint);
    this.kind.addEventListener('change', () => this.sizes());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      send({ type: 'offer', ...this.terms, reward: units(Number(this.price.value) * 1e6) });
    });
    this.sizes();
  }

  private get terms(): { kind: OfferKind; size: number; seconds: number } {
    return { kind: this.kind.value as OfferKind, size: Number(this.size.value), seconds: Number(this.span.value) };
  }

  private sizes(): void {
    const s = SERVICES.find((x) => x.kind === this.kind.value) ?? SERVICES[0];
    if (!s) return;
    const name = (v: number): string => (s.kind === 'volume' ? `в ${String(v).replace('.', ',')} раза` : `${s.kind === 'calm' ? 'в пределах' : 'на'} ${String(Math.round(v * 1000) / 10).replace('.', ',')} %`);
    this.size.replaceChildren(...s.sizes.map((v) => h('option', { value: v, selected: v === s.start }, name(v))));
  }

  update(c: CorpState): void {
    this.go.disabled = c.pitch !== null;
    if (c.pitch) return txt(this.hint, `${contact(c.pitch.client).firm} думает над предложением.`);
    const { hard, pay } = appraise(this.terms, c.swing, c.rep);
    txt(this.hint, hard < 0.8 ? 'Цена и сама столько ходит. За это не заплатят, проси больше или быстрее.' : `Обычно за такое платят около ${usd(pay)}. Попросишь больше, начнут торговаться. Сорвёшь, вернёшь четверть.`);
  }
}

/** Вкладка «Заказы». */
export class OrdersPanel {
  readonly el: HTMLElement;
  private readonly list: OrderList;
  private readonly pitch: Pitch;
  private readonly none = h('p', { class: 'card__hint' }, 'Заказчики скоро позвонят. Новый заказ приходит примерно раз в 40 секунд.');

  constructor(market: Market, send: (c: CorpCommand) => void, talk: (client: Contract['client']) => void) {
    this.list = new OrderList(market, send, talk);
    this.pitch = new Pitch(send);
    this.el = h('div', { 'data-testid': 'corp-orders' }, h('p', { class: 'card__hint ords__hint' }, 'Компании платят за поведение рынка. Как ты этого добьёшься, твоё дело: события, киты, маркет-мейкеры, наводки фирмам или свои деньги.'), this.pitch.el, this.list.el, this.none);
  }

  update(c: CorpState): void {
    this.pitch.update(c);
    this.list.update(c.contracts);
    this.none.hidden = c.contracts.length > 0;
  }
}
