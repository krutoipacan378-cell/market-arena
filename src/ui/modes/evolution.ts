import type { EvolutionState, FrameMsg } from '../../worker/protocol';
import { STRATEGIES } from '../../bots/registry';
import { SharesChart } from '../chart/shares-chart';
import { attr, bar, h, txt } from '../dom';
import { clock, pct, tone } from '../format';
import { look } from '../theme';
import type { ModeView } from './mode';

/** Режим «Эволюция»: турнир стратегий по поколениям. */
export class EvolutionMode implements ModeView {
  readonly dockName = 'Отбор';
  readonly detailName = 'Доли';
  readonly dock: HTMLElement;
  readonly detail: HTMLElement;
  private readonly gen = h('b', { class: 'evo__gen', 'data-testid': 'generation' }, ' ');
  private readonly left = h('span', null, ' ');
  private readonly progress = h('i', null);
  private readonly champ = h('p', { class: 'evo__champ', 'data-testid': 'champion' }, ' ');
  private readonly rule = h('p', { class: 'card__hint' }, ' ');
  private readonly lost = h('p', { class: 'card__hint', 'data-testid': 'extinct' }, ' ');
  private readonly chart: SharesChart;
  private readonly rows: { el: HTMLElement; dot: HTMLElement; name: HTMLElement; was: HTMLElement; is: HTMLElement; ret: HTMLElement; id: string }[];
  private state: EvolutionState | null = null;

  constructor() {
    this.chart = new SharesChart((id) => {
      for (const r of this.rows) r.el.classList.toggle('evo__row--on', r.id === id);
    });
    this.rows = STRATEGIES.map(() => {
      const dot = h('i', { class: 'dot' });
      const name = h('span', null, '');
      const was = h('td', null, '');
      const is = h('td', null, '');
      const ret = h('td', null, '');
      const r = { el: h('tr', { tabindex: 0, 'data-testid': 'evolution-row' }, h('th', { scope: 'row' }, dot, name), was, is, ret), dot, name, was, is, ret, id: '' };
      const on = (): void => this.chart.highlight(r.id);
      const off = (): void => this.chart.highlight(null);
      r.el.addEventListener('pointerenter', on);
      r.el.addEventListener('pointerleave', off);
      r.el.addEventListener('focus', on);
      r.el.addEventListener('blur', off);
      return r;
    });
    this.dock = h(
      'div',
      { class: 'dock evo num', 'data-testid': 'evolution-dock' },
      h('div', { class: 'evo__head' }, this.gen, this.left),
      h('span', { class: 'evo__bar', 'aria-hidden': 'true' }, this.progress),
      this.champ,
    );
    this.detail = h(
      'div',
      { class: 'detail num' },
      h('h3', null, 'Доли стратегий по поколениям'),
      this.chart.el,
      this.rule,
      h(
        'table',
        { class: 'evo__table' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Стратегия'), h('th', { scope: 'col' }, 'Было'), h('th', { scope: 'col' }, 'Стало'), h('th', { scope: 'col' }, 'Доход'))),
        h('tbody', null, ...this.rows.map((r) => r.el)),
      ),
      this.lost,
    );
  }

  begin(): void {
    // Состояние приходит отдельным сообщением.
  }

  onEvolution(s: EvolutionState): void {
    this.state = s;
    this.chart.set(s);
    txt(this.gen, `Поколение ${s.generation}`);
    const prev = s.history.at(-1);
    this.champ.replaceChildren(
      ...(prev
        ? [h('i', { class: 'dot', style: `background:${look(prev.champion.strategyId).color}` }), `Чемпион прошлого: ${prev.champion.name}, ${pct(prev.champion.ret)}`]
        : ['Чемпион появится после первого поколения']),
    );
    txt(
      this.rule,
      `В турнире ${s.contenders} ботов со свежими и равными счетами. Каждое поколение четверть слабых вылетает, сильные копируются с небольшими изменениями. Ещё ${s.residents} постоянных ботов не соревнуются, они держат рынок живым.`,
    );
    const order = [...STRATEGIES].sort((a, b) => (s.counts[b.id] ?? 0) - (s.counts[a.id] ?? 0));
    this.rows.forEach((r, i) => {
      const st = order[i];
      if (!st) return;
      r.id = st.id;
      const now = s.counts[st.id] ?? 0;
      const was = prev?.counts[st.id];
      const ret = prev?.avgRet[st.id];
      r.dot.style.background = st.color;
      txt(r.name, st.name);
      txt(r.was, was === undefined ? '' : String(was));
      const d = was === undefined ? 0 : now - was;
      txt(r.is, `${d > 0 ? '▲ ' : d < 0 ? '▼ ' : ''}${now}`);
      attr(r.is, 'data-tone', tone(d));
      txt(r.ret, ret === undefined ? '' : pct(ret));
      attr(r.ret, 'data-tone', ret === undefined ? 'flat' : tone(ret));
      r.el.classList.toggle('evo__row--out', now === 0);
    });
    txt(this.lost, s.extinct.length > 0 ? `Вымерли: ${s.extinct.map((id) => look(id).name.toLowerCase()).join(', ')}.` : 'Пока никто не вымер.');
  }

  update(f: FrameMsg): void {
    const s = this.state;
    if (!s) return;
    bar(this.progress, f.now / s.generationMs);
    txt(this.left, `отбор через ${clock(Math.max(0, s.generationMs - f.now))}`);
    this.chart.draw();
  }

  restyle(): void {
    if (this.state) this.chart.set(this.state);
  }

  dispose(): void {
    this.chart.dispose();
  }
}
