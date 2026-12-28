import type { RoundOutcome } from '../../game/profile';
import type { Debrief } from '../../worker/protocol';
import { h } from '../dom';
import { type Fmt, num, pct } from '../format';
import { goalRow } from './goals';

/** Итог особого раунда: условия, счёт с боссом, новые достижения. */
export function verdict(d: Debrief, out: RoundOutcome): HTMLElement | null {
  const r = d.round;
  if (!r && out.unlocked.length === 0) return null;
  return h(
    'section',
    { class: 'wide outcome', 'data-testid': 'debrief-outcome' },
    r
      ? h(
          'div',
          null,
          h('h3', { 'data-testid': 'round-verdict', 'data-tone': r.passed ? 'up' : 'down' }, r.passed ? (out.firstPass ? 'Пройдено впервые' : 'Пройдено') : d.full ? 'Условия не выполнены' : 'Раунд закончен досрочно и не засчитан'),
          h('ul', { class: 'goals__list' }, ...r.goals.map((g) => goalRow(g, true))),
          r.boss ? h('p', { class: 'num' }, `${r.boss.name}: ${pct(r.boss.ret)} за раунд, ты: ${pct(d.ret)}.`) : null,
        )
      : null,
    out.unlocked.length > 0
      ? h('div', { 'data-testid': 'debrief-awards' }, h('h3', null, out.unlocked.length === 1 ? 'Новое достижение' : 'Новые достижения'), h('ul', { class: 'awards' }, ...out.unlocked.map((a) => h('li', { class: 'award', 'data-done': '1' }, h('b', null, a.name), h('span', null, a.about)))))
      : null,
  );
}

/** Четыре числа о том, как прошёл раунд. */
export function roundStats(d: Debrief, fmt: Fmt): HTMLElement {
  const diff = d.endShares - d.startShares;
  const row = (id: string, k: string, v: string, note: string): HTMLElement =>
    h('div', { 'data-testid': `stat-${id}` }, h('dt', null, k), h('dd', null, h('b', null, v), h('span', null, note)));
  return h(
    'section',
    { class: 'wide' },
    h('h3', null, 'Как прошёл раунд'),
    h(
      'dl',
      { class: 'rstats num' },
      row('drawdown', 'Просадка', fmt.money(d.drawdown), 'наибольшее падение прибыли'),
      row('win', 'Прибыльных сделок', d.fillCount > 0 ? pct(d.winShare, 0, false) : '0', `из ${num(d.fillCount)}`),
      row('stock', 'Запас акций', fmt.qty(d.endShares), diff === 0 ? 'как на старте' : `${fmt.qty(diff, true)} к старту`),
      row('ret', 'Доходность', pct(d.ret), 'от стартового капитала'),
    ),
  );
}
