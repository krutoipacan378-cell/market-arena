import { attr, h, txt } from '../dom';
import { TOOLS, type Tool } from './drawings';
import { INDICATORS, KINDS, period, PERIOD, type Indicator, type Kind, type Prefs, type Tuned } from './prefs';
import type { Interval } from './time';

const PATHS = {
  candles: 'M4.5 2v2.5M4.5 10.5V13M3 4.5h3v6H3zM11.5 3v2.5M11.5 11.5V14M10 5.5h3v6h-3z',
  line: 'M2 11l3.5-4 3 2.5L14 4',
  heikin: 'M2.5 9.5h2.6V13H2.5zM6.7 6.5h2.6V11H6.7zM10.9 3.5h2.6V8h-2.6z',
  study: 'M2 10.5c2.5 0 2.5-6 5-6s2.5 7 7 3M2 13.5h12',
  draw: 'M3 13l.7-3L11 2.7l2.3 2.3L6 12.3zM9.6 4.1l2.3 2.3',
  trend: 'M3 12.5L13 3.5M3 12.5h.01M13 3.5h.01',
  level: 'M2 8h12',
  ruler: 'M3 3h10M3 13h10M8 3.5v9M6.3 5.2L8 3.5l1.7 1.7M6.3 10.8L8 12.5l1.7-1.7',
  fib: 'M2 3h12M2 6.8h12M2 9.6h12M2 13h12',
  grow: 'M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9.5 6.5M2.5 13.5l4-4',
  shrink: 'M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5l4-4M6.5 9.5l-4 4',
} as const;
type Glyph = keyof typeof PATHS;
const NS = 'http://www.w3.org/2000/svg';

function glyph(name: Glyph): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'icon');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name]);
  s.append(p);
  return s;
}

export interface ToolbarHost {
  readonly prefs: Prefs;
  setInterval(bars: number): void;
  /** Настройки уже изменены: сохранить и перерисовать. */
  applyPrefs(): void;
  pickTool(t: Tool): void;
  clearDrawings(): void;
  toggleFull(): void;
}

/** Шапка графика: интервалы и три меню. Меню живут в верхнем слое и ничем не обрезаются. */
export class Toolbar {
  readonly el: HTMLElement;
  private readonly intervals = h('div', { class: 'seg', role: 'group', 'aria-label': 'Интервал свечи' });
  private readonly kindIcon = h('span', { class: 'cbtn__icon' });
  private readonly kindName = h('span', { class: 'cbtn__label' }, ' ');
  private readonly kinds = new Map<Kind, HTMLButtonElement>();
  private readonly inds = new Map<Indicator, HTMLButtonElement>();
  private readonly count = h('span', { class: 'cbtn__count num', hidden: true }, '');
  private readonly tools: HTMLButtonElement;
  private readonly clear: HTMLButtonElement;
  private readonly full: HTMLButtonElement;

  constructor(private readonly host: ToolbarHost) {
    const kind = this.menu('chart-kind', 'Вид графика', 180, [this.kindIcon, this.kindName]);
    for (const k of KINDS) {
      const b = this.row(`kind-${k.id}`, k.id, k.name, '', () => {
        host.prefs.kind = k.id;
        kind.pop.hidePopover();
        host.applyPrefs();
      });
      this.kinds.set(k.id, b);
      kind.pop.append(b);
    }
    const study = this.menu('chart-indicators', 'Индикаторы', 330, [glyph('study'), h('span', { class: 'cbtn__label' }, 'Индикаторы'), this.count]);
    for (const i of INDICATORS) {
      const b = h(
        'button',
        {
          type: 'button',
          class: 'crow',
          'data-testid': `ind-${i.id}`,
          onclick: () => {
            host.prefs.on[i.id] = !host.prefs.on[i.id];
            host.applyPrefs();
          },
        },
        h('i', { class: 'crow__mark', 'data-ink': i.id }),
        h('span', { class: 'crow__name' }, i.name),
        h('small', null, i.hint),
      );
      this.inds.set(i.id, b);
      study.pop.append(h('div', { class: 'cpair' }, b, i.id in host.prefs.n ? this.field(i.id as Tuned, i.name) : null));
    }
    const draw = this.menu('chart-draw', 'Рисование', 290, [glyph('draw'), h('span', { class: 'cbtn__label' }, 'Рисование')]);
    for (const t of TOOLS)
      draw.pop.append(
        this.row(`draw-${t.id}`, t.id, t.name, t.hint, () => {
          draw.pop.hidePopover();
          host.pickTool(t.id);
        }),
      );
    this.clear = h(
      'button',
      {
        type: 'button',
        class: 'crow crow--end',
        'data-testid': 'draw-clear',
        onclick: () => {
          draw.pop.hidePopover();
          host.clearDrawings();
        },
      },
      'Стереть всё',
    );
    draw.pop.append(this.clear);
    this.tools = draw.btn;
    this.full = h('button', { type: 'button', class: 'cbtn', 'data-testid': 'chart-full', onclick: () => host.toggleFull() });
    this.el = h(
      'header',
      { class: 'plate-head chart__head' },
      h('h2', null, 'Цена, $'),
      this.intervals,
      kind.btn,
      study.btn,
      draw.btn,
      this.full,
      kind.pop,
      study.pop,
      draw.pop,
    );
    this.showFull(false);
  }

  private menu(id: string, name: string, width: number, inside: Node[]): { btn: HTMLButtonElement; pop: HTMLElement } {
    const pop = h('div', { class: 'cpop', popover: 'auto', role: 'group', 'aria-label': name, 'data-testid': `${id}-menu` });
    const btn = h('button', { type: 'button', class: 'cbtn', 'aria-label': name, title: name, 'data-testid': id }, ...inside);
    // Связь свойством, а не id: графиков на странице бывает два.
    btn.popoverTargetElement = pop;
    pop.addEventListener('beforetoggle', (e) => {
      if ((e as ToggleEvent).newState !== 'open') return;
      const r = btn.getBoundingClientRect();
      const under = innerHeight - r.bottom - 12;
      const over = r.top - 12;
      const down = under > 330 || under > over;
      pop.style.top = down ? `${r.bottom + 4}px` : 'auto';
      pop.style.bottom = down ? 'auto' : `${innerHeight - r.top + 4}px`;
      pop.style.width = `${width}px`;
      pop.style.right = `${Math.max(8, Math.min(innerWidth - width - 8, innerWidth - r.right))}px`;
      pop.style.maxHeight = `${down ? under : over}px`;
    });
    return { btn, pop };
  }

  private row(id: string, g: Glyph, name: string, hint: string, onclick: () => void): HTMLButtonElement {
    return h(
      'button',
      { type: 'button', class: 'crow', 'data-testid': id, onclick },
      glyph(g),
      h('span', { class: 'crow__name' }, name),
      hint ? h('small', null, hint) : null,
    );
  }

  private field(id: Tuned, name: string): HTMLInputElement {
    const { prefs } = this.host;
    const input = h('input', {
      class: 'cnum num',
      type: 'number',
      inputmode: 'numeric',
      min: PERIOD.min,
      max: PERIOD.max,
      value: prefs.n[id],
      'aria-label': `${name}: сколько свечей`,
      'data-testid': `ind-${id}-n`,
    });
    input.addEventListener('input', () => {
      const n = period(input.valueAsNumber);
      attr(input, 'aria-invalid', n === null ? 'true' : null);
      if (n === null) return;
      prefs.n[id] = n;
      // Меняешь период — значит, хочешь видеть линию.
      prefs.on[id] = true;
      this.host.applyPrefs();
    });
    input.addEventListener('change', () => {
      input.value = String(prefs.n[id]);
      attr(input, 'aria-invalid', null);
    });
    return input;
  }

  setIntervals(set: readonly Interval[], per: number): void {
    this.intervals.replaceChildren(
      ...set.map((i) =>
        h(
          'button',
          { type: 'button', 'data-testid': `interval-${i.bars}`, 'data-bars': i.bars, onclick: () => this.host.setInterval(i.bars) },
          i.label,
        ),
      ),
    );
    this.showInterval(per);
  }

  showInterval(per: number): void {
    for (const b of this.intervals.children) attr(b, 'aria-pressed', String(b.getAttribute('data-bars') === String(per)));
  }

  showPrefs(): void {
    const { kind, on } = this.host.prefs;
    for (const [k, b] of this.kinds) attr(b, 'aria-pressed', String(k === kind));
    for (const [i, b] of this.inds) attr(b, 'aria-pressed', String(on[i]));
    this.kindIcon.replaceChildren(glyph(kind));
    txt(this.kindName, KINDS.find((k) => k.id === kind)?.name ?? '');
    const n = INDICATORS.filter((i) => i.id !== 'volume' && on[i.id]).length;
    this.count.hidden = n === 0;
    txt(this.count, String(n));
  }

  showDrawing(active: boolean, some: boolean): void {
    attr(this.tools, 'data-on', active ? '1' : null);
    this.clear.disabled = !some;
  }

  showFull(on: boolean): void {
    this.full.replaceChildren(glyph(on ? 'shrink' : 'grow'));
    const name = on ? 'Свернуть график' : 'На весь экран';
    attr(this.full, 'aria-label', name);
    attr(this.full, 'title', name);
    attr(this.full, 'aria-pressed', String(on));
  }
}
