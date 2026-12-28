import { eventSpec } from '../../../sim/events/catalog';
import type { ScenarioStep } from '../../../sim/events/scenarios';
import { attr, h, icon, txt } from '../../dom';
import { clock, pct } from '../../format';
import { fitStep } from './scenario-store';

/** Высота дорожки: пальцу нужно больше места, чем мыши. */
const laneH = (): number => (innerWidth < 1024 ? 46 : 34);
const TICKS = [10, 15, 30, 60, 120, 300];

const spanOf = (steps: readonly ScenarioStep[]): number => {
  const end = steps.reduce((m, s) => Math.max(m, s.at + s.seconds), 0);
  return Math.max(120, Math.ceil((end + 20) / 30) * 30);
};

/** Разложить по дорожкам так, чтобы полоски не накладывались. */
export function lanes(steps: readonly ScenarioStep[], gap = 0): number[] {
  const out = steps.map(() => 0);
  const ends: number[] = [];
  const order = steps.map((s, i) => ({ s, i })).sort((a, b) => a.s.at - b.s.at || a.i - b.i);
  for (const { s, i } of order) {
    let lane = ends.findIndex((e) => e + gap <= s.at);
    if (lane < 0) lane = ends.length;
    ends[lane] = s.at + s.seconds;
    out[i] = lane;
  }
  return out;
}

const describe = (s: ScenarioStep): string =>
  `${eventSpec(s.event).name}: начало ${clock(s.at * 1000)}, длится ${s.seconds} с, сила ${pct(s.power, 0, false)}`;

export interface TimelineActions {
  pick(i: number): void;
  change(i: number, s: ScenarioStep): void;
  remove(i: number): void;
}

/** Таймлайн сценария: полоски можно двигать и растягивать мышью, пальцем и с клавиатуры. */
export class Timeline {
  readonly el: HTMLElement;
  private readonly plane = h('div', { class: 'tl__plane' });
  private readonly ruler = h('div', { class: 'tl__ruler num', 'aria-hidden': 'true' });
  private readonly track = h('div', { class: 'tl__track', role: 'group', 'aria-label': 'События сценария' });
  private span = 120;
  private steps: readonly ScenarioStep[] = [];

  constructor(private readonly act: TimelineActions) {
    this.plane.append(this.ruler, this.track);
    this.el = h('div', { class: 'tl', 'data-testid': 'scenario-timeline', tabindex: -1 }, this.plane);
  }

  /** keep: шкалу не менять, пока полоску тянут, иначе она убежит из-под пальца. */
  draw(steps: readonly ScenarioStep[], picked: number, keep = false): void {
    this.steps = steps;
    if (!keep) this.span = spanOf(steps);
    const { span } = this;
    this.plane.style.minWidth = `${Math.round(span * 3)}px`;
    const tick = TICKS.find((t) => span / t <= 9) ?? 300;
    this.ruler.replaceChildren(
      ...Array.from({ length: Math.floor(span / tick) + 1 }, (_, i) => h('span', { style: `left:${((i * tick) / span) * 100}%` }, clock(i * tick * 1000))),
    );
    const row = lanes(steps);
    this.track.style.height = `${Math.max(3, Math.max(0, ...row) + 1) * laneH() + 6}px`;
    this.track.style.setProperty('--tick', `${(tick / span) * 100}%`);
    // Полоски переиспользуются: пока одну тянут, она не должна исчезнуть.
    while (this.track.childElementCount > steps.length) this.track.lastElementChild?.remove();
    steps.forEach((s, i) => {
      const el = (this.track.children[i] as HTMLElement | undefined) ?? this.track.appendChild(this.block(i));
      const spec = eventSpec(s.event);
      el.style.left = `${(s.at / span) * 100}%`;
      el.style.width = `${(s.seconds / span) * 100}%`;
      el.style.top = `${(row[i] ?? 0) * laneH() + 4}px`;
      attr(el, 'data-tone', spec.tone);
      attr(el, 'aria-pressed', String(i === picked));
      attr(el, 'aria-label', describe(s));
      attr(el, 'title', describe(s));
      const label = el.firstElementChild;
      if (label) txt(label, spec.name);
      el.style.setProperty('--power', String(s.power));
    });
  }

  focus(i: number): void {
    (this.track.children[i] as HTMLElement | undefined)?.focus();
  }

  private block(i: number): HTMLElement {
    const el = h('button', { type: 'button', class: 'tl__step', 'data-testid': 'scenario-step' }, h('span', null, ''), h('i', { class: 'tl__edge', 'aria-hidden': 'true' }));
    el.addEventListener('click', () => this.act.pick(i));
    el.addEventListener('pointerdown', (e) => {
      const from = this.steps[i];
      if (e.button !== 0 || !from) return;
      const stretch = (e.target as Element).classList.contains('tl__edge');
      const perPx = this.span / this.track.getBoundingClientRect().width;
      const x0 = e.clientX;
      const scroll0 = this.el.scrollLeft;
      el.setPointerCapture(e.pointerId);
      this.act.pick(i);
      const move = (m: PointerEvent): void => {
        const d = Math.round((m.clientX - x0 + this.el.scrollLeft - scroll0) * perPx);
        const next = fitStep(stretch ? { ...from, seconds: from.seconds + d } : { ...from, at: Math.min(this.span - 5, from.at + d) });
        this.act.change(i, next);
        this.draw(this.steps, i, true);
      };
      el.addEventListener('pointermove', move);
      el.addEventListener(
        'lostpointercapture',
        () => {
          el.removeEventListener('pointermove', move);
          this.draw(this.steps, i);
        },
        { once: true },
      );
    });
    el.addEventListener('keydown', (e) => {
      const s = this.steps[i];
      if (!s) return;
      if (e.code === 'Delete' || e.code === 'Backspace') {
        e.preventDefault();
        this.act.remove(i);
        return;
      }
      const x = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: { at: s.at - x }, ArrowRight: { at: s.at + x }, ArrowDown: { seconds: s.seconds - x }, ArrowUp: { seconds: s.seconds + x } }[e.code];
      if (!d) return;
      e.preventDefault();
      this.act.change(i, fitStep({ ...s, ...d }));
      this.draw(this.steps, i);
    });
    return el;
  }

  set list(steps: readonly ScenarioStep[]) {
    this.steps = steps;
  }
}

/** Маленький таймлайн идущего сценария: где мы сейчас и что дальше. */
export class ScenarioProgress {
  readonly el: HTMLElement;
  private readonly name = h('b', null, ' ');
  private readonly next = h('span', null, ' ');
  private readonly bars = h('div', { class: 'run__bars', 'aria-hidden': 'true' });
  private readonly cursor = h('i', { class: 'run__now' });
  private steps: readonly ScenarioStep[] = [];
  private span = 1;

  constructor(onStop: () => void) {
    this.el = h(
      'div',
      { class: 'run num', hidden: true, 'data-testid': 'scenario-progress' },
      h('p', { class: 'run__head' }, this.name, this.next, h('button', { type: 'button', class: 'run__stop', 'aria-label': 'Закончить сценарий и начать рынок без него', title: 'Рынок без сценария', onclick: onStop }, icon('close'))),
      this.bars,
    );
  }

  begin(name: string | null, steps: readonly ScenarioStep[]): void {
    this.el.hidden = name === null;
    if (name === null) return;
    this.steps = [...steps].sort((a, b) => a.at - b.at);
    this.span = spanOf(steps);
    txt(this.name, name);
    const row = lanes(this.steps);
    this.bars.style.height = `${(Math.max(0, ...row) + 1) * 7 + 3}px`;
    this.bars.replaceChildren(
      ...this.steps.map((s, i) =>
        h('i', {
          class: 'run__step',
          'data-tone': eventSpec(s.event).tone,
          title: describe(s),
          style: `left:${(s.at / this.span) * 100}%;width:${(s.seconds / this.span) * 100}%;top:${(row[i] ?? 0) * 7 + 2}px`,
        }),
      ),
      this.cursor,
    );
  }

  update(elapsedMs: number): void {
    if (this.el.hidden) return;
    const t = elapsedMs / 1000;
    this.cursor.style.left = `${Math.min(100, (t / this.span) * 100).toFixed(2)}%`;
    const soon = this.steps.find((s) => s.at > t);
    const live = this.steps.some((s) => s.at <= t && t < s.at + s.seconds);
    txt(this.next, soon ? `дальше «${eventSpec(soon.event).name}» через ${clock(Math.ceil(soon.at - t) * 1000)}` : live ? 'идёт последнее событие' : 'сценарий пройден');
  }
}
