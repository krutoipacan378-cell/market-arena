import type { HistoryMeta, ReplayResult } from '../../worker/protocol';
import { h, key } from '../dom';
import { type Fmt, num, pct, plural, tone } from '../format';
import { look } from '../theme';
import { sheet } from './dialog';

export function openReplayResult(
  r: ReplayResult,
  fmt: Fmt,
  meta: HistoryMeta | undefined,
  isNew: boolean,
  unlocked: readonly string[],
  act: { again(): void; other(): void; menu(): void },
): void {
  const s = sheet({ id: 'replay-result', title: 'Итог', wide: true, locked: true });
  const leave = (fn: () => void) => (): void => {
    s.close();
    fn();
  };
  const diff = r.ret - r.holdRet;
  const max = Math.max(Math.abs(r.ret), Math.abs(r.holdRet), 0.0001);
  const versus = (label: string, v: number, you: boolean): HTMLElement =>
    h(
      'div',
      { class: `versus${you ? ' versus--you' : ''}` },
      h('span', null, label),
      h('b', null, pct(v)),
      h('span', { class: 'versus__bar', 'aria-hidden': 'true' }, h('i', { 'data-tone': tone(v), style: `transform:scaleX(${(Math.abs(v) / max).toFixed(3)})` })),
    );
  s.body.append(
    h(
      'section',
      { class: 'verdictbig num' },
      h('b', { class: 'verdictbig__sum', 'data-tone': tone(r.ret), 'data-testid': 'replay-ret' }, pct(r.ret)),
      h('p', null, `${fmt.money(r.startEquity, { digits: 0 })} превратились в ${fmt.money(r.equity, { digits: 0 })}. ${r.rank}-е место из ${r.total}.`),
      isNew ? h('p', { class: 'verdictbig__new' }, 'Лучший результат в этой истории') : null,
      unlocked.length > 0 ? h('p', { class: 'verdictbig__new', 'data-testid': 'replay-awards' }, `Новое достижение: ${unlocked.join(', ')}`) : null,
    ),
    h(
      'section',
      { class: 'num', 'data-testid': 'replay-versus' },
      h('h3', null, 'Ты против «купил и держал»'),
      versus('Ты', r.ret, true),
      versus('Купил и держал', r.holdRet, false),
      h(
        'p',
        null,
        r.fillCount === 0
          ? 'Ты не сделал ни одной сделки, поэтому деньги просто пролежали на счёте.'
          : Math.abs(diff) < 0.0005
            ? 'Результат почти такой же, как у того, кто купил в начале и ничего не делал.'
            : diff > 0
              ? `Ты обошёл простое ожидание на ${num(diff * 100, 2)} п. п.`
              : `Купить и держать было выгоднее на ${num(-diff * 100, 2)} п. п.`,
      ),
      h('p', { class: 'card__hint' }, `${num(r.fillCount)} ${plural(r.fillCount, 'сделка', 'сделки', 'сделок')}, комиссии ${fmt.money(r.fees)}.`),
    ),
    h(
      'section',
      { class: 'num', 'data-testid': 'replay-strategies' },
      h('h3', null, 'Лучшие стратегии ботов'),
      h(
        'ol',
        { class: 'top5' },
        ...r.strategies.slice(0, 5).map((x) => h('li', null, h('i', { class: 'dot', style: `background:${look(x.strategyId).color}` }), h('span', null, look(x.strategyId).name), h('b', { 'data-tone': tone(x.avgRet) }, pct(x.avgRet)))),
      ),
    ),
    h('p', { class: 'card__hint wide' }, `Реальная история${meta ? `: ${meta.coin}, ${meta.title}. Источник: ${meta.source}` : ''}. Спред рассчитан моделью.`),
  );
  s.el.append(
    h(
      'footer',
      { class: 'sheet__foot' },
      key('Ещё раз', { id: 'replay-again', kind: 'primary', onclick: leave(act.again) }),
      key('Другая история', { id: 'replay-other', onclick: leave(act.other) }),
      key('В меню', { id: 'replay-menu', onclick: leave(act.menu) }),
    ),
  );
}
