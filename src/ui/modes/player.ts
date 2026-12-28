import type { FrameMsg, PlayerFill } from '../../worker/protocol';
import { LEVELS } from '../../sim/mixes';
import { roundSpec } from '../../sim/rounds';
import { GoalsView, roundTitle } from '../career/goals';
import { attr, h, key, txt } from '../dom';
import { num, pct, plural, tone } from '../format';
import type { Hotkey } from '../hotkeys';
import { AccountView } from './account';
import type { Host, ModeView } from './mode';
import { NumberField } from './number-field';
import { type Draft, judge, pairProfit, suggest } from './quote-math';

const SIZES = [10, 20, 50, 100] as const;

/** Режим «Игрок»: котировки маркет-мейкера. */
export class PlayerMode implements ModeView {
  readonly dockName = 'Твои заявки';
  readonly detailName = 'Счёт';
  readonly dock: HTMLElement;
  readonly detail: HTMLElement;
  private readonly account: AccountView;
  private readonly bid: NumberField;
  private readonly ask: NumberField;
  private readonly size: NumberField;
  private readonly sizes: HTMLButtonElement[];
  private readonly spread = h('b', { 'data-testid': 'draft-spread' }, ' ');
  private readonly pair = h('b', { 'data-testid': 'draft-pair' }, ' ');
  private readonly verdict = h('p', { class: 'verdict', 'data-testid': 'verdict' }, ' ');
  private readonly status = h('p', { class: 'quote__status', 'data-testid': 'quote-status' }, ' ');
  private readonly place: HTMLButtonElement;
  private readonly pull: HTMLButtonElement;
  private readonly followBtn: HTMLButtonElement;
  private readonly flat: HTMLButtonElement;
  /** Игрок поправил цены, но ещё не выставил. */
  private touched = false;
  private started = false;
  private readonly goals = new GoalsView();
  private readonly title = h('h2', null, ' ');
  private readonly intro: HTMLElement;
  private readonly hint = h('p', null, ' ');
  readonly ready: HTMLElement;

  constructor(private readonly host: Host) {
    const change = (): void => {
      this.touched = true;
      const f = this.host.market.frame;
      if (f) this.paintDraft(f);
    };
    const price = { scale: 100, digits: 2, step: 1, min: 1, max: 1_000_000, onChange: change };
    this.bid = new NumberField({ ...price, id: 'bid', label: 'Покупка (bid)', aria: 'Цена покупки', hotUp: 'Q', hotDown: 'A' });
    this.ask = new NumberField({ ...price, id: 'ask', label: 'Продажа (ask)', aria: 'Цена продажи', hotUp: 'W', hotDown: 'S' });
    this.size = new NumberField({
      id: 'size',
      label: 'Объём, шт.',
      aria: 'Объём каждой заявки',
      scale: 1,
      digits: 0,
      step: 5,
      min: 1,
      max: 2000,
      hotUp: 'E',
      hotDown: 'D',
      onChange: change,
    });
    this.size.set(20);
    this.sizes = SIZES.map((n) =>
      h('button', { type: 'button', 'data-testid': `size-${n}`, 'aria-pressed': 'false', onclick: () => (this.size.set(n), change()) }, String(n)),
    );
    this.place = key('Выставить', { id: 'btn-quote', hot: 'Enter', kind: 'primary', onclick: () => this.submit() });
    this.pull = key('Снять', { id: 'btn-pull', hot: 'Esc', onclick: () => this.cancel() });
    this.followBtn = key('Следовать за рынком', { id: 'btn-follow', hot: 'F', onclick: () => this.toggleFollow() });
    this.flat = key('Выровнять запас', { id: 'btn-flatten', hot: 'X', onclick: () => this.flatten() });
    const near = key('По рынку', { id: 'btn-near', hot: 'R', kind: 'quiet', onclick: () => this.near() });
    this.account = new AccountView(host.market);
    this.dock = h(
      'div',
      { class: 'dock quote num', 'data-testid': 'player-dock' },
      this.account.head,
      this.goals.el,
      h('div', { class: 'quote__prices' }, this.bid.el, this.ask.el),
      h('div', { class: 'quote__facts' }, h('span', null, 'Спред ', this.spread), h('span', null, 'С пары ', this.pair)),
      this.verdict,
      h('div', { class: 'quote__size' }, this.size.el, h('div', { class: 'seg', role: 'group', 'aria-label': 'Готовые объёмы' }, ...this.sizes)),
      h('div', { class: 'quote__go' }, this.place, this.pull),
      h('div', { class: 'quote__tools' }, this.followBtn, this.flat),
      h('div', { class: 'quote__foot' }, this.status, near),
    );
    this.detail = h(
      'div',
      { class: 'detail' },
      this.account.el,
      key('Закончить раунд', { id: 'btn-finish', kind: 'quiet', onclick: () => this.host.send({ type: 'finish' }) }),
    );
    this.intro = h('p', null, ' ');
    this.ready = h(
      'div',
      { class: 'ready', 'data-testid': 'round-ready' },
      this.title,
      this.intro,
      this.hint,
      key('Начать раунд', { id: 'round-start', hot: 'Пробел', kind: 'primary', onclick: () => this.start() }),
    );
  }

  begin(): void {
    const init = this.host.market.init;
    const round = init?.round === undefined ? undefined : roundSpec(init.round);
    const s = round ?? LEVELS[init?.level ?? 'easy'];
    const minutes = Math.round((init?.durationMs ?? 300_000) / 60_000);
    txt(this.title, round ? roundTitle(round) : 'Рынок ждёт тебя');
    txt(this.intro, `${round ? '' : `${s.name}. `}${minutes} ${plural(minutes, 'минута', 'минуты', 'минут')}, ${num(s.cash / 100)} $ и ${s.shares} акций на счёте.`);
    txt(this.hint, round?.hint ?? 'Поставь цену покупки ниже рынка, цену продажи выше. Когда сработают обе, разница твоя.');
    this.goals.begin(init?.round);
    attr(this.dock, 'data-round', round ? round.kind : null);
    this.touched = false;
    this.started = false;
    this.ready.hidden = false;
    this.host.setSpeed(0);
  }

  get waiting(): boolean {
    return !this.started;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.ready.hidden = true;
    this.host.setSpeed(1);
  }

  private get draft(): Draft {
    return { bid: this.bid.value, ask: this.ask.value, size: this.size.value };
  }

  private submit(): void {
    for (const f of [this.bid, this.ask, this.size]) f.commit();
    const q = this.draft;
    if (q.bid >= q.ask) {
      this.host.say('Покупка должна быть дешевле продажи.', 'bad');
      return;
    }
    this.host.send({ type: 'quote', ...q });
    this.touched = false;
    this.start();
  }

  private cancel(): void {
    this.host.send({ type: 'quote-cancel' });
    this.touched = false;
  }

  private toggleFollow(): void {
    const p = this.host.market.frame?.player;
    if (!p) return;
    // Без выставленных цен следовать нечему: сначала ставим текущие.
    if (!p.follow && p.orders.length === 0) this.submit();
    this.host.send({ type: 'follow', on: !p.follow });
  }

  private flatten(): void {
    this.host.send({ type: 'flatten' });
    this.start();
  }

  private near(): void {
    const f = this.host.market.frame;
    if (!f) return;
    this.fromMarket(f);
    this.touched = true;
    this.paintDraft(f);
  }

  private fromMarket(f: FrameMsg): void {
    const q = suggest(f, this.makerPpm(f), this.size.value);
    this.bid.set(q.bid);
    this.ask.set(q.ask);
  }

  private makerPpm(f: FrameMsg): number {
    return f.takerPpm / 5;
  }

  update(f: FrameMsg): void {
    const p = f.player;
    if (!p) return;
    this.account.update(f);
    this.goals.update(f.goals);
    const buy = p.orders.find((o) => o.side === 'buy');
    const sell = p.orders.find((o) => o.side === 'sell');
    if (!this.touched) {
      if (!buy && !sell) this.fromMarket(f);
      else {
        // Заявки сами едут за рынком: поля показывают то, что стоит на бирже.
        if (buy) this.bid.set(buy.price);
        if (sell) this.ask.set(sell.price);
      }
    }
    this.paintDraft(f);
    const live = buy && sell ? 'Обе заявки в стакане' : buy ? 'Стоит только покупка' : sell ? 'Стоит только продажа' : 'Заявок в стакане нет';
    txt(this.status, this.touched && (buy || sell) ? `${live}. Новые цены не выставлены` : live);
    attr(this.status, 'data-live', buy && sell ? '1' : null);
    attr(this.followBtn, 'aria-pressed', String(p.follow));
    this.followBtn.title = `Цены переставляются сами раз в ${num(p.followMs / 1000)} с`;
    this.pull.disabled = p.orders.length === 0 && !p.follow;
    this.flat.disabled = p.shares === p.startShares;
    const pending = this.touched || (!p.follow && !(buy && sell));
    attr(this.place, 'data-calm', pending ? null : '1');
  }

  private paintDraft(f: FrameMsg): void {
    const { fmt } = this.host.market;
    const q = this.draft;
    const gap = q.ask - q.bid;
    txt(this.spread, `${fmt.price(gap)} $ (${pct(gap / q.ask, 2, false)})`);
    const profit = pairProfit(q, this.makerPpm(f));
    txt(this.pair, fmt.money(profit, { sign: true }));
    attr(this.pair, 'data-tone', tone(profit));
    const v = judge(q, f, this.makerPpm(f));
    txt(this.verdict, v.text);
    attr(this.verdict, 'data-tone', v.tone);
    this.sizes.forEach((b, i) => attr(b, 'aria-pressed', String(SIZES[i] === q.size)));
  }

  onFills(fills: readonly PlayerFill[]): void {
    this.account.flash(fills.at(-1)?.side ?? 'buy');
  }

  readonly keys: readonly Hotkey[] = [
    this.nudgeKey('KeyQ', 'KeyA', 'Q A', 'Цена покупки выше и ниже (с Shift по 5)', () => this.bid),
    this.nudgeKey('KeyW', 'KeyS', 'W S', 'Цена продажи выше и ниже (с Shift по 5)', () => this.ask),
    this.nudgeKey('KeyE', 'KeyD', 'E D', 'Объём больше и меньше', () => this.size),
    { codes: ['Enter', 'NumpadEnter'], keys: 'Enter', what: 'Выставить заявки', run: () => this.submit() },
    { codes: ['Escape'], keys: 'Esc', what: 'Снять заявки', run: () => this.cancel() },
    { codes: ['KeyF'], keys: 'F', what: 'Следовать за рынком', run: () => this.toggleFollow() },
    { codes: ['KeyX'], keys: 'X', what: 'Выровнять запас', run: () => this.flatten() },
    { codes: ['KeyR'], keys: 'R', what: 'Поставить цены рядом с рынком', run: () => this.near() },
    { codes: ['Space'], keys: 'Пробел', what: 'Начать раунд', when: () => !this.started, run: () => this.start() },
  ];

  private nudgeKey(up: string, down: string, keys: string, what: string, field: () => NumberField): Hotkey {
    return {
      codes: [up, down],
      keys,
      what,
      repeat: true,
      run: (e) => field().nudge((e.code === up ? 1 : -1) * (e.shiftKey && field() !== this.size ? 5 : 1)),
    };
  }
}
