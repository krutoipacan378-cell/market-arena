import type { Source } from '../../sim/desk/quant-desk';
import type { DeskReport, DeskState } from '../../worker/protocol';
import { niceTicks, Surface } from '../chart/canvas';
import { attr, h, txt } from '../dom';
import { clock, tone } from '../format';
import type { Market } from '../market';
import { font, INK } from '../theme';
import { big, shares, SOURCE_NAME } from './units';

type Point = DeskReport['curve'][number];

/** Кривая прибыли дня с позицией под ней. */
export class PnlCurve {
  readonly el: HTMLCanvasElement;
  private readonly surface: Surface;
  points: Point[] = [];

  constructor(private readonly durationMs: number) {
    this.el = h('canvas', { class: 'pcurve', role: 'img', 'aria-label': 'Прибыль за день и позиция' });
    this.surface = new Surface(this.el, () => this.draw());
  }

  draw(): void {
    if (!this.surface.begin()) return;
    const { ctx, w, h: H } = this.surface;
    const plot = w - 84;
    const foot = 34;
    let lo = 0;
    let hi = 0;
    let far = 100;
    for (const p of this.points) {
      lo = Math.min(lo, p.pnl);
      hi = Math.max(hi, p.pnl);
      far = Math.max(far, Math.abs(p.pos));
    }
    if (hi - lo < 1000) hi = lo + 1000;
    const pad = (hi - lo) * 0.12;
    const x = (t: number): number => (t / this.durationMs) * plot;
    const y = (v: number): number => 4 + ((hi + pad - v) / (hi - lo + 2 * pad)) * (H - foot - 26);
    ctx.font = font(12);
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    ctx.textAlign = 'left';
    for (const v of niceTicks(lo - pad, hi + pad, (H - foot) / 40)) {
      const cy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-6 ? INK.hair : INK.grid;
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(plot, cy);
      ctx.stroke();
      ctx.fillStyle = INK.text3;
      ctx.fillText(big(v, true), plot + 8, cy);
    }
    ctx.textAlign = 'center';
    for (let m = 1; m * 60_000 < this.durationMs; m += Math.max(1, Math.ceil(44 / (plot / (this.durationMs / 60_000))))) ctx.fillText(clock(m * 60_000), x(m * 60_000), H - 7);
    const mid = H - foot;
    ctx.fillStyle = INK.text3;
    ctx.globalAlpha = 0.55;
    for (const p of this.points) {
      const dy = (p.pos / far) * 13;
      ctx.fillRect(x(p.t), dy > 0 ? mid - dy : mid, Math.max(1, plot / (this.durationMs / 1000)), Math.abs(dy));
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
    ctx.fillText('позиция', plot + 8, mid);
    ctx.strokeStyle = INK.you;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    this.points.forEach((p, i) => (i === 0 ? ctx.moveTo(x(p.t), y(p.pnl)) : ctx.lineTo(x(p.t), y(p.pnl))));
    ctx.stroke();
  }

  dispose(): void {
    this.surface.dispose();
  }
}

/** Откуда прибыль: по одной строке на источник, внизу сумма. */
export function ledgerTable(): { el: HTMLElement; update(l: DeskState['ledgers']): void } {
  const names: readonly Source[] = ['maker', 'alpha', 'block', 'manual'];
  const cells = new Map<string, HTMLElement[]>();
  const row = (id: string, name: string): HTMLElement => {
    const c = Array.from({ length: 4 }, () => h('td', null, ' '));
    cells.set(id, c);
    return h('tr', { 'data-testid': `ledger-${id}` }, h('th', { scope: 'row' }, name), ...c);
  };
  const el = h(
    'table',
    { class: 'ledger num' },
    h('thead', null, h('tr', null, ...['Источник', 'Прибыль', 'Позиция', 'Оборот', 'Комиссия'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, ...names.map((s) => row(s, SOURCE_NAME[s]))),
    h('tfoot', null, row('sum', 'Всего')),
  );
  const put = (id: string, pnl: number, pos: number, volume: number, fees: number): void => {
    const c = cells.get(id) as HTMLElement[];
    txt(c[0] as Element, big(pnl, true));
    attr(c[0] as Element, 'data-tone', tone(Math.round(pnl)));
    txt(c[1] as Element, shares(pos, true));
    txt(c[2] as Element, shares(volume));
    txt(c[3] as Element, big(fees));
  };
  return {
    el,
    update: (l) => {
      for (const s of l) put(s.source, s.pnl, s.pos, s.volume, s.fees);
      const sum = (f: (s: DeskState['ledgers'][number]) => number): number => l.reduce((a, s) => a + f(s), 0);
      put('sum', sum((s) => s.pnl), sum((s) => s.pos), sum((s) => s.volume), sum((s) => s.fees));
    },
  };
}

/** Последние сделки деска. */
export class Deals {
  readonly el: HTMLElement;
  private readonly body = h('tbody');
  private readonly empty = h('p', { class: 'dlist__empty' }, 'Сделок ещё нет. Включи робота, нажми на цену в стакане или ответь киту.');
  private seen = -1;

  constructor(private readonly market: Market) {
    this.el = h('div', { class: 'dlist num', 'data-testid': 'desk-deals' }, this.empty, h('table', null, h('thead', null, h('tr', null, ...['Время', 'Сторона', 'Акций', 'Цена', 'С кем'].map((t) => h('th', { scope: 'col' }, t)))), this.body));
  }

  update(): void {
    const { fills, init, fmt } = this.market;
    const last = fills.at(-1)?.id ?? 0;
    if (last === this.seen) return;
    this.seen = last;
    this.empty.hidden = fills.length > 0;
    this.body.replaceChildren(
      ...fills
        .slice(-60)
        .reverse()
        .map((f) =>
          h('tr', null, h('td', null, clock(f.time - (init?.t0 ?? 0))), h('td', { 'data-tone': f.side === 'buy' ? 'up' : 'down' }, f.side === 'buy' ? 'Купил' : 'Продал'), h('td', null, shares(f.qty)), h('td', null, fmt.price(f.price)), h('td', null, f.counterparty)),
        ),
    );
  }
}
