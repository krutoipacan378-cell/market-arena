import { lots, px } from '../../sim/desk/cast';
import type { DepthLevel, DeskCommand, FrameMsg, Side } from '../../worker/protocol';
import { attr, bar, h, key, txt } from '../dom';
import { parseNum, tone } from '../format';
import { big, shares } from './units';

const ROWS = 9;
/** Ниже этого строка стакана не сжимается, px. */
const ROW_H = 20;
/** Больше риск-менеджер всё равно не пропустит, тысяч акций. */
const MAX = 1900;
const SIZES = [10, 50, 100, 300] as const;

interface Row {
  readonly el: HTMLButtonElement;
  readonly mine: HTMLElement;
  readonly qty: HTMLElement;
  readonly price: HTMLElement;
  readonly fill: HTMLElement;
  at: number;
}

/** Правая колонка: позиция, стакан с заявками в один клик и билет на сделку. */
export class Ticket {
  readonly el: HTMLElement;
  private readonly asks: Row[];
  private readonly bids: Row[];
  private readonly spread = h('b', null, ' ');
  private readonly pos = h('b', { class: 'pos__qty', 'data-testid': 'desk-position' }, ' ');
  private readonly posNote = h('span', null, ' ');
  private readonly open = h('b', { 'data-testid': 'desk-open' }, ' ');
  private readonly meter = h('i', { class: 'pos__fill' });
  private readonly sizeBtns: HTMLButtonElement[];
  private readonly custom: HTMLInputElement;
  private readonly buy: HTMLButtonElement;
  private readonly sell: HTMLButtonElement;
  private readonly slow: HTMLButtonElement;
  private readonly sizeName = h('span', { id: 'size-label' }, 'Объём, тыс. акций');
  private size = 50;
  private readonly watch: ResizeObserver;

  constructor(private readonly send: (c: DeskCommand) => void, private readonly limit: number) {
    const row = (side: Side): Row => {
      const fill = h('i', { class: 'lad__bar', 'aria-hidden': 'true' });
      const mine = h('span', { class: 'lad__mine' }, '');
      const qty = h('span', { class: 'lad__qty' }, '');
      const price = h('span', { class: 'lad__price' }, '');
      const r: Row = { el: h('button', { type: 'button', class: 'lad__row' }, fill, mine, qty, price), mine, qty, price, fill, at: 0 };
      r.el.addEventListener('click', () => {
        if (r.at > 0 && this.size > 0) this.send({ k: 'order', side, qty: this.size, price: r.at });
      });
      return r;
    };
    this.asks = Array.from({ length: ROWS }, () => row('sell'));
    this.bids = Array.from({ length: ROWS }, () => row('buy'));
    this.sizeBtns = SIZES.map((s) => h('button', { type: 'button', 'data-testid': `size-${s}`, onclick: () => this.setSize(s) }, String(s)));
    this.custom = h('input', { class: 'input num', type: 'text', inputmode: 'numeric', 'aria-label': 'Свой объём, тысяч акций', 'data-testid': 'size-custom', autocomplete: 'off' });
    this.custom.addEventListener('input', () => {
      const v = parseNum(this.custom.value);
      this.setSize(Number.isInteger(v) && v > 0 && v <= MAX ? v : 0, true);
    });
    this.buy = this.trade('buy', 'Купить', 'B');
    this.sell = this.trade('sell', 'Продать', 'S');
    this.slow = key('Раздать за минуту', { id: 'desk-slow', onclick: () => this.send({ k: 'flatten', how: 'slow' }) });
    this.el = h(
      'section',
      { class: 'ticket num', 'aria-label': 'Позиция и заявки' },
      h(
        'div',
        { class: 'pos' },
        h('div', { class: 'pos__top' }, h('div', null, h('span', null, 'Позиция, акций'), this.pos), h('div', null, h('span', null, 'Прибыль открытой'), this.open)),
        h('div', { class: 'pos__meter', 'aria-hidden': 'true' }, this.meter),
        this.posNote,
      ),
      h(
        'div',
        { class: 'lad', 'data-testid': 'ladder' },
        h('div', { class: 'lad__cols', 'aria-hidden': 'true' }, h('span', null, 'Твои'), h('span', null, 'Тыс. акций'), h('span', null, 'Цена, $')),
        h('div', { class: 'lad__asks', role: 'group', 'aria-label': 'Продают. Нажатие ставит твою заявку на продажу' }, ...this.asks.map((r) => r.el)),
        h('div', { class: 'lad__mid' }, h('span', null, 'Спред'), this.spread),
        h('div', { class: 'lad__bids', role: 'group', 'aria-label': 'Покупают. Нажатие ставит твою заявку на покупку' }, ...this.bids.map((r) => r.el)),
        h('p', { class: 'lad__hint' }, 'Нажми на цену, чтобы поставить заявку.'),
      ),
      h(
        'div',
        { class: 'order' },
        h('div', { class: 'order__size' }, this.sizeName, h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'size-label' }, ...this.sizeBtns), this.custom),
        h('div', { class: 'order__pair' }, this.sell, this.buy),
        h(
          'div',
          { class: 'order__exit' },
          this.slow,
          key('Закрыть всё', { id: 'desk-flat', hot: 'F', aria: 'Закрыть позицию по рынку и остановить роботов', onclick: () => this.send({ k: 'flatten', how: 'now' }) }),
          key('Снять заявки', { id: 'desk-cancel', hot: 'Esc', kind: 'quiet', aria: 'Снять все заявки и остановить роботов', onclick: () => this.send({ k: 'cancel' }) }),
        ),
      ),
    );
    this.setSize(50);
    // На низком экране дальние от спреда цены не показываются, вместо того чтобы обрезаться.
    const box = this.asks[0]?.el.parentElement as HTMLElement;
    this.watch = new ResizeObserver(() => {
      if (box.clientHeight === 0) return;
      const fit = Math.max(2, Math.floor(box.clientHeight / ROW_H));
      for (const rows of [this.asks, this.bids]) rows.forEach((r, i) => (r.el.hidden = i >= fit));
    });
    this.watch.observe(box);
  }

  dispose(): void {
    this.watch.disconnect();
  }

  private trade(side: Side, name: string, hot: string): HTMLButtonElement {
    return h(
      'button',
      { type: 'button', class: `order__go order__go--${side}`, 'data-testid': `desk-${side}`, 'aria-keyshortcuts': hot, onclick: () => this.market(side) },
      h('b', null, name),
      h('span', null, ' '),
      h('kbd', { 'aria-hidden': 'true' }, hot),
    );
  }

  market(side: Side): void {
    if (this.size === 0) this.custom.focus();
    else this.send({ k: 'order', side, qty: this.size });
  }

  private setSize(v: number, typed = false): void {
    this.size = v;
    this.sizeBtns.forEach((b, i) => attr(b, 'aria-pressed', String(SIZES[i] === v)));
    if (!typed) this.custom.value = String(v);
    attr(this.custom, 'aria-invalid', v === 0 ? 'true' : null);
    txt(this.sizeName, v === 0 ? `Впиши от 1 до ${MAX} тысяч` : 'Объём, тыс. акций');
    this.buy.disabled = v === 0;
    this.sell.disabled = v === 0;
  }

  /** Средняя цена, по которой прошёл бы выбранный объём; null — видимых заявок мало. */
  private estimate(levels: readonly DepthLevel[]): number | null {
    if (this.size === 0) return null;
    let left = this.size;
    let sum = 0;
    for (const l of levels) {
      const q = Math.min(left, l.qty);
      sum += q * l.price;
      left -= q;
      if (left === 0) return sum / this.size;
    }
    return null;
  }

  update(f: FrameMsg): void {
    const d = f.desk;
    if (!d) return;
    const max = Math.max(1, ...f.bids.slice(0, ROWS).map((l) => l.qty), ...f.asks.slice(0, ROWS).map((l) => l.qty));
    const orders = f.player?.orders ?? [];
    const paint = (rows: readonly Row[], levels: readonly DepthLevel[], side: Side): void =>
      rows.forEach((r, i) => {
        const l = levels[i];
        r.at = l?.price ?? 0;
        let own = 0;
        if (l) for (const o of orders) if (o.side === side && o.price === l.price) own += o.remaining;
        txt(r.price, l ? px(l.price) : '');
        txt(r.qty, l ? String(l.qty) : '');
        txt(r.mine, own > 0 ? String(own) : '');
        attr(r.el, 'data-mine', own > 0 ? '1' : null);
        bar(r.fill, l ? l.qty / max : 0);
      });
    paint(this.asks, f.asks, 'sell');
    paint(this.bids, f.bids, 'buy');
    txt(this.spread, f.bid !== null && f.ask !== null ? `${px(f.ask - f.bid)} $` : 'нет цен');
    for (const [b, levels, best] of [
      [this.buy, f.asks, f.ask],
      [this.sell, f.bids, f.bid],
    ] as const) {
      const e = this.estimate(levels);
      txt(b.children[1] as Element, e !== null ? `≈ ${px(Math.round(e))}` : best !== null ? `от ${px(best)}` : 'нет заявок');
    }
    const p = d.position;
    txt(this.pos, shares(p, true));
    attr(this.pos, 'data-side', p > 0 ? 'long' : p < 0 ? 'short' : null);
    const mark = f.bid !== null && f.ask !== null ? (f.bid + f.ask) / 2 : f.last;
    const open = p === 0 ? 0 : (mark - d.avg) * p;
    txt(this.open, p === 0 ? '0 $' : big(open, true));
    attr(this.open, 'data-tone', tone(Math.round(open)));
    const share = Math.max(-1, Math.min(1, p / this.limit));
    this.meter.style.transform = `scaleX(${share.toFixed(3)})`;
    attr(this.meter, 'data-over', Math.abs(p) > this.limit ? '1' : null);
    txt(this.posNote, d.unwinding > 0 ? `Раздаю частями, осталось ${lots(d.unwinding)}` : p === 0 ? `Лимит ${lots(this.limit)} в каждую сторону` : `Средняя ${px(Math.round(d.avg))}, лимит ${lots(this.limit)}`);
    this.slow.disabled = p === 0;
  }
}
