import { h, txt } from './dom';

export interface RangeSpec {
  readonly id: string;
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  /** Значение для глаз и для экранного диктора. */
  format(v: number): string;
  onInput(v: number): void;
}

/** Ползунок с подписью и значением в одной строке. */
export class Range {
  readonly el: HTMLLabelElement;
  readonly input: HTMLInputElement;
  private readonly out = h('b', null, ' ');

  constructor(private readonly s: RangeSpec) {
    this.input = h('input', { type: 'range', min: s.min, max: s.max, step: s.step, 'aria-label': s.label, 'data-testid': s.id });
    this.input.addEventListener('input', () => {
      this.show();
      s.onInput(this.value);
    });
    this.el = h('label', { class: 'range num' }, h('span', { class: 'range__head' }, h('span', null, s.label), this.out), this.input);
    this.set(s.value);
  }

  get value(): number {
    return Number(this.input.value);
  }

  set(v: number): void {
    this.input.value = String(v);
    this.show();
  }

  limits(min: number, max: number, step = this.s.step): void {
    this.input.min = String(min);
    this.input.max = String(max);
    this.input.step = String(step);
  }

  /** Пользователь держит ползунок: чужие значения сейчас не подставлять. */
  get busy(): boolean {
    return this.input.matches(':active');
  }

  private show(): void {
    const s = this.s.format(this.value);
    txt(this.out, s);
    this.input.setAttribute('aria-valuetext', s);
    const share = (this.value - Number(this.input.min)) / Math.max(1e-9, Number(this.input.max) - Number(this.input.min));
    this.input.style.setProperty('--share', `${(share * 100).toFixed(1)}%`);
  }
}
