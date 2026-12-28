import type { FrameMsg, InitMsg } from '../worker/protocol';
import { PriceChart } from './chart/price-chart';
import { attr, h, txt } from './dom';
import { pct, tone } from './format';
import { Market } from './market';

/** «Что если»: рядом с настоящим рынком идёт его копия с тем же seed, но без событий. */
export class TwinView {
  /** Обёртка: основной график и, если включено, копия рядом. */
  readonly el: HTMLElement;
  on = false;
  private readonly market = new Market();
  private readonly chart: PriceChart;
  private readonly mine = h('b', null, ' ');
  private readonly other = h('b', null, ' ');
  private readonly diff = h('b', { 'data-testid': 'twin-diff' }, ' ');
  private readonly bar: HTMLElement;

  constructor(
    private readonly main: Market,
    lead: PriceChart,
  ) {
    this.chart = new PriceChart(this.market, lead, 'Тот же рынок без событий');
    this.bar = h(
      'p',
      { class: 'duo__bar num', hidden: true, 'data-testid': 'twin-bar' },
      h('span', null, 'С событиями ', this.mine),
      h('span', { class: 'duo__diff' }, 'Разница ', this.diff),
      h('span', null, 'Без событий ', this.other),
    );
    const copy = h('div', { class: 'duo__copy', 'data-testid': 'twin-chart' }, this.chart.el);
    this.el = h('div', { class: 'duo' }, this.bar, h('div', { class: 'duo__main' }, lead.el), copy);
  }

  begin(m: InitMsg): void {
    this.on = m.twin === true;
    this.bar.hidden = !this.on;
    attr(this.el, 'data-on', this.on ? '1' : null);
    if (this.on) {
      this.market.begin(m);
      this.chart.reset();
    }
    this.chart.link(this.on);
  }

  push(f: FrameMsg): void {
    const t = f.twin;
    if (!this.on || !t) return;
    // У копии те же часы, но свои сделки. Новостей, событий и чужих панелей у неё нет.
    const { player: _p, detail: _d, leaders: _l, strategies: _s, lab: _lab, twin: _t, ...rest } = f;
    this.market.push({ ...rest, last: t.last, closed: t.closed, current: t.current, trades: [], news: [], started: [], events: [], bid: null, ask: null, bids: [], asks: [] });
    this.chart.invalidate();
  }

  update(): void {
    const a = this.main.frame?.last;
    const b = this.market.frame?.last;
    if (!this.on || a === undefined || b === undefined) return;
    const { fmt } = this.main;
    txt(this.mine, `${fmt.price(a)} $`);
    txt(this.other, `${fmt.price(b)} $`);
    txt(this.diff, `${fmt.price(a - b, true)} $ (${pct(a / b - 1)})`);
    attr(this.diff, 'data-tone', tone(a - b));
  }

  draw(): void {
    if (this.on) this.chart.draw();
  }

  invalidate(): void {
    this.chart.invalidate();
  }
}
