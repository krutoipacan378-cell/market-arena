import type { Climate, FrameMsg, ToWorker } from '../../../worker/protocol';
import { h, key } from '../../dom';
import { num, pct } from '../../format';
import { Range } from '../../range';

const USUAL: Climate = { fear: 0, greed: 0, liquidity: 1, volatility: 1 };

/** Настроение рынка: страх, жадность, ликвидность. */
export class ClimatePanel {
  readonly el: HTMLElement;
  private readonly fields: Readonly<Record<keyof Climate, Range>>;
  private timer = 0;
  private pending: Partial<Climate> = {};
  /** Пока воркер не ответил новыми значениями, ползунки не дёргаем. */
  private quietUntil = 0;

  constructor(private readonly send: (m: ToWorker) => void) {
    const field = (id: keyof Climate, label: string, max: number, format: (v: number) => string): Range =>
      new Range({ id: `climate-${id}`, label, min: 0, max, step: 0.05, value: USUAL[id], format, onInput: (v) => this.change({ [id]: v }) });
    this.fields = {
      fear: field('fear', 'Страх', 1, (v) => (v === 0 ? 'нет' : pct(v, 0, false))),
      greed: field('greed', 'Жадность', 1, (v) => (v === 0 ? 'нет' : pct(v, 0, false))),
      volatility: field('volatility', 'Волатильность', 3, (v) => (v === 0 ? 'тишина' : v === 1 ? 'обычная' : `x${num(v, 2)}`)),
      liquidity: field('liquidity', 'Ликвидность', 2, (v) => (v === 1 ? 'обычная' : `x${num(v, 2)}`)),
    };
    this.fields.volatility.el.title = 'Как сильно толпа сама раскачивает цену';
    this.el = h(
      'div',
      { class: 'god__group' },
      this.fields.fear.el,
      this.fields.greed.el,
      this.fields.liquidity.el,
      h('p', { class: 'card__hint' }, 'Страх тянет ботов в деньги, жадность в акции. Ликвидность: сколько заявок маркет-мейкеры держат в стакане.'),
      key('Вернуть обычное настроение', {
        id: 'climate-reset',
        kind: 'quiet',
        onclick: () => {
          this.show(USUAL);
          this.change(USUAL);
        },
      }),
    );
  }

  /** Стоит отдельно, на виду: в полосе корпорации. */
  get volatility(): HTMLElement {
    return this.fields.volatility.el;
  }

  private change(p: Partial<Climate>): void {
    this.quietUntil = performance.now() + 700;
    this.pending = { ...this.pending, ...p };
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.send({ type: 'climate', climate: this.pending });
      this.pending = {};
    }, 80);
  }

  private show(c: Climate): void {
    for (const k of ['fear', 'greed', 'liquidity', 'volatility'] as const) this.fields[k].set(c[k]);
  }

  update(f: FrameMsg): void {
    if (performance.now() > this.quietUntil && !Object.values(this.fields).some((r) => r.busy)) this.show(f.climate);
  }

  dispose(): void {
    clearTimeout(this.timer);
  }
}
