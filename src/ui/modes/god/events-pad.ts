import { EVENT_CATEGORIES, type EventCategory, type EventId, EVENTS, eventSpec, type EventSpec } from '../../../sim/events/catalog';
import { attr, h, key, txt } from '../../dom';
import { pct } from '../../format';
import { Range } from '../../range';

/** Самые понятные события: с них удобно начать. */
const FIRST: readonly EventId[] = ['crash', 'panic', 'good-news', 'bad-news', 'whale-buy', 'whale-sell', 'bubble', 'flash-crash'];
/** Прежние короткие имена для проверок. */
const TEST_ID: Partial<Record<EventId, string>> = { 'good-news': 'good', 'bad-news': 'bad' };
type Tab = EventCategory | 'first';

export interface Dose {
  readonly power: number;
  readonly seconds: number;
}

export const eventOptions = (): HTMLElement[] =>
  (Object.keys(EVENT_CATEGORIES) as EventCategory[]).map((c) =>
    h('optgroup', { label: EVENT_CATEGORIES[c] }, ...EVENTS.filter((e) => e.category === c).map((e) => h('option', { value: e.id }, e.name))),
  );

/** Пульт событий: кнопка события только выбирает его, рынок трогает одна кнопка «Запустить». */
export class EventsPad {
  readonly el: HTMLElement;
  /** Сила и длительность: на телефоне раскрывается кнопкой. */
  readonly tune: HTMLElement;
  private readonly tabs = new Map<Tab, HTMLButtonElement>();
  private readonly buttons = new Map<EventId, HTMLButtonElement>();
  private readonly doses = new Map<EventId, Dose>(EVENTS.map((e) => [e.id, { power: e.power, seconds: e.seconds }]));
  private readonly hint = h('p', { class: 'tune__hint' }, ' ');
  private readonly choose: HTMLSelectElement;
  private readonly power: Range;
  private readonly seconds: Range;
  private picked: EventSpec = eventSpec('crash');

  constructor(private readonly onRun: (id: EventId, d: Dose) => void) {
    const tab = (id: Tab, label: string): HTMLButtonElement => {
      const b = h('button', { type: 'button', 'data-testid': `god-cat-${id}`, 'aria-pressed': 'false', onclick: () => this.show(id) }, label);
      this.tabs.set(id, b);
      return b;
    };
    const tabs = h(
      'div',
      { class: 'seg god__cats', role: 'group', 'aria-label': 'Какие события показать' },
      tab('first', 'Частые'),
      ...(Object.keys(EVENT_CATEGORIES) as EventCategory[]).map((c) => tab(c, EVENT_CATEGORIES[c])),
    );
    const grid = h('div', { class: 'god__events' });
    for (const e of EVENTS) {
      const b = h(
        'button',
        {
          type: 'button',
          class: 'key key--event',
          'data-testid': `god-${TEST_ID[e.id] ?? e.id}`,
          'data-tone': e.tone,
          title: `${e.name}: ${e.hint}`,
          'aria-pressed': 'false',
          onclick: () => this.pick(e.id),
        },
        h('span', { class: 'key__label' }, e.name),
      );
      const peek = (): void => txt(this.hint, `${e.name}: ${e.hint}.`);
      b.addEventListener('pointerenter', peek);
      b.addEventListener('focus', peek);
      b.addEventListener('pointerleave', () => this.describe());
      b.addEventListener('blur', () => this.describe());
      this.buttons.set(e.id, b);
      grid.append(b);
    }
    this.el = h('div', { class: 'god__pad' }, tabs, grid);

    this.choose = h('select', { class: 'select', 'aria-label': 'Событие для настройки', 'data-testid': 'god-pick' }, ...eventOptions());
    this.choose.addEventListener('change', () => {
      const e = eventSpec(this.choose.value as EventId);
      this.show(e.category);
      this.pick(e.id);
    });
    const change = (): void => {
      this.doses.set(this.picked.id, { power: this.power.value, seconds: this.seconds.value });
    };
    this.power = new Range({ id: 'god-power', label: 'Сила', min: 0.1, max: 1, step: 0.05, value: 0.5, format: (v) => pct(v, 0, false), onInput: change });
    this.seconds = new Range({ id: 'god-seconds', label: 'Длится', min: 1, max: 300, step: 1, value: 20, format: (v) => `${v} с`, onInput: change });
    this.tune = h(
      'div',
      { class: 'tune', 'data-testid': 'god-tune' },
      h('div', { class: 'tune__top' }, this.choose, key('Запустить', { id: 'god-run', kind: 'primary', onclick: () => this.run() })),
      h('div', { class: 'tune__pair' }, this.power.el, this.seconds.el),
      this.hint,
    );
    this.show('first');
    this.pick('crash');
  }

  private show(t: Tab): void {
    for (const [k, b] of this.tabs) attr(b, 'aria-pressed', String(k === t));
    for (const e of EVENTS) {
      const b = this.buttons.get(e.id);
      if (b) b.hidden = t === 'first' ? !FIRST.includes(e.id) : e.category !== t;
    }
  }

  private pick(id: EventId): void {
    this.picked = eventSpec(id);
    const d = this.doses.get(id) ?? this.picked;
    this.choose.value = id;
    this.power.set(d.power);
    this.seconds.limits(this.picked.range[0], this.picked.range[1]);
    this.seconds.set(d.seconds);
    for (const [k, b] of this.buttons) {
      attr(b, 'data-picked', k === id ? '1' : null);
      attr(b, 'aria-pressed', String(k === id));
    }
    this.describe();
  }

  private describe(): void {
    txt(this.hint, `${this.picked.name}: ${this.picked.hint}.`);
  }

  private run(): void {
    this.onRun(this.picked.id, this.doses.get(this.picked.id) ?? this.picked);
  }

  /** Какие события сейчас действуют: у их кнопок горит метка. */
  mark(active: ReadonlySet<EventId>): void {
    for (const [k, b] of this.buttons) attr(b, 'data-live', active.has(k) ? '1' : null);
  }
}
