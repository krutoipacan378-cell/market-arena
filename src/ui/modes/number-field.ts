import { h } from '../dom';
import { parseNum } from '../format';

export interface FieldSpec {
  readonly id: string;
  readonly label: string;
  /** Сколько единиц движка в одной единице экрана. */
  readonly scale: number;
  readonly digits: number;
  readonly step: number;
  readonly min: number;
  readonly max?: number;
  readonly hotUp?: string;
  readonly hotDown?: string;
  readonly aria: string;
  onChange(v: number): void;
}

/** Число с кнопками «меньше» и «больше», удержанием и вводом с клавиатуры. */
export class NumberField {
  readonly el: HTMLElement;
  readonly input: HTMLInputElement;
  private v = 0;

  constructor(private readonly s: FieldSpec) {
    this.input = h('input', {
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      'aria-label': s.aria,
      'data-testid': `${s.id}-input`,
    });
    this.input.addEventListener('focus', () => this.input.select());
    this.input.addEventListener('change', () => this.commit());
    this.el = h(
      'div',
      { class: 'field' },
      h('span', { class: 'field__label' }, s.label),
      h('div', { class: 'field__row' }, this.button(-1), this.input, this.button(1)),
    );
  }

  private button(dir: 1 | -1): HTMLButtonElement {
    const s = this.s;
    const hot = dir > 0 ? s.hotUp : s.hotDown;
    const b = h(
      'button',
      {
        type: 'button',
        class: 'field__btn',
        'aria-label': `${s.aria}: ${dir > 0 ? 'больше' : 'меньше'}`,
        'aria-keyshortcuts': hot,
        'data-testid': `${s.id}-${dir > 0 ? 'up' : 'down'}`,
      },
      dir > 0 ? '+' : '\u2212',
      hot ? h('kbd', { 'aria-hidden': 'true' }, hot) : null,
    );
    let wait = 0;
    let held = false;
    const stop = (): void => clearTimeout(wait);
    b.addEventListener('pointerdown', () => {
      held = false;
      const again = (): void => {
        held = true;
        this.nudge(dir);
        wait = window.setTimeout(again, 70);
      };
      wait = window.setTimeout(again, 380);
    });
    for (const e of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(e, stop);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (!held) this.nudge(dir);
      held = false;
    });
    return b;
  }

  get value(): number {
    return this.v;
  }

  /** Показать значение, не трогая поле, пока в нём печатают. */
  set(v: number): void {
    this.v = this.clamp(v);
    if (document.activeElement !== this.input) this.show();
  }

  private show(): void {
    const s = (this.v / this.s.scale).toFixed(this.s.digits).replace('.', ',');
    if (this.input.value !== s) this.input.value = s;
  }

  private clamp(v: number): number {
    return Math.min(this.s.max ?? 1e12, Math.max(this.s.min, Math.round(v)));
  }

  nudge(dir: number): void {
    // Объём шагает по круглым числам, цена по одному центу.
    const { step } = this.s;
    const next = this.v + dir * step;
    this.v = this.clamp(step > 1 ? (dir > 0 ? Math.floor(next / step) : Math.ceil(next / step)) * step : next);
    this.show();
    this.s.onChange(this.v);
  }

  /** Забрать набранное. Мусор откатывается к прежнему числу. */
  commit(): void {
    const n = parseNum(this.input.value);
    if (Number.isFinite(n)) {
      const v = this.clamp(n * this.s.scale);
      if (v !== this.v) {
        this.v = v;
        this.s.onChange(v);
      }
    }
    this.show();
  }
}
