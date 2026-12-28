import { eventSpec } from '../../../sim/events/catalog';
import type { ActiveEvent } from '../../../worker/protocol';
import { attr, bar, h, txt } from '../../dom';
import { clock, pct } from '../../format';

const SHOWN = 4;

interface Chip {
  readonly el: HTMLElement;
  readonly name: HTMLElement;
  readonly left: HTMLElement;
  readonly fill: HTMLElement;
}

const chip = (cls: string): Chip => {
  const name = h('b', null, '');
  const left = h('span', null, '');
  const fill = h('i', null);
  return { el: h('li', { class: cls, hidden: true }, name, left, h('span', { class: `${cls}__bar`, 'aria-hidden': 'true' }, fill)), name, left, fill };
};

/** Полоска действующих событий: что идёт и сколько осталось. */
export class ActiveBar {
  readonly el: HTMLElement;
  private readonly chips: Chip[];
  private readonly more = h('li', { class: 'act act--more', hidden: true }, '');

  constructor(
    private readonly max = SHOWN,
    private readonly long = false,
  ) {
    this.chips = Array.from({ length: max }, () => chip('act'));
    this.el = h('ul', { class: `acts num${long ? ' acts--long' : ''}`, hidden: true, 'aria-label': 'Действующие события', 'data-testid': long ? 'active-list' : 'active-events' }, ...this.chips.map((c) => c.el), this.more);
  }

  update(events: readonly ActiveEvent[], now: number): void {
    // Те, что закончатся раньше, стоят первыми.
    const list = events.filter((e) => e.until > now).sort((a, b) => a.until - b.until || a.uid - b.uid);
    this.el.hidden = list.length === 0;
    this.chips.forEach((c, i) => {
      const e = list[i];
      c.el.hidden = !e;
      if (!e) return;
      const spec = eventSpec(e.id);
      const rest = e.until - now;
      attr(c.el, 'data-tone', spec.tone);
      txt(c.name, spec.name);
      txt(c.left, this.long ? `сила ${pct(e.power, 0, false)}, ещё ${clock(rest + 999)}` : clock(rest + 999));
      bar(c.fill, rest / Math.max(1, e.until - e.startedAt));
    });
    this.more.hidden = list.length <= this.max;
    txt(this.more, `ещё ${list.length - this.max}`);
  }
}
