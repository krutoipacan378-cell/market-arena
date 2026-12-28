import { WHALES } from '../../sim/desk/cast';
import { DAY_MS } from '../../sim/desk/quant-desk';
import { MODELS } from '../../sim/desk/signals';
import type { DeskReport } from '../../worker/protocol';
import { attr, h, key } from '../dom';
import { num, pct, plural, tone } from '../format';
import { sheet } from '../screens/dialog';
import { ledgerTable, PnlCurve } from './pnl';
import type { DayResult } from './save';
import { big, shares, SOURCE_NAME } from './units';

/** Один вывод из цифр дня: что помогло и что стоит поменять завтра. */
function lesson(r: DeskReport): string {
  const by = [...r.ledgers].filter((l) => l.fills > 0).sort((a, b) => b.pnl - a.pnl);
  const best = by[0];
  const worst = by.at(-1);
  if (!best || !worst) return 'Сегодня ты не торговал. Начни с маркет-мейкера: он зарабатывает на спреде, пока ты отвечаешь китам.';
  const out: string[] = [];
  if (best.pnl > 0) out.push(`Больше всего принёс источник «${SOURCE_NAME[best.source].toLowerCase()}»: ${big(best.pnl, true)}.`);
  if (worst.pnl < 0) {
    out.push(
      {
        maker: `Маркет-мейкер потерял ${big(-worst.pnl)}: его цены забирали перед движением. Попробуй шире цены или меньше объём.`,
        alpha: `Альфа-робот потерял ${big(-worst.pnl)}: сними долю с моделей, у которых точность «шум» или «ошибается».`,
        block: `На блоках потеряно ${big(-worst.pnl)}: киты знали больше. Давай им шире цены или спрашивай, весь ли это объём.`,
        manual: `Ручные сделки стоили ${big(-worst.pnl)}. По рынку платишь спред и комиссию, выгоднее ставить заявки или раздавать частями.`,
      }[worst.source],
    );
  }
  if (Math.abs(r.endPosition) > 300) out.push(`Ты ушёл домой с позицией ${shares(r.endPosition, true)} акций. Ночью ею управляет не деск, а удача.`);
  return out.join(' ');
}

export function openReport(r: DeskReport, days: readonly DayResult[], act: { next(): void; menu(): void }): void {
  const n = days.length;
  const total = days.reduce((s, d) => s + d.pnl, 0);
  const s = sheet({ id: 'desk-report', title: r.full ? `День ${n} закрыт` : `День ${n} закрыт досрочно`, wide: true, locked: true });
  const curve = new PnlCurve(DAY_MS);
  curve.points = [...r.curve];
  const ledger = ledgerTable();
  ledger.update(r.ledgers);
  const fact = (k: string, v: string, t?: number): HTMLElement => {
    const b = h('dd', null, v);
    if (t !== undefined) attr(b, 'data-tone', tone(Math.round(t)));
    return h('div', null, h('dt', null, k), b);
  };
  const models = MODELS.flatMap((m) => {
    const x = r.models.find((y) => y.id === m.id);
    if (!x) return [];
    return [h('tr', null, h('th', { scope: 'row' }, m.name), h('td', null, x.n < 60 ? 'мало данных' : pct(x.hit, 0, false)), h('td', null, x.n < 60 ? '' : num(x.ic, 2)), h('td', { 'data-tone': tone(Math.round(x.paper)) }, big(x.paper, true)))];
  });
  const whales = WHALES.flatMap((w) => {
    const x = r.whales.find((y) => y.id === w.id);
    if (!x) return [];
    const said = x.kept + x.broken;
    return [h('tr', null, h('th', { scope: 'row' }, w.name), h('td', null, String(x.trust)), h('td', null, said > 0 ? `${x.kept} из ${said}` : 'не проверено'), h('td', { 'data-tone': tone(Math.round(x.edge)) }, x.deals > 0 ? big(x.edge, true) : 'сделок не было'))];
  });
  const table = (cols: readonly string[], rows: readonly HTMLElement[]): HTMLElement => h('table', { class: 'ledger num' }, h('thead', null, h('tr', null, ...cols.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', null, ...rows));
  s.el.classList.add('report');
  s.body.append(
    h(
      'div',
      { class: 'report__top num' },
      h('b', { class: 'report__sum', 'data-tone': tone(Math.round(r.pnl)), 'data-testid': 'report-pnl' }, big(r.pnl, true)),
      h('p', null, lesson(r)),
      h('dl', { class: 'report__facts' }, fact('Просадка', big(r.drawdown)), fact('Самая большая позиция', shares(r.maxPosition)), fact('Оборот', shares(r.volume)), fact(`Всего за ${n} ${plural(n, 'день', 'дня', 'дней')}`, big(total, true), total)),
    ),
    curve.el,
    h('section', null, h('h3', null, 'Откуда прибыль'), h('div', { class: 'scroll' }, ledger.el)),
    h(
      'div',
      { class: 'report__pair' },
      h('section', null, h('h3', null, 'Модели'), h('div', { class: 'scroll' }, table(['Модель', 'Угадала', 'IC', 'На бумаге'], models))),
      h('section', null, h('h3', null, 'Киты'), h('div', { class: 'scroll' }, table(['Кто', 'Доверие', 'Сдержал слово', 'Блоки тебе'], whales))),
    ),
  );
  const leave = (fn: () => void) => (): void => {
    curve.dispose();
    s.close();
    fn();
  };
  s.el.append(h('footer', { class: 'sheet__foot' }, key('Следующий день', { id: 'report-next', kind: 'primary', onclick: leave(act.next) }), key('В меню', { id: 'report-menu', onclick: leave(act.menu) })));
  requestAnimationFrame(() => curve.draw());
}

/** Первое утро на работе: что делать и на чём здесь зарабатывают. */
export function openBrief(onClose: () => void): void {
  const s = sheet({ id: 'desk-brief', title: 'Твоя книга: 500 млн $', onClose });
  const step = (name: string, text: string): HTMLElement => h('li', null, h('h3', null, name), h('p', null, text));
  const go = key('Начать день', { id: 'brief-go', kind: 'primary', onclick: () => s.close() });
  s.body.append(
    h('p', null, 'Ты квант в фирме «Харроу и Вэйн». День длится 10 минут. Прибыль считается только с твоих сделок, рост рынка сам по себе не засчитают.'),
    h(
      'ul',
      { class: 'dbrief' },
      step('Включи роботов', 'Маркет-мейкер зарабатывает на спреде, альфа-робот торгует по прогнозу моделей. Проверяй модели на истории, прежде чем доверить им деньги.'),
      step('Отвечай китам', 'Пять крупных инвесторов просят цену на блоки до 150 млн $. Они двигают рынок, но не всегда говорят правду. Смотри, кто держит слово.'),
      step('Следи за позицией', 'Лимит 1 млн акций в каждую сторону. При убытке 2 млн $ роботы выключатся. Лишнее раздай за минуту или закрой сразу.'),
    ),
  );
  s.el.append(h('footer', { class: 'sheet__foot' }, go));
  go.focus();
}

/** Уйти посреди дня можно двумя способами, и игрок должен знать, чем они отличаются. */
export function openLeave(act: { finish(): void; quit(): void; stay(): void }): void {
  let done = false;
  const s = sheet({ id: 'desk-leave', title: 'Закончить день?', onClose: () => !done && act.stay() });
  const go = (fn: () => void) => (): void => {
    done = true;
    s.close();
    fn();
  };
  s.body.append(h('p', null, 'Можно закрыть день сейчас: результат запишется, киты всё запомнят. Или выйти без записи, как будто этого дня не было.'));
  s.el.append(h('footer', { class: 'sheet__foot' }, key('Закрыть день', { id: 'leave-finish', kind: 'primary', onclick: go(act.finish) }), key('Выйти без записи', { id: 'leave-quit', onclick: go(act.quit) }), key('Остаться', { id: 'leave-stay', kind: 'quiet', onclick: () => s.close() })));
}
