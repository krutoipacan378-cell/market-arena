import { LEVELS } from '../../sim/mixes';
import type { Level } from '../../worker/protocol';
import { h } from '../dom';
import { num, plural } from '../format';
import type { Store } from '../store';
import { sheet } from './dialog';

const crash = (p: number): string => (p === 0 ? 'Обвала не будет' : p < 0.4 ? 'Обвал возможен' : 'Обвал вероятен');

/** Выбор сложности. Нажатие сразу начинает раунд. */
export function openLevels(store: Store, onPick: (l: Level) => void): void {
  const s = sheet({ id: 'levels', title: 'Выбери рынок' });
  s.body.append(
    ...(['easy', 'normal', 'hard'] as const).map((id, i) => {
      const l = LEVELS[id];
      const best = store.best(id);
      const sec = l.followMs / 1000;
      return h(
        'button',
        {
          type: 'button',
          class: 'level',
          'data-testid': `level-${id}`,
          autofocus: i === 0,
          onclick: () => {
            s.close();
            onPick(id);
          },
        },
        h('span', { class: 'level__heat', 'aria-hidden': 'true' }, ...[0, 1, 2].map((n) => h('i', { 'data-on': n <= i ? '1' : undefined }))),
        h('b', null, l.name),
        h('span', { class: 'level__hint' }, l.hint),
        h(
          'span',
          { class: 'level__facts num' },
          h('span', null, crash(l.crashChance)),
          h('span', null, `Цены следуют за рынком раз в ${sec} ${plural(sec, 'секунду', 'секунды', 'секунд')}`),
        ),
        h('span', { class: 'level__best num' }, best ? `Рекорд ${num(best.pnl / 100, 2, true)} $` : 'Рекорда пока нет'),
      );
    }),
  );
}
