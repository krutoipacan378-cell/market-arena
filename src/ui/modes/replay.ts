import type { FrameMsg, Side } from '../../worker/protocol';
import { attr, bar, h, key, txt } from '../dom';
import { dayTime, day, pct, tone } from '../format';
import type { Hotkey } from '../hotkeys';
import type { Host, ModeView } from './mode';
import { NumberField } from './number-field';

const SHARES = [25, 50, 100] as const;
const FILLS = 8;
const ORDERS = 6;

/** Круглый шаг цены: 1, 2 или 5 в нужной степени десяти. */
function roundStep(v: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(1, v)));
  return ([5, 2, 1].find((m) => m * p <= v) ?? 1) * p;
}

/** Режим «Реплей»: купить и продать по реальной истории. */
export class ReplayMode implements ModeView {
  readonly dockName = 'Заявка';
  readonly detailName = 'Счёт';
  readonly dock: HTMLElement;
  readonly detail: HTMLElement;
  private side: Side = 'buy';
  private limit = false;
  /** Доля от возможного; null — количество вписано руками. */
  private share: number | null = 50;
  private readonly pnl = h('b', { class: 'pnlbig', 'data-testid': 'pnl' }, ' ');
  private readonly equity = h('span', { 'data-testid': 'equity' }, ' ');
  private readonly have = h('p', { class: 'trade__have' }, ' ');
  private readonly progress = h('i', null);
  private readonly sideKeys: Record<Side, HTMLButtonElement>;
  private readonly typeKeys: [HTMLButtonElement, HTMLButtonElement];
  private readonly shareKeys: HTMLButtonElement[];
  private readonly qty: NumberField;
  private readonly price: NumberField;
  private readonly cost = h('p', { class: 'trade__cost', 'data-testid': 'order-cost' }, ' ');
  private readonly go: HTMLButtonElement;
  private readonly goText: HTMLElement;
  private readonly cash = h('b', null, ' ');
  private readonly coins = h('b', { 'data-testid': 'coins' }, ' ');
  private readonly fees = h('b', null, ' ');
  private readonly rank = h('b', null, ' ');
  private readonly spread = h('b', null, ' ');
  private readonly orders: { el: HTMLElement; cells: HTMLElement[] }[];
  private readonly fills: { el: HTMLElement; cells: HTMLElement[] }[];
  private readonly noOrders = h('p', { class: 'card__hint' }, 'Лимитных заявок нет');
  private readonly noFills = h('p', { class: 'card__hint' }, 'Сделок пока не было');
  private readonly cancel: HTMLButtonElement;
  private priceTouched = false;

  constructor(private readonly host: Host) {
    const { scale } = host.market.fmt;
    const seg = (id: string, label: string, onclick: () => void): HTMLButtonElement =>
      h('button', { type: 'button', 'data-testid': id, 'aria-pressed': 'false', onclick }, label);
    this.sideKeys = {
      buy: seg('side-buy', '▲ Купить', () => this.setSide('buy')),
      sell: seg('side-sell', '▼ Продать', () => this.setSide('sell')),
    };
    this.typeKeys = [seg('type-market', 'По рынку', () => this.setType(false)), seg('type-limit', 'Своя цена', () => this.setType(true))];
    this.shareKeys = SHARES.map((s) => seg(`share-${s}`, `${s} %`, () => this.setShare(s)));
    this.qty = new NumberField({
      id: 'qty',
      label: 'Количество',
      aria: 'Количество монет',
      scale: scale.qty,
      digits: host.market.fmt.qtyDigits,
      step: Math.max(1, scale.qty / 100),
      min: 0,
      onChange: () => {
        this.share = null;
        this.refresh();
      },
    });
    this.price = new NumberField({
      id: 'limit-price',
      label: 'Твоя цена, $',
      aria: 'Цена заявки',
      scale: scale.price,
      digits: 2,
      step: roundStep(host.market.startPrice * 0.001),
      min: 1,
      onChange: () => {
        this.priceTouched = true;
        this.refresh();
      },
    });
    this.go = key('Купить', { id: 'btn-order', hot: 'Enter', kind: 'primary', onclick: () => this.submit() });
    this.goText = this.go.firstElementChild as HTMLElement;
    this.cancel = key('Снять заявки', { id: 'btn-orders-cancel', kind: 'plain', onclick: () => this.host.send({ type: 'orders-cancel' }) });
    const lines = (n: number): { el: HTMLElement; cells: HTMLElement[] }[] =>
      Array.from({ length: n }, () => {
        const cells = Array.from({ length: 4 }, () => h('span', null, ''));
        return { el: h('li', { class: 'card__line', hidden: true }, ...cells), cells };
      });
    this.orders = lines(ORDERS);
    this.fills = lines(FILLS);
    this.dock = h(
      'div',
      { class: 'dock trade num', 'data-testid': 'replay-dock' },
      h('div', { class: 'trade__sum' }, h('div', { class: 'acct__pnl' }, h('span', null, 'Прибыль'), this.pnl, this.equity), this.have),
      h('span', { class: 'evo__bar', role: 'img', 'aria-label': 'Сколько истории прошло' }, this.progress),
      h(
        'div',
        { class: 'trade__pick' },
        h('div', { class: 'seg seg--side', role: 'group', 'aria-label': 'Купить или продать' }, this.sideKeys.buy, this.sideKeys.sell),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Тип заявки' }, ...this.typeKeys),
      ),
      h('div', { class: 'trade__fields' }, this.qty.el, this.price.el),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Доля от возможного' }, ...this.shareKeys),
      this.cost,
      this.go,
    );
    const pair = (label: string, v: HTMLElement): HTMLElement => h('div', null, h('dt', null, label), h('dd', null, v));
    this.detail = h(
      'div',
      { class: 'detail num' },
      h('dl', { class: 'card__sum' }, pair('Деньги', this.cash), pair('Монеты', this.coins), pair('Комиссии', this.fees), pair('Место', this.rank), pair('Спред', this.spread)),
      h('p', { class: 'card__hint' }, 'Спред рассчитан моделью: в исторических данных его нет. Твои сделки цену не двигают.'),
      h('h3', null, 'Заявки'),
      h('ul', null, ...this.orders.map((l) => l.el)),
      this.noOrders,
      this.cancel,
      h('h3', null, 'Твои сделки'),
      h('ul', null, ...this.fills.map((l) => l.el)),
      this.noFills,
      key('Закончить', { id: 'btn-finish', kind: 'quiet', onclick: () => this.host.send({ type: 'finish' }) }),
    );
    this.setType(false);
  }

  begin(): void {
    this.setSide('buy');
  }

  private setSide(s: Side): void {
    this.side = s;
    attr(this.sideKeys.buy, 'aria-pressed', String(s === 'buy'));
    attr(this.sideKeys.sell, 'aria-pressed', String(s === 'sell'));
    this.share ??= 50;
    this.priceTouched = false;
    this.refresh();
  }

  private setType(limit: boolean): void {
    this.limit = limit;
    attr(this.typeKeys[0], 'aria-pressed', String(!limit));
    attr(this.typeKeys[1], 'aria-pressed', String(limit));
    this.price.el.classList.toggle('field--off', !limit);
    this.price.input.disabled = !limit;
    this.price.el.querySelectorAll('button').forEach((b) => (b.disabled = !limit));
    this.priceTouched = false;
    this.refresh();
  }

  private setShare(s: number): void {
    this.share = s;
    this.refresh();
  }

  /** Цена, по которой пройдёт сделка. */
  private dealPrice(f: FrameMsg): number {
    if (this.limit) return Math.max(1, this.price.value);
    return (this.side === 'buy' ? f.ask : f.bid) ?? f.last;
  }

  private maxQty(f: FrameMsg): number {
    const p = f.player;
    if (!p) return 0;
    if (this.side === 'sell') return p.freeShares;
    return Math.max(0, Math.floor(p.freeCash / (this.dealPrice(f) * (1 + f.takerPpm / 1e6))));
  }

  private refresh(): void {
    const f = this.host.market.frame;
    const p = f?.player;
    if (!f || !p) return;
    const { fmt } = this.host.market;
    if (!this.priceTouched) this.price.set((this.side === 'buy' ? f.bid : f.ask) ?? f.last);
    const max = this.maxQty(f);
    if (this.share !== null) this.qty.set(Math.floor((max * this.share) / 100));
    // Больше доступного биржа не исполнит: сразу показываем реальный максимум.
    else if (max > 0 && this.qty.value > max) this.qty.set(max);
    this.shareKeys.forEach((b, i) => attr(b, 'aria-pressed', String(SHARES[i] === this.share)));
    const qty = this.qty.value;
    const sum = qty * this.dealPrice(f);
    const ppm = this.limit ? f.takerPpm / 5 : f.takerPpm;
    const none = max === 0 ? (this.side === 'buy' ? 'Свободных денег нет' : 'Свободных монет нет') : 'Впиши количество';
    txt(this.cost, qty > 0 ? `${fmt.money(sum, { digits: 0 })}, комиссия ${fmt.money((sum * ppm) / 1e6)}` : none);
    txt(this.goText, `${this.side === 'buy' ? 'Купить' : 'Продать'} ${fmt.qty(qty)} ${this.host.market.init?.history?.coin ?? ''}`);
    this.go.disabled = qty <= 0;
  }

  private submit(): void {
    this.qty.commit();
    if (this.limit) this.price.commit();
    const qty = this.qty.value;
    if (qty <= 0) return;
    this.host.send(this.limit ? { type: 'order', side: this.side, qty, price: this.price.value } : { type: 'order', side: this.side, qty });
    this.priceTouched = false;
  }

  update(f: FrameMsg): void {
    const p = f.player;
    if (!p) return;
    const m = this.host.market;
    const { fmt } = m;
    const ret = p.pnl / p.startEquity;
    txt(this.pnl, fmt.money(p.pnl, { sign: true, digits: 0 }));
    attr(this.pnl, 'data-tone', tone(Math.round(fmt.dollars(p.pnl))));
    txt(this.equity, `${pct(ret)}, капитал ${fmt.money(p.equity, { digits: 0 })}`);
    const coin = m.init?.history?.coin ?? '';
    txt(this.have, `${fmt.money(p.cash, { digits: 0 })} и ${fmt.qty(p.shares)} ${coin}`);
    bar(this.progress, f.progress ?? 0);
    txt(this.cash, fmt.money(p.cash, { digits: 0 }));
    txt(this.coins, `${fmt.qty(p.shares)} ${coin}`);
    txt(this.fees, fmt.money(p.fees));
    txt(this.rank, p.rank > 0 ? `${p.rank} из ${m.rivals}` : ' ');
    if (f.bid !== null && f.ask !== null) txt(this.spread, `${fmt.price(f.ask - f.bid)} $ (${pct((f.ask - f.bid) / f.last, 3, false)})`);
    this.orders.forEach((l, i) => {
      const o = p.orders[i];
      l.el.hidden = !o;
      if (o) this.line(l.cells, o.side, o.side === 'buy' ? 'Купить' : 'Продать', fmt.qty(o.remaining), fmt.price(o.price), '');
    });
    this.noOrders.hidden = p.orders.length > 0;
    this.cancel.hidden = p.orders.length === 0;
    this.fills.forEach((l, i) => {
      const t = p.fills[i];
      l.el.hidden = !t;
      if (!t) return;
      const first = m.bars[0]?.i ?? 0;
      const unix = m.times[t.bar - first];
      const when = unix === undefined ? '' : m.init?.history?.interval === '1d' ? day(unix) : dayTime(unix);
      this.line(l.cells, t.side, t.side === 'buy' ? 'Купил' : 'Продал', fmt.qty(t.qty), fmt.price(t.price), when);
    });
    this.noFills.hidden = p.fills.length > 0;
    this.refresh();
  }

  private line(cells: readonly HTMLElement[], side: Side, verb: string, qty: string, price: string, when: string): void {
    const [a, b, c, d] = cells;
    if (!a || !b || !c || !d) return;
    txt(a, `${side === 'buy' ? '▲' : '▼'} ${verb}`);
    attr(a, 'data-tone', side === 'buy' ? 'up' : 'down');
    txt(b, qty);
    txt(c, price);
    txt(d, when);
  }

  readonly keys: readonly Hotkey[] = [{ codes: ['Enter', 'NumpadEnter'], keys: 'Enter', what: 'Отправить заявку', run: () => this.submit() }];
}
