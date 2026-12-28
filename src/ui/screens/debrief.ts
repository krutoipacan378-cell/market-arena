import type { RoundOutcome } from '../../game/profile';
import { today } from '../../game/profile';
import type { Debrief } from '../../worker/protocol';
import { saveCard } from '../career/card';
import { roundStats, verdict } from '../career/results';
import { RoundReplay } from '../career/round-replay';
import { PnlChart } from '../chart/pnl-chart';
import { h, key, txt } from '../dom';
import { clock, type Fmt, plural, tone } from '../format';
import { look } from '../theme';
import { sheet } from './dialog';

export interface DebriefView {
  /** Уровень или особый раунд словами. */
  readonly title: string;
  /** Строка о рекорде; пустая — не показывать. */
  readonly record: string;
  readonly isNew: boolean;
  readonly outcome: RoundOutcome;
}

/** Кнопки внизу. Что не передано, того на экране нет. */
export interface DebriefActions {
  again(): void;
  menu(): void;
  /** Свободная игра. */
  level?(): void;
  /** Следующая ступень карьеры. */
  next?(): void;
  /** Окно карьеры. */
  career?(): void;
}

type DealRow = Debrief['best'][number];

/** Разбор раунда по реальным сделкам. */
export function openDebrief(d: Debrief, fmt: Fmt, view: DebriefView, act: DebriefActions): void {
  const s = sheet({ id: 'debrief', title: 'Разбор раунда', wide: true, locked: true });
  const leave = (fn: () => void) => (): void => {
    chart?.dispose();
    replay.dispose();
    s.close();
    fn();
  };
  const money = (v: number, sign = true): string => fmt.money(v, { sign });
  const traded = d.fillCount > 0;
  const replay = new RoundReplay(d, fmt);
  const chart = d.curve.length > 1 ? new PnlChart(d, fmt) : null;

  const head = h(
    'section',
    { class: 'verdictbig num' },
    h('b', { class: 'verdictbig__sum', 'data-tone': tone(Math.round(d.result)), 'data-testid': 'debrief-pnl' }, money(Math.round(d.result))),
    h(
      'p',
      null,
      `${d.rank}-е место из ${d.total}. ${view.title}, ${d.fillCount} ${plural(d.fillCount, 'сделка', 'сделки', 'сделок')}, обе заявки стояли ${Math.round(d.uptime * 100)}\u00a0% времени.`,
    ),
    h(
      'p',
      { class: 'card__hint', 'data-testid': 'debrief-hold' },
      `Это прибыль от игры. Стартовые акции за раунд ${d.hold >= 0 ? 'подорожали' : 'подешевели'} на ${money(Math.abs(d.hold), false)}, весь счёт изменился на ${money(d.pnl)}.`,
    ),
    view.record ? h('p', { class: view.isNew ? 'verdictbig__new' : 'card__hint', 'data-testid': 'debrief-record' }, view.record) : null,
  );

  const advice = h('section', { class: 'advice wide', 'data-testid': 'debrief-advice' }, h('h3', null, 'Один совет'), h('p', null, d.advice));

  const parts = h(
    'section',
    null,
    h('h3', null, 'Откуда результат'),
    h(
      'dl',
      { class: 'parts num' },
      ...(
        [
          ['Спред: разница покупки и продажи', d.spread],
          ['Лишний запас: набрал или распродал', d.inventory],
          ['Комиссия бирже', -d.fees],
        ] as const
      ).map(([label, v]) => h('div', { class: 'part' }, h('dt', null, label), h('dd', null, h('b', { 'data-tone': tone(Math.round(v)) }, money(v))))),
      h('div', { class: 'part part--sum' }, h('dt', null, 'Итого от игры'), h('dd', null, h('b', null, money(Math.round(d.result))))),
    ),
  );

  const deal = (t: DealRow): HTMLElement =>
    h(
      'li',
      { class: 'case' },
      h(
        'p',
        { class: 'case__top num' },
        h('b', { 'data-tone': tone(t.result) }, money(t.result)),
        h('span', null, `${t.side === 'buy' ? '▲ Купил' : '▼ Продал'} ${fmt.qty(t.qty)} по ${fmt.price(t.price)}`),
        h('span', { class: 'case__who' }, h('i', { class: 'dot', style: `background:${look(t.strategyId).color}` }), t.botName),
        h('span', { class: 'case__time' }, clock(t.time)),
      ),
      h('p', null, t.why),
    );
  const list = (title: string, items: readonly DealRow[], none: string, id: string): HTMLElement =>
    h('section', { 'data-testid': id }, h('h3', null, title), items.length > 0 ? h('ul', { class: 'cases' }, ...items.map(deal)) : h('p', { class: 'card__hint' }, none));

  const rival = d.beatenBy;
  const beaten = h(
    'section',
    { class: 'rival', 'data-testid': 'debrief-rival' },
    h('h3', null, 'Кто тебя обыграл'),
    rival
      ? h(
          'div',
          null,
          h('p', { class: 'rival__name' }, h('i', { class: 'dot dot--big', style: `background:${look(rival.strategyId).color}` }), h('b', null, rival.name)),
          h('p', { class: 'card__hint' }, look(rival.strategyId).description),
          h('p', null, rival.why),
        )
      : h('p', { class: 'card__hint' }, 'Никто. Ни один бот не заработал на сделках с тобой.'),
  );

  const playback = h('section', { class: 'wide' }, h('h3', null, 'Повтор раунда'), replay.el);
  const outcome = verdict(d, view.outcome);
  s.body.append(
    head,
    ...(outcome ? [outcome] : []),
    roundStats(d, fmt),
    ...(traded
      ? [
          advice,
          playback,
          chart ? h('section', { class: 'wide' }, h('h3', null, 'Прибыль от игры по ходу раунда'), chart.el) : '',
          parts,
          beaten,
          list('Где заработал', d.best, 'Прибыльных сделок не было.', 'debrief-best'),
          list('Где потерял', d.worst, 'Убыточных сделок не было.', 'debrief-worst'),
          h('p', { class: 'card__hint wide' }, 'Каждая сделка оценена по цене рынка через 10 секунд после неё, с учётом комиссии.'),
        ]
      : [
          h(
            'section',
            { class: 'wide', 'data-testid': 'debrief-empty' },
            h('h3', null, 'Сделок не было'),
            h('p', null, `Разбирать нечего: ни одна твоя заявка не сработала. ${Math.round(d.pnl) === 0 ? 'Счёт не изменился.' : 'Счёт изменился только потому, что изменилась цена акций, которые были у тебя с начала.'}`),
          ),
          advice,
          playback,
        ]),
  );
  const card = key('Скачать карточку', {
    id: 'debrief-png',
    onclick: () => {
      card.disabled = true;
      saveCard(d, fmt, view.title, today())
        .then(() => txt(note, 'Карточка сохранена в загрузки.'))
        .catch(() => txt(note, 'Браузер не дал сохранить картинку.'))
        .finally(() => (card.disabled = false));
    },
  });
  const note = h('span', { class: 'sheet__note', role: 'status' }, '');
  const next = act.next ? key('Следующая ступень', { id: 'debrief-next', kind: 'primary', onclick: leave(act.next) }) : '';
  s.el.append(
    h(
      'footer',
      { class: 'sheet__foot debrief__foot' },
      next,
      key('Ещё раз', { id: 'debrief-again', ...(next ? {} : { kind: 'primary' as const }), onclick: leave(act.again) }),
      act.level ? key('Другой уровень', { id: 'debrief-level', onclick: leave(act.level) }) : '',
      act.career ? key('К карьере', { id: 'debrief-career', onclick: leave(act.career) }) : '',
      card,
      key('В меню', { id: 'debrief-menu', onclick: leave(act.menu) }),
      note,
    ),
  );
  s.body.scrollTop = 0;
  s.el.querySelector<HTMLButtonElement>('.sheet__foot .key--primary')?.focus({ preventScroll: true });
  requestAnimationFrame(() => {
    chart?.draw();
    replay.draw();
  });
}
