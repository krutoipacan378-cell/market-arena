import { modelOf } from '../../../bots/quant-watch';
import { HORIZON, type ModelId, MODELS } from '../../../sim/desk/signals';
import { contact } from '../../../sim/corp/cast';
import type { Backtest, CorpState, FrameMsg, FundId, QuantState, ToWorker } from '../../../worker/protocol';
import { attr, h, key, txt } from '../../dom';
import { grade, Lab } from '../../desk/models';
import { bp } from '../../desk/units';
import { clock, pct, tone } from '../../format';
import type { Market } from '../../market';
import { Range } from '../../range';
import { sheet } from '../../screens/dialog';
import { look } from '../../theme';

interface Card {
  readonly el: HTMLElement;
  readonly place: HTMLElement;
  readonly cap: HTMLElement;
  readonly round: HTMLElement;
  readonly flow: HTMLElement;
  readonly bar: HTMLElement;
  readonly f: HTMLElement;
  readonly grade: HTMLElement;
  readonly hold: HTMLElement;
  readonly gain: HTMLElement;
  readonly note: HTMLElement;
  readonly power: Range;
  readonly flip: HTMLInputElement;
}

const NOTE: Readonly<Record<QuantState['funds'][number]['state'], string>> = {
  trading: '',
  running: 'Бежит: распродаёт всё',
  event: 'Под влиянием события',
  closed: 'Закрыт',
};

/** Гонка квант-фирм: места, капитал, деньги вкладчиков, прогнозы моделей и рычаги над ними. */
export class QuantPanel {
  readonly el: HTMLElement;
  private readonly list = h('div', { class: 'qf__funds' });
  private readonly round = h('p', { class: 'qf__round', 'data-testid': 'league-round' }, ' ');
  private readonly cards = new Map<FundId, Card>();
  private readonly timers = new Map<FundId, number>();
  /** Пока воркер не ответил новыми значениями, рычаги не дёргаем. */
  private quietUntil = 0;
  private lab: Lab | null = null;
  private close: (() => void) | null = null;

  constructor(
    private readonly market: Market,
    private readonly send: (m: ToWorker) => void,
    private readonly openBot: (id: number) => void,
  ) {
    this.el = h(
      'div',
      { class: 'qf num', 'data-testid': 'quant-funds' },
      this.round,
      h(
        'div',
        { class: 'qf__tools' },
        key('Тест модели', { id: 'quant-test', onclick: () => this.openLab('book') }),
        key('Паника фирм', { id: 'quant-run', aria: 'Все квант-фирмы разом распродают акции', onclick: () => this.send({ type: 'quant-run' }) }),
      ),
      h('p', { class: 'qf__head', 'aria-hidden': 'true' }, h('span', null, 'Место и фирма'), h('span', null, 'Капитал и результат минуты')),
      this.list,
    );
  }

  private card(s: QuantState['funds'][number]): Card {
    const { name, color, description } = look(s.id);
    const model = modelOf(s.id);
    const spec = MODELS.find((m) => m.id === model);
    const bar = h('i');
    const power = new Range({
      id: `power-${s.id}`,
      label: 'Сила ставки',
      min: 0,
      max: 1,
      step: 0.05,
      value: s.power,
      format: (v) => (v === 0 ? 'не торгует' : pct(v, 0, false)),
      onInput: (v) => {
        this.quietUntil = performance.now() + 900;
        clearTimeout(this.timers.get(s.id));
        this.timers.set(s.id, window.setTimeout(() => this.send({ type: 'quant', fund: s.id, lever: { power: v } }), 80));
      },
    });
    const flip = h('input', { type: 'checkbox', role: 'switch', 'data-testid': `flip-${s.id}` });
    // После мыши переключатель не держит фокус, чтобы пробел оставался паузой.
    flip.addEventListener('click', (e) => e.detail > 0 && flip.blur());
    flip.addEventListener('change', () => {
      this.quietUntil = performance.now() + 900;
      this.send({ type: 'quant', fund: s.id, lever: { flip: flip.checked } });
    });
    const c: Card = {
      el: h('details', { class: 'qf__card', 'data-testid': s.id }),
      place: h('span', { class: 'qf__place' }, ' '),
      cap: h('span', null, ' '),
      round: h('b', { 'data-testid': `round-${s.id}` }, ' '),
      flow: h('span', null, ' '),
      bar,
      f: h('b', null, ' '),
      grade: h('span', null, ' '),
      hold: h('span', null, ' '),
      gain: h('b', { 'data-testid': `gain-${s.id}` }, ' '),
      note: h('p', { class: 'qf__note', role: 'status', hidden: true }, ' '),
      power,
      flip,
    };
    c.el.append(
      h(
        'summary',
        null,
        c.place,
        h('i', { class: 'dot', style: `background:${color}` }),
        h('span', { class: 'qf__name' }, name),
        c.cap,
        c.round,
      ),
      h(
        'div',
        { class: 'qf__in' },
        h('p', { class: 'qf__idea' }, spec?.idea ?? description.replace('Квант-фирма. ', '')),
        c.note,
        h(
          'dl',
          null,
          h('div', null, h('dt', null, 'Заработала торговлей'), h('dd', null, c.gain)),
          h('div', null, h('dt', null, 'Деньги вкладчиков'), h('dd', null, c.flow)),
          h('div', null, h('dt', null, `Прогноз на ${HORIZON} с`), h('dd', null, c.f)),
          h('div', null, h('dt', null, 'Уверенность'), h('dd', null, h('span', { class: 'mdl__bar', 'aria-hidden': 'true' }, bar))),
          h('div', null, h('dt', null, model ? 'Точность' : 'Верит'), h('dd', null, c.grade)),
          h('div', null, h('dt', null, 'В акциях'), h('dd', null, c.hold)),
        ),
        power.el,
        h('label', { class: 'qf__flip' }, h('span', null, 'Сломать модель: торгует наоборот'), flip),
        h(
          'div',
          { class: 'qf__links' },
          h('button', { type: 'button', class: 'qf__check', onclick: () => this.openBot(s.bot) }, 'Счёт и сделки'),
          model ? h('button', { type: 'button', class: 'qf__check', 'data-testid': `check-${model}`, onclick: () => this.openLab(model) }, 'Проверить на истории') : null,
        ),
      ),
    );
    this.list.append(c.el);
    return c;
  }

  private openLab(id: ModelId): void {
    if (this.lab) return;
    const { fmt } = this.market;
    const s = sheet({
      id: 'quant-lab',
      title: 'Проверка модели на истории',
      wide: true,
      onClose: () => {
        this.lab?.dispose();
        this.lab = null;
        this.close = null;
      },
    });
    this.close = s.close;
    s.el.classList.add('sheet--quant');
    this.lab = new Lab((spec) => this.send({ type: 'quant-test', spec }), null, { k: 100, volume: '100 тыс. акций', money: (c, sign) => fmt.money(c, { digits: 0, sign: sign ?? false }) });
    s.body.append(
      h('p', { class: 'card__hint' }, 'Модель учится на первых 60 % записи этого рынка, а торгует на остальных 40 %, которых не видела. Синяя линия: прибыль после издержек, серая: до них.'),
      this.lab.el,
    );
    this.lab.open(id);
  }

  result(r: Backtest): void {
    this.lab?.show(r);
  }

  /** Таблица гонки: строки стоят по местам. */
  private race(l: CorpState['league']): void {
    const { fmt } = this.market;
    txt(this.round, `Раунд ${l.round}, до конца ${clock(l.left)}. Потом вкладчики заберут деньги у последней фирмы и отнесут первой.`);
    const order = l.rows.map((r) => this.cards.get(r.id)?.el).filter((x) => x !== undefined);
    // Под курсором строки не меняются местами: иначе нажмёшь не на ту.
    if (!this.list.matches(':hover, :focus-within') && order.some((el, i) => this.list.children[i] !== el)) this.list.append(...order);
    for (const r of l.rows) {
      const c = this.cards.get(r.id);
      if (!c) continue;
      txt(c.place, String(r.place));
      txt(c.cap, fmt.money(r.equity));
      txt(c.round, pct(r.round, 2));
      attr(c.round, 'data-tone', tone(Math.round(r.round * 1e4)));
      txt(c.flow, `${fmt.money(r.flow, { digits: 0, sign: true })}, побед ${r.wins}`);
      const trouble = c.note.dataset.state ?? '';
      const text = trouble || (r.copied ? `Торгует по модели ${contact(r.copied).firm}: перекупила её после проигрышей` : '');
      txt(c.note, text);
      c.note.hidden = text === '';
      attr(c.note, 'data-calm', trouble ? null : '1');
    }
  }

  update(f: FrameMsg): void {
    const q = f.quants;
    if (!q || this.el.closest('[hidden]')) return;
    for (const s of q.funds) {
      let c = this.cards.get(s.id);
      if (!c) this.cards.set(s.id, (c = this.card(s)));
      txt(c.f, `${bp(s.forecast)} б. п.`);
      attr(c.f, 'data-tone', tone(Math.round(s.forecast * 1e5)));
      c.bar.style.transform = `scaleX(${s.belief.toFixed(2)})`;
      attr(c.bar, 'data-tone', tone(s.belief));
      const m = q.models.find((x) => x.id === modelOf(s.id));
      if (m) {
        const g = grade(m);
        txt(c.grade, m.n < 60 ? g.text : `${g.text}, угадала ${pct(m.hit, 0, false)}`);
        attr(c.grade, 'data-tone', g.tone);
      } else {
        const top = [...q.models].filter((x) => x.share > 0.1).sort((a, b) => b.share - a.share).slice(0, 2);
        txt(c.grade, top.length > 0 ? top.map((x) => `${(MODELS.find((k) => k.id === x.id)?.name ?? '').toLowerCase()} ${pct(x.share, 0, false)}`).join(', ') : 'пока никому');
      }
      txt(c.hold, s.state === 'trading' ? `${pct(s.exposure, 0, false)}, цель ${pct(s.target, 0, false)}` : pct(s.exposure, 0, false));
      txt(c.gain, this.market.fmt.money(s.gain, { digits: 0, sign: true }));
      attr(c.gain, 'data-tone', tone(Math.round(s.gain / 100)));
      c.note.dataset.state = NOTE[s.state];
      attr(c.el, 'data-flip', s.flip ? '1' : null);
      if (performance.now() > this.quietUntil && !c.power.busy) {
        if (c.power.value !== s.power) c.power.set(s.power);
        c.flip.checked = s.flip;
      }
    }
    const { corp } = this.market;
    if (corp) this.race(corp.league);
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.close?.();
  }
}
