import { STRATEGIES } from '../../../bots/registry';
import type { ToWorker } from '../../../worker/protocol';
import { h, key, txt } from '../../dom';
import { num, pct, plural } from '../../format';
import type { Market } from '../../market';
import { Range } from '../../range';

/** Доли стратегий. Веса не обязаны давать 100: проценты считаются сами. */
export class MixPanel {
  readonly el: HTMLElement;
  private readonly rows: { id: string; range: Range; share: HTMLElement }[];
  private readonly total = h('p', { class: 'mix__total num', role: 'status', 'data-testid': 'mix-total' }, ' ');
  private start: Record<string, number> = {};
  private bots = 0;
  private timer = 0;

  constructor(
    private readonly market: Market,
    private readonly send: (m: ToWorker) => void,
  ) {
    this.rows = STRATEGIES.map((s) => {
      const share = h('span', { class: 'mix__share num' }, ' ');
      const range = new Range({ id: `mix-${s.id}`, label: s.name, min: 0, max: 100, step: 1, value: 0, format: String, onInput: () => this.changed() });
      range.el.title = s.description;
      range.el.querySelector('.range__head')?.prepend(h('i', { class: 'dot', style: `background:${s.color}` }));
      range.el.querySelector('.range__head')?.append(share);
      return { id: s.id, range, share };
    });
    this.el = h(
      'div',
      { class: 'god__group mix' },
      h('p', { class: 'card__hint' }, 'Сколько ботов торгует по каждой стратегии. Боты меняют стратегию, а деньги и акции остаются у них.'),
      this.total,
      key('Как было', { id: 'mix-reset', kind: 'quiet', onclick: () => this.back() }),
      ...this.rows.map((r) => r.range.el),
    );
  }

  /** Новый рынок: запомнить исходный состав. Зрители (их стратегии нет в списке) ещё не торгуют и сюда не входят. */
  begin(): void {
    const known = new Set(this.rows.map((r) => r.id));
    this.start = {};
    this.bots = 0;
    for (const { strategyId } of this.market.names.values()) {
      if (!known.has(strategyId)) continue;
      this.bots++;
      this.start[strategyId] = (this.start[strategyId] ?? 0) + 1;
    }
    this.fill();
  }

  private fill(): void {
    const top = Math.max(60, ...Object.values(this.start));
    for (const r of this.rows) {
      r.range.limits(0, Math.ceil((top * 1.5) / 10) * 10);
      r.range.set(this.start[r.id] ?? 0);
    }
    this.paint();
  }

  private back(): void {
    this.fill();
    this.changed();
  }

  private paint(): number {
    const sum = this.rows.reduce((s, r) => s + r.range.value, 0);
    for (const r of this.rows) txt(r.share, sum > 0 ? pct(r.range.value / sum, 1, false) : '0 %');
    txt(
      this.total,
      sum > 0
        ? `Итого 100 %: ${num(this.bots)} ${plural(this.bots, 'бот', 'бота', 'ботов')}, сумма весов ${num(sum)}`
        : 'Все веса на нуле. Подними хотя бы один, чтобы изменить состав',
    );
    return sum;
  }

  private changed(): void {
    clearTimeout(this.timer);
    if (this.paint() <= 0) return;
    this.timer = window.setTimeout(() => {
      this.send({ type: 'mix', mix: Object.fromEntries(this.rows.map((r) => [r.id, r.range.value])) });
    }, 350);
  }

  dispose(): void {
    clearTimeout(this.timer);
  }
}
