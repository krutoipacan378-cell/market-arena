import type { GoalState } from '../../worker/protocol';
import { type Goal, roundSpec, type RoundSpec } from '../../sim/rounds';
import { attr, h, txt } from '../dom';
import { num, pct } from '../format';

const usd = (cents: number): string => `${num(cents / 100, 2, true)}\u00a0$`;

/** Где игрок сейчас относительно условия. */
export function goalValue(g: GoalState): string {
  switch (g.metric) {
    case 'result':
      return usd(g.value);
    case 'drawdown':
      return `${num(g.value / 100, 2)}\u00a0$`;
    case 'fills':
      return `${num(g.value)} из ${num(g.target)}`;
    case 'uptime':
      return pct(g.value, 0, false);
    case 'stock':
      return `${num(g.value)}\u00a0шт.`;
    case 'rank':
      return `${num(g.value)}-е место`;
    case 'boss':
      return `${g.value >= 0 ? 'впереди' : 'позади'} на ${pct(Math.abs(g.value), 2, false)}`;
  }
}

/** Условие в одну строку: во время игры рядом с полями цен мало места. */
function brief(g: Goal): string {
  switch (g.metric) {
    case 'result':
      return g.target > 0 ? `Прибыль от ${num(g.target / 100)}\u00a0$` : 'Не в минусе';
    case 'drawdown':
      return `Просадка до ${num(g.target / 100)}\u00a0$`;
    case 'fills':
      return `Сделок от ${num(g.target)}`;
    case 'uptime':
      return `Обе заявки от ${pct(g.target, 0, false)}`;
    case 'stock':
      return `Запас ±${num(g.target)}\u00a0шт.`;
    case 'rank':
      return `Место не ниже ${num(g.target)}`;
    case 'boss':
      return 'Обогнать босса';
  }
}

/** Условие и отметка, выполнено ли оно. Отметка словом: цвет не единственный признак. */
export function goalRow(g: GoalState, final: boolean): HTMLElement {
  return h(
    'li',
    { class: 'goal', 'data-done': g.done ? '1' : undefined },
    h('i', { class: 'goal__mark', 'aria-hidden': 'true' }, g.done ? '✓' : final ? '✕' : ''),
    h('span', null, g.text),
    h('b', { class: 'num' }, goalValue(g)),
    h('span', { class: 'sr' }, g.done ? 'выполнено' : final ? 'не выполнено' : 'пока нет'),
  );
}

export const roundTitle = (r: RoundSpec): string =>
  r.kind === 'career' ? `${r.role}: ${r.name}` : r.kind === 'boss' ? `Босс: ${r.name}` : `Испытание дня: ${r.name}`;

/** Условия особого раунда над полями заявок. Обновляются по ходу игры. */
export class GoalsView {
  readonly el = h('section', { class: 'goals', 'data-testid': 'goals', hidden: true, 'aria-label': 'Условия раунда' });
  private readonly name = h('h3', null, ' ');
  private readonly list = h('ul', { class: 'goals__list' });
  private rows: { row: HTMLElement; mark: HTMLElement; value: HTMLElement }[] = [];

  constructor() {
    this.el.append(this.name, this.list);
  }

  /** Новый раунд: id из InitMsg.round или undefined у свободной игры. */
  begin(id: string | undefined): void {
    const spec = id === undefined ? undefined : roundSpec(id);
    this.el.hidden = !spec;
    this.rows = [];
    if (!spec) return;
    txt(this.name, roundTitle(spec));
    this.list.replaceChildren(
      ...spec.goals.map((g) => {
        const row = goalRow({ ...g, text: brief(g), value: 0, done: false }, false);
        row.title = g.text;
        const value = row.querySelector('b') as HTMLElement;
        txt(value, ' ');
        this.rows.push({ row, mark: row.querySelector('i') as HTMLElement, value });
        return row;
      }),
    );
  }

  update(goals: readonly GoalState[] | undefined): void {
    goals?.forEach((g, i) => {
      const r = this.rows[i];
      if (!r) return;
      txt(r.value, goalValue(g));
      txt(r.mark, g.done ? '✓' : ' ');
      attr(r.row, 'data-done', g.done ? '1' : null);
    });
  }
}
