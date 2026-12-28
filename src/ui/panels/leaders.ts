import { PLAYER_ID } from '../../worker/protocol';
import { STRATEGIES } from '../../bots/registry';
import { attr, h, txt } from '../dom';
import { pct, shortName, tone } from '../format';
import type { Market } from '../market';
import { look } from '../theme';

interface Row {
  readonly el: HTMLElement;
  readonly place: HTMLElement;
  readonly dot: HTMLElement;
  readonly name: HTMLElement;
  readonly mid: HTMLElement;
  readonly ret: HTMLElement;
}

const makeRow = (testid: string): Row => {
  const place = h('span', { class: 'lead__place' }, '');
  const dot = h('i', { class: 'dot' });
  const name = h('span', { class: 'lead__name' }, '');
  const mid = h('span', { class: 'lead__mid' }, '');
  const ret = h('span', { class: 'lead__ret' }, '');
  return { el: h('button', { type: 'button', class: 'lead', 'data-testid': testid }, place, dot, name, mid, ret), place, dot, name, mid, ret };
};

/** Таблица лидеров: по ботам или по стратегиям. */
export class Leaders {
  readonly el: HTMLElement;
  private view: 'bots' | 'strategies' = 'bots';
  private readonly bots = Array.from({ length: 12 }, () => makeRow('leader-row'));
  private readonly strats = STRATEGIES.map(() => makeRow('strategy-row'));
  private readonly me = makeRow('leader-me');
  private readonly about = h('p', { class: 'leaders__about' }, 'Нажми на бота, чтобы увидеть его счёт и сделки.');
  private readonly botList: HTMLElement;
  private readonly stratList: HTMLElement;
  private readonly tabs: HTMLButtonElement[];
  private readonly title = h('span', null, 'Доходность со старта');
  private version = -1;
  private readonly ids = new Map<HTMLElement, string>();

  constructor(
    private readonly market: Market,
    onPick: (id: number) => void,
  ) {
    for (const r of this.bots) {
      r.el.addEventListener('click', () => {
        const id = Number(this.ids.get(r.el) ?? -1);
        if (id >= 0 && id !== PLAYER_ID) onPick(id);
      });
    }
    for (const r of this.strats) {
      r.el.addEventListener('click', () => {
        const s = look(this.ids.get(r.el) ?? '');
        txt(this.about, `${s.name}. ${s.description}`);
      });
    }
    this.me.el.setAttribute('disabled', '');
    this.botList = h('div', { class: 'leaders__list' }, ...this.bots.map((r) => r.el), this.me.el);
    this.stratList = h('div', { class: 'leaders__list', hidden: true }, ...this.strats.map((r) => r.el));
    const tab = (v: 'bots' | 'strategies', label: string): HTMLButtonElement =>
      h('button', { type: 'button', 'data-testid': `leaders-${v}`, 'aria-pressed': String(v === 'bots'), onclick: () => this.show(v) }, label);
    this.tabs = [tab('bots', 'Боты'), tab('strategies', 'Стратегии')];
    this.el = h(
      'section',
      { class: 'leaders num', 'aria-label': 'Таблица лидеров', 'data-testid': 'leaders' },
      h('div', { class: 'leaders__head' }, this.title, h('div', { class: 'seg', role: 'group', 'aria-label': 'Что сравнивать' }, ...this.tabs)),
      this.botList,
      this.stratList,
      this.about,
    );
  }

  private show(v: 'bots' | 'strategies'): void {
    this.view = v;
    this.botList.hidden = v !== 'bots';
    this.stratList.hidden = v !== 'strategies';
    this.tabs.forEach((t, i) => attr(t, 'aria-pressed', String((i === 0) === (v === 'bots'))));
    txt(this.about, v === 'bots' ? 'Нажми на бота, чтобы увидеть его счёт и сделки.' : 'Нажми на стратегию, чтобы узнать, как она торгует.');
    this.version = -1;
    this.update();
  }

  reset(): void {
    this.version = -1;
  }

  update(): void {
    const m = this.market;
    if (this.version === m.boardVersion) return;
    this.version = m.boardVersion;
    txt(this.title, m.init?.mode === 'player' ? 'Доход от игры' : 'Доходность со старта');
    if (this.view === 'bots') {
      this.bots.forEach((r, i) => {
        const l = m.leaders[i];
        r.el.hidden = !l;
        if (l) this.paint(r, String(l.id), String(i + 1), l.strategyId, shortName(l.name, 14), m.fmt.money(l.equity, { digits: 0 }), l.ret);
      });
      const p = m.frame?.player;
      this.me.el.hidden = !p || p.rank === 0 || m.leaders.some((l) => l.id === PLAYER_ID);
      if (p) this.paint(this.me, '-1', String(p.rank), 'player', 'Ты', m.fmt.money(p.equity, { digits: 0 }), p.startEquity > 0 ? p.result / p.startEquity : 0);
    } else {
      this.strats.forEach((r, i) => {
        const s = m.strategies[i];
        r.el.hidden = !s;
        if (s) this.paint(r, s.strategyId, String(i + 1), s.strategyId, look(s.strategyId).name, String(s.count), s.avgRet);
      });
    }
  }

  private paint(r: Row, id: string, place: string, strategyId: string, name: string, mid: string, ret: number): void {
    this.ids.set(r.el, id);
    txt(r.place, place);
    r.dot.style.background = look(strategyId).color;
    txt(r.name, name);
    txt(r.mid, mid);
    const shown = Math.abs(ret) < 0.00005 ? 0 : ret;
    txt(r.ret, pct(shown));
    attr(r.ret, 'data-tone', tone(shown));
    r.el.classList.toggle('lead--me', strategyId === 'player');
  }
}
