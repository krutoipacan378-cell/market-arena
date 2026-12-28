import { type BacktestSpec, HORIZON, type ModelId, MODELS } from '../../sim/desk/signals';
import type { Backtest, DeskCommand, DeskState } from '../../worker/protocol';
import { niceTicks, Surface } from '../chart/canvas';
import { attr, h, key, txt } from '../dom';
import { num, pct, plural, tone } from '../format';
import { Range } from '../range';
import { font, INK } from '../theme';
import { big, bp, shares } from './units';

/** Что значит точность модели, словами. */
export function grade(m: { readonly n: number; readonly t: number }): { text: string; tone: 'up' | 'down' | 'flat' } {
  if (m.n < 60) return { text: 'мало данных', tone: 'flat' };
  if (m.t >= 2) return { text: 'работает', tone: 'up' };
  if (m.t >= 1) return { text: 'слабый сигнал', tone: 'flat' };
  if (m.t <= -1.5) return { text: 'ошибается', tone: 'down' };
  return { text: 'шум', tone: 'flat' };
}

interface Row {
  readonly el: HTMLElement;
  readonly name: HTMLButtonElement;
  readonly bar: HTMLElement;
  readonly f: HTMLElement;
  readonly grade: HTMLElement;
  readonly hit: HTMLElement;
  readonly paper: HTMLElement;
  readonly weight: HTMLInputElement;
  readonly share: HTMLElement;
}

const toggle = (id: string, label: string, onChange: (on: boolean) => void): HTMLInputElement => {
  const el = h('input', { type: 'checkbox', role: 'switch', 'aria-label': label, 'data-testid': id });
  el.addEventListener('change', () => onChange(el.checked));
  return el;
};

/** Таблица моделей и два робота, которые по ним торгуют. */
export class Robots {
  /** Вкладка «Модели». */
  readonly table: HTMLElement;
  /** Вкладка «Роботы». */
  readonly el: HTMLElement;
  private readonly rows = new Map<ModelId, Row>();
  private readonly makerOn: HTMLInputElement;
  private readonly alphaOn: HTMLInputElement;
  private readonly size: Range;
  private readonly care: Range;
  private readonly width: Range;
  private readonly makerSays = h('p', { class: 'robot__says num', 'data-testid': 'maker-says' }, ' ');
  private readonly alphaSays = h('p', { class: 'robot__says num', 'data-testid': 'alpha-says' }, ' ');
  private readonly total = h('b', null, ' ');
  private fresh = true;
  private readonly trusts = h('b', null, ' ');

  constructor(
    private readonly send: (c: DeskCommand) => void,
    onPick: (id: ModelId) => void,
    onModels: () => void,
  ) {
    const body = h('tbody');
    for (const m of MODELS) {
      const cell = (cls = ''): HTMLElement => h('span', { class: cls }, ' ');
      const bar = h('i');
      const weight = h('input', { type: 'range', min: 0, max: 100, step: 5, 'aria-label': `${m.name}: доля лимита`, 'data-testid': `weight-${m.id}` });
      const r: Row = {
        el: h('tr', { 'data-testid': `model-${m.id}` }),
        name: h('button', { type: 'button', class: 'mdl__name', title: m.idea, onclick: () => onPick(m.id) }, h('b', null, m.name), h('span', null, m.brief)),
        bar,
        f: cell('mdl__f'),
        grade: cell('mdl__grade'),
        hit: cell('mdl__hit'),
        paper: cell(),
        weight,
        share: h('b', null, ' '),
      };
      weight.addEventListener('input', () => {
        this.showWeight(r, Number(weight.value));
        this.send({ k: 'alpha', weights: { [m.id]: Number(weight.value) / 100 } });
      });
      r.el.append(
        h('th', { scope: 'row' }, r.name),
        h('td', null, h('div', { class: 'mdl__fore' }, h('div', { class: 'mdl__bar', 'aria-hidden': 'true' }, bar), r.f)),
        h('td', null, r.grade, r.hit),
        h('td', { class: 'mdl__paper' }, r.paper),
        h('td', null, h('div', { class: 'mdl__weight' }, weight, r.share)),
      );
      this.rows.set(m.id, r);
      body.append(r.el);
    }
    const maker = (set: Extract<DeskCommand, { k: 'maker' }>['set']): void => this.send({ k: 'maker', set });
    this.makerOn = toggle('maker-on', 'Включить маркет-мейкера', (on) => maker({ on }));
    this.alphaOn = toggle('alpha-on', 'Включить альфа-робота', (on) => this.send({ k: 'alpha', on }));
    this.size = new Range({ id: 'maker-size', label: 'Объём', min: 20, max: 300, step: 10, value: 100, format: (v) => `${v} тыс.`, onInput: (size) => maker({ size }) });
    this.care = new Range({ id: 'maker-care', label: 'Боязнь запаса', min: 0, max: 1, step: 0.05, value: 0.5, format: (v) => pct(v, 0, false), onInput: (care) => maker({ care }) });
    this.width = new Range({ id: 'maker-width', label: 'Ширина', min: 1, max: 3, step: 0.1, value: 1.6, format: (v) => `×${num(v, 1)}`, onInput: (width) => maker({ width }) });
    this.table = h(
      'div',
      { class: 'mdl num' },
      h(
        'table',
        null,
        h('thead', null, h('tr', null, ...['Модель', `Прогноз на ${HORIZON} с`, 'Точность', 'На бумаге', 'Доля лимита'].map((t) => h('th', { scope: 'col' }, t)))),
        body,
      ),
      h('p', { class: 'mdl__foot' }, 'На бумаге: сколько модель заработала бы сегодня объёмом до 1 млн акций без издержек. Доля лимита: сколько позиции альфа-робот доверяет модели.'),
    );
    this.el = h(
      'div',
      { class: 'robots num' },
      h(
        'section',
        { class: 'robot', 'aria-label': 'Маркет-мейкер' },
        h('header', null, h('h3', null, 'Маркет-мейкер'), this.makerOn),
        h('p', { class: 'robot__about' }, 'Держит цены с двух сторон и зарабатывает на спреде. Когда набирает позицию, сдвигает цены, чтобы от неё избавиться.'),
        this.makerSays,
        h('div', { class: 'robot__set' }, this.size.el, this.care.el, this.width.el),
      ),
      h(
        'section',
        { class: 'robot', 'aria-label': 'Альфа-робот' },
        h('header', null, h('h3', null, 'Альфа-робот'), this.alphaOn),
        h('p', { class: 'robot__about' }, 'Покупает и продаёт по прогнозу моделей. Каким из них верить, решаешь ты.'),
        this.alphaSays,
        h('dl', { class: 'robot__sum' }, h('div', null, h('dt', null, 'Общий прогноз'), h('dd', null, this.total)), h('div', null, h('dt', null, 'Верит моделям'), h('dd', null, this.trusts))),
        key('Выбрать модели', { id: 'alpha-models', onclick: onModels }),
      ),
    );
  }

  private showWeight(r: Row, v: number): void {
    txt(r.share, `${v} %`);
    r.weight.style.setProperty('--share', `${v}%`);
    attr(r.el, 'data-off', v === 0 ? '1' : null);
  }

  /** Новый день: ползунки встанут туда, где их держит робот. */
  reset(): void {
    this.fresh = true;
  }

  update(d: DeskState): void {
    if (this.fresh) {
      this.fresh = false;
      this.size.set(d.maker.size);
      this.care.set(d.maker.care);
      this.width.set(d.maker.width);
    }
    for (const m of d.models) {
      const r = this.rows.get(m.id);
      if (!r) continue;
      txt(r.f, `${bp(m.forecast)} б. п.`);
      attr(r.f, 'data-tone', tone(Math.round(m.forecast * 1e5)));
      r.bar.style.transform = `scaleX(${m.conviction.toFixed(2)})`;
      attr(r.bar, 'data-tone', tone(m.conviction));
      const g = grade(m);
      txt(r.grade, g.text);
      attr(r.grade, 'data-tone', g.tone);
      txt(r.hit, m.n < 60 ? '' : `угадала ${pct(m.hit, 0, false)}, IC ${num(m.ic, 2)}`);
      txt(r.paper, big(m.paper, true));
      attr(r.paper, 'data-tone', tone(Math.round(m.paper)));
      if (!r.weight.matches(':active') && document.activeElement !== r.weight) {
        r.weight.value = String(Math.round(d.alpha.weights[m.id] * 100));
        this.showWeight(r, Number(r.weight.value));
      }
    }
    this.makerOn.checked = d.maker.on;
    this.alphaOn.checked = d.alpha.on;
    const c = (v: number | null): string => (v === null ? 'нет' : num(v / 100, 2));
    txt(this.makerSays, d.maker.half === 0 ? 'Ждёт первых сделок' : d.maker.on ? `Стоит ${c(d.maker.bid)} / ${c(d.maker.ask)}` : `Поставил бы ${c(Math.round(d.maker.fair - d.maker.half))} / ${c(Math.round(d.maker.fair + d.maker.half))}`);
    const mine = d.ledgers.find((l) => l.source === 'alpha')?.pos ?? 0;
    const target = Math.round(d.alpha.target);
    txt(this.alphaSays, d.alpha.on ? `Держит ${shares(mine, true)}, цель ${shares(target, true)}` : `Цель была бы ${shares(target, true)} акций`);
    txt(this.total, `${bp(d.alpha.forecast)} б. п.`);
    const on = MODELS.filter((m) => d.alpha.weights[m.id] > 0).map((m) => m.name.toLowerCase());
    txt(this.trusts, on.length > 0 ? on.join(', ') : 'никому');
  }
}

export interface LabUnits {
  /** Объём проверки, лоты. */
  readonly k: number;
  readonly volume: string;
  money(cents: number, sign?: boolean): string;
}
const DESK_UNITS: LabUnits = { k: 100, volume: '100 тыс. акций', money: big };

/** Проверка модели на истории: учится на первых 60 % записи, торгует на остальных 40 %. */
export class Lab {
  readonly el: HTMLElement;
  private readonly pick: HTMLSelectElement;
  private readonly threshold: Range;
  private readonly hold: Range;
  private readonly surface: Surface;
  private readonly formula = h('p', { class: 'lab2__formula' }, ' ');
  private readonly facts = new Map<string, HTMLElement>();
  private readonly verdict = h('p', { class: 'lab2__verdict', 'data-testid': 'test-verdict', role: 'status' }, 'Считаю.');
  private result: Backtest | null = null;
  private timer = 0;

  constructor(
    private readonly test: (spec: BacktestSpec) => void,
    /** Деск умеет доверить модели лимит, «Бог» нет. */
    private readonly use: ((id: ModelId) => void) | null,
    private readonly units: LabUnits = DESK_UNITS,
  ) {
    this.pick = h('select', { class: 'select', 'aria-label': 'Модель', 'data-testid': 'test-model' }, ...MODELS.filter((m) => use || m.id !== 'words').map((m) => h('option', { value: m.id }, m.name)));
    this.pick.addEventListener('change', () => this.run());
    const later = (): void => {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.run(), 150);
    };
    this.threshold = new Range({ id: 'test-threshold', label: 'Порог входа', min: 0.5, max: 3, step: 0.1, value: 1.5, format: (v) => `×${num(v, 1)} от обычного прогноза`, onInput: later });
    this.hold = new Range({ id: 'test-hold', label: 'Держать позицию', min: 3, max: 60, step: 1, value: 15, format: (v) => `${v} с`, onInput: later });
    const canvas = h('canvas', { class: 'lab2__canvas', role: 'img', 'aria-label': 'Прибыль проверки: до издержек и после' });
    const fact = (id: string, name: string): HTMLElement => {
      const v = h('b', null, ' ');
      this.facts.set(id, v);
      return h('div', null, h('dt', null, name), h('dd', null, v));
    };
    this.el = h(
      'div',
      { class: 'lab2 num', 'data-testid': 'backtest' },
      h('div', { class: 'lab2__set' }, this.pick, this.formula, this.threshold.el, this.hold.el, this.use ? key('Доверить 30 % лимита', { id: 'test-use', onclick: () => this.use?.(this.model) }) : null),
      h(
        'div',
        { class: 'lab2__out' },
        this.verdict,
        canvas,
        h('dl', { class: 'lab2__facts' }, fact('net', 'Чистыми'), fact('gross', 'До издержек'), fact('trades', 'Сделок'), fact('wins', 'В плюс'), fact('dd', 'Просадка'), fact('t', 't-тест')),
      ),
    );
    this.surface = new Surface(canvas, () => this.draw());
    this.describe();
  }

  private get model(): ModelId {
    return this.pick.value as ModelId;
  }

  private describe(): void {
    const m = MODELS.find((x) => x.id === this.model);
    txt(this.formula, m?.formula ?? '');
  }

  open(id: ModelId | null): void {
    if (id) this.pick.value = id;
    this.run();
  }

  private run(): void {
    this.describe();
    const spec: BacktestSpec = { model: this.model, threshold: this.threshold.value, hold: this.hold.value };
    this.test(spec);
  }

  show(r: Backtest): void {
    if (r.model !== this.model) return;
    this.result = r;
    const { k, volume, money: big } = this.units;
    const net = (r.net.at(-1) ?? 0) * k;
    const gross = (r.gross.at(-1) ?? 0) * k;
    const set = (id: string, text: string, t?: number): void => {
      const el = this.facts.get(id) as HTMLElement;
      txt(el, text);
      attr(el, 'data-tone', t === undefined ? null : tone(Math.round(t)));
    };
    set('net', big(net, true), net);
    set('gross', big(gross, true), gross);
    set('trades', num(r.trades));
    set('wins', r.trades > 0 ? pct(r.wins / r.trades, 0, false) : '0 %');
    set('dd', big(r.drawdown * k));
    set('t', num(r.tstat, 1, true));
    const mins = Math.round(r.seconds / 60);
    txt(
      this.verdict,
      `Данных, которых модель не видела: ${mins} ${plural(mins, 'минута', 'минуты', 'минут')}. Объём ${volume}. ${
        r.trades < 8 ? 'Сделок мало, вывод делать рано.' : r.tstat > 2 ? 'Прибыль похожа на настоящую.' : r.tstat > 1 ? 'Похоже на сигнал, но может быть и везение.' : r.tstat < -1 ? 'Модель здесь теряет деньги.' : 'От случайности не отличить.'
      }`,
    );
    this.draw();
  }

  draw(): void {
    const r = this.result;
    if (!r || !this.surface.begin()) return;
    const { ctx, w, h: H } = this.surface;
    const { k, money: big } = this.units;
    const all = [...r.gross, ...r.net].map((v) => v * k);
    let lo = Math.min(0, ...all);
    let hi = Math.max(0, ...all);
    if (hi - lo < 100) hi = lo + 100;
    const pad = (hi - lo) * 0.1;
    lo -= pad;
    hi += pad;
    const plot = w - 84;
    const x = (i: number, n: number): number => (i / Math.max(1, n - 1)) * plot;
    const y = (v: number): number => 6 + ((hi - v) / (hi - lo)) * (H - 12);
    ctx.font = font(12);
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    for (const v of niceTicks(lo, hi, H / 40)) {
      const cy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-6 ? INK.hair : INK.grid;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(plot, cy);
      ctx.stroke();
      ctx.fillStyle = INK.text3;
      ctx.fillText(big(v, true), plot + 8, cy);
    }
    const line = (vals: readonly number[], color: string, width: number): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      vals.forEach((v, i) => (i === 0 ? ctx.moveTo(x(i, vals.length), y(v * k)) : ctx.lineTo(x(i, vals.length), y(v * k))));
      ctx.stroke();
    };
    line(r.gross, INK.text3, 1.25);
    line(r.net, INK.you, 2);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.surface.dispose();
  }
}
