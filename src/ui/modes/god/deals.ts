import type { DealState } from '../../../sim/corp/trader';
import type { CorpCommand } from '../../../worker/protocol';
import { attr, h, key, txt } from '../../dom';
import { tone } from '../../format';
import type { Market } from '../../market';

const STAGE: Readonly<Record<DealState['stage'], string>> = { wait: 'Ждёт входа', open: 'Набирает', hold: 'Ждёт выхода', close: 'Закрывает' };
const price = (c: number): string => (c / 100).toFixed(2).replace('.', ',');

/** Сделки личного кванта: цены, прибыль и кнопка выхода. */
export class DealList {
  readonly el = h('div', { class: 'pacts num' });
  private readonly rows = new Map<number, { el: HTMLElement; stage: HTMLElement; open: HTMLElement; quit: HTMLButtonElement }>();

  constructor(
    private readonly market: Market,
    private readonly send: (c: CorpCommand) => void,
  ) {}

  update(list: readonly DealState[]): void {
    for (const [id, r] of this.rows) {
      if (list.some((d) => d.id === id)) continue;
      r.el.remove();
      this.rows.delete(id);
    }
    for (const d of list) {
      let r = this.rows.get(d.id);
      if (!r) {
        const stage = h('small', null, ' ');
        const open = h('small', null, ' ');
        const quit = key('Закрыть', { id: 'deal-quit', kind: 'quiet', onclick: () => this.send({ type: 'quit', id: d.id }) });
        const name = `${d.dir > 0 ? 'Лонг' : 'Шорт'} ${d.entry === null ? 'по рынку' : `с ${price(d.entry)}`} до ${price(d.exit)}`;
        const el = h('div', { class: 'pact', 'data-testid': 'deal' }, h('b', null, name), h('span', { class: 'pact__now' }, stage, open), quit);
        this.rows.set(d.id, (r = { el, stage, open, quit }));
        this.el.append(el);
      }
      const { fmt } = this.market;
      txt(r.stage, `${STAGE[d.stage]}, ${fmt.money(d.money, { digits: 0 })}`);
      txt(r.open, d.shares === 0 ? '' : fmt.money(d.open, { digits: 0, sign: true }));
      attr(r.open, 'data-tone', tone(Math.round(d.open / 100)));
      r.quit.disabled = d.stage === 'close';
    }
  }
}
