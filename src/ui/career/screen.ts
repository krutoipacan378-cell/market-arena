import { ACHIEVEMENTS } from '../../game/achievements';
import { bossNeeds, type Profile, today } from '../../game/profile';
import { eventSpec } from '../../sim/events/catalog';
import { BOSS_ROUNDS, CAREER, dailyRound, type RoundSpec } from '../../sim/rounds';
import { h, key } from '../dom';
import { num, plural } from '../format';
import { sheet } from '../screens/dialog';
import { look } from '../theme';
import { roundTitle } from './goals';

export type CareerTab = 'career' | 'boss' | 'daily' | 'awards';
const TABS: readonly (readonly [CareerTab, string])[] = [
  ['career', 'Карьера'],
  ['boss', 'Боссы'],
  ['daily', 'Испытание дня'],
  ['awards', 'Достижения'],
];

const minutes = (r: RoundSpec): string => {
  const m = r.durationMs / 60_000;
  return `${m} ${plural(m, 'минута', 'минуты', 'минут')}`;
};

/** Карьера, боссы, испытание дня и достижения. Нажатие «Начать» закрывает окно и запускает раунд. */
export function openCareer(profile: Profile, onStart: (round: string) => void, first: CareerTab = 'career'): void {
  const s = sheet({ id: 'career', title: 'Карьера', wide: true });
  s.body.classList.add('career');
  const pane = h('div', { class: 'career__pane' });
  const start = (id: string): void => {
    s.close();
    onStart(id);
  };

  const best = (id: string): string => {
    const b = profile.best(id);
    if (!b) return 'Ещё не играл';
    return `Лучший результат ${num(b.result / 100, 2, true)}\u00a0$, ${b.tries} ${plural(b.tries, 'попытка', 'попытки', 'попыток')}`;
  };

  const brief = (r: RoundSpec, locked: string | null): HTMLElement =>
    h(
      'article',
      { class: 'brief', 'data-testid': 'round-brief' },
      r.boss ? h('i', { class: 'brief__boss', style: `background:${look(r.boss.strategyId).color}`, 'aria-hidden': 'true' }) : null,
      h('h3', null, r.kind === 'career' ? r.name : roundTitle(r)),
      h('p', { class: 'brief__hint' }, r.hint),
      r.boss ? h('p', { class: 'brief__style' }, look(r.boss.strategyId).description) : null,
      h('h4', null, 'Условия'),
      h('ul', { class: 'brief__goals' }, ...r.goals.map((g) => h('li', null, g.text))),
      h(
        'p',
        { class: 'brief__facts num' },
        `${minutes(r)}. ${num(r.cash / 100)}\u00a0$ и ${r.shares} акций на счёте.`,
        r.kind === 'daily' ? ` Сегодня: ${r.events.map((e) => eventSpec(e.event).name.toLowerCase()).join(', ')}.` : '',
      ),
      locked
        ? h('p', { class: 'brief__lock', 'data-testid': 'round-locked' }, locked)
        : h('div', { class: 'brief__go' }, key(profile.passed(r.id) ? 'Сыграть ещё раз' : 'Начать', { id: 'round-go', kind: 'primary', onclick: () => start(r.id) }), h('span', { class: 'num' }, best(r.id))),
    );

  /** Список слева, выбранный раунд справа. */
  const pickList = (rounds: readonly RoundSpec[], chosen: RoundSpec, lock: (r: RoundSpec, i: number) => string | null): void => {
    const side = h('div', { class: 'career__brief' });
    const items = rounds.map((r, i) => {
      const locked = lock(r, i);
      const state = profile.passed(r.id) ? 'пройдено' : locked ? 'закрыто' : 'открыто';
      return h(
        'button',
        {
          type: 'button',
          class: 'cstep',
          'data-testid': `round-${r.id}`,
          'data-state': profile.passed(r.id) ? 'done' : locked ? 'locked' : 'open',
          onclick: () => show(i, true),
        },
        r.boss ? h('i', { class: 'dot', style: `background:${look(r.boss.strategyId).color}` }) : h('span', { class: 'cstep__n num' }, String(i + 1)),
        h('b', null, r.role || r.name),
        h('span', { class: 'cstep__state' }, state),
      );
    });
    const show = (i: number, tapped: boolean): void => {
      const r = rounds[i] as RoundSpec;
      items.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
      side.replaceChildren(brief(r, lock(r, i)));
      // На телефоне описание ниже списка: показать его после нажатия.
      if (tapped) side.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    };
    pane.replaceChildren(h('div', { class: 'career__list' }, ...items), side);
    show(rounds.indexOf(chosen), false);
  };

  const render: Record<CareerTab, () => void> = {
    career: () => pickList(CAREER, CAREER.find((r) => !profile.passed(r.id)) ?? (CAREER.at(-1) as RoundSpec), (r, i) => (profile.open(r.id) ? null : `Сначала пройди ступень ${i}: «${(CAREER[i - 1] as RoundSpec).role}».`)),
    boss: () =>
      pickList(BOSS_ROUNDS, BOSS_ROUNDS.find((r) => !profile.passed(r.id) && profile.open(r.id)) ?? (BOSS_ROUNDS[0] as RoundSpec), (r, i) => {
        if (profile.open(r.id)) return null;
        const n = bossNeeds(i);
        return `Откроется после ${n} ${plural(n, 'ступени', 'ступеней', 'ступеней')} карьеры, пройдено ${profile.careerDone}.`;
      }),
    daily: () => {
      const r = dailyRound(today());
      pane.replaceChildren(
        h('div', { class: 'career__brief career__brief--solo' }, h('p', { class: 'brief__hint' }, 'Сегодня у всех один и тот же рынок. Завтра будет другой. Попыток сколько угодно, в счёт идёт лучшая.'), brief(r, null)),
      );
    },
    awards: () => {
      const got = ACHIEVEMENTS.filter((a) => profile.has(a.id)).length;
      pane.replaceChildren(
        h(
          'div',
          { class: 'career__awards' },
          h('p', { class: 'num', 'data-testid': 'awards-count' }, `Получено ${got} из ${ACHIEVEMENTS.length}`),
          h(
            'ul',
            { class: 'awards' },
            ...ACHIEVEMENTS.map((a) =>
              h('li', { class: 'award', 'data-done': profile.has(a.id) ? '1' : undefined }, h('b', null, a.name), h('span', null, a.about), h('span', { class: 'award__state' }, profile.has(a.id) ? 'Получено' : 'Ещё нет')),
            ),
          ),
        ),
      );
    },
  };

  const tabs = TABS.map(([id, name]) =>
    h('button', { type: 'button', 'data-testid': `career-tab-${id}`, 'aria-pressed': 'false', onclick: () => open(id) }, name),
  );
  const open = (id: CareerTab): void => {
    TABS.forEach(([t], i) => tabs[i]?.setAttribute('aria-pressed', String(t === id)));
    render[id]();
    s.body.scrollTop = 0;
  };
  s.body.append(h('div', { class: 'seg career__tabs', role: 'group', 'aria-label': 'Разделы' }, ...tabs), pane);
  open(first);
}
