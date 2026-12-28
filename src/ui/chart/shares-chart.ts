import type { EvolutionState } from '../../worker/protocol';
import { h } from '../dom';
import { STRATEGIES } from '../../bots/registry';
import { font, INK, look } from '../theme';
import { Surface } from './canvas';

/** Доли стратегий по поколениям: накопительные столбцы, имена в таблице рядом. */
export class SharesChart {
  readonly el: HTMLElement;
  private readonly surface: Surface;
  private readonly tip: HTMLElement;
  private state: EvolutionState | null = null;
  private focus: string | null = null;
  private pointer: { x: number; y: number } | null = null;

  constructor(private readonly onHover: (id: string | null) => void) {
    const canvas = h('canvas', {
      class: 'shares__canvas',
      role: 'img',
      'aria-label': 'Доли стратегий по поколениям. Те же числа есть в таблице ниже.',
    });
    this.tip = h('p', { class: 'shares__tip num' }, 'Выбери полосу на графике, чтобы узнать стратегию');
    this.el = h('div', { class: 'shares', 'data-testid': 'evolution-chart' }, canvas, this.tip);
    this.surface = new Surface(canvas, () => this.draw());
    const move = (e: PointerEvent): void => {
      this.pointer = { x: e.offsetX, y: e.offsetY };
      this.draw();
    };
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerdown', move);
    canvas.addEventListener('pointerleave', () => {
      this.pointer = null;
      this.onHover(null);
      this.draw();
    });
  }

  set(state: EvolutionState): void {
    this.state = state;
    this.draw();
  }

  highlight(id: string | null): void {
    if (this.focus === id) return;
    this.focus = id;
    this.draw();
  }

  draw(): void {
    const s = this.state;
    if (!s || !this.surface.begin()) return;
    const { ctx, w, h: H } = this.surface;
    const all = [...s.history.map((g) => ({ gen: g.generation, counts: g.counts })), { gen: s.generation, counts: s.counts }];
    const axis = 38;
    const plotW = w - axis;
    const plotH = H - 20;
    const cols = all.slice(-Math.floor(plotW / 5));
    const slot = Math.min(30, plotW / cols.length);
    const bw = slot > 6 ? slot - 2 : slot;
    ctx.font = font(12);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    for (const v of [0, 0.5, 1]) {
      const yy = Math.round((1 - v) * (plotH - 1)) + 0.5;
      ctx.strokeStyle = INK.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(plotW, yy);
      ctx.stroke();
      ctx.fillStyle = INK.text3;
      ctx.fillText(`${v * 100} %`, plotW + 6, Math.max(7, Math.min(plotH - 5, yy)));
    }
    let hit: { id: string; gen: number; n: number } | null = null;
    const every = Math.max(1, Math.ceil(30 / slot));
    cols.forEach((c, i) => {
      const left = i * slot;
      let y = plotH;
      for (const st of STRATEGIES) {
        const n = c.counts[st.id] ?? 0;
        if (n === 0) continue;
        const hh = (n / s.contenders) * plotH;
        y -= hh;
        const p = this.pointer;
        if (p && p.x >= left && p.x < left + slot && p.y >= y && p.y < y + hh) hit = { id: st.id, gen: c.gen, n };
        ctx.globalAlpha = this.focus && this.focus !== st.id ? 0.18 : 1;
        ctx.fillStyle = st.color;
        ctx.fillRect(left, y, bw, Math.max(0.5, hh - (hh > 4 ? 1 : 0)));
      }
      ctx.globalAlpha = 1;
      if (i % every === 0) {
        ctx.fillStyle = INK.text3;
        ctx.textAlign = 'center';
        ctx.fillText(String(c.gen), left + bw / 2, H - 8);
      }
    });
    const found = hit as { id: string; gen: number; n: number } | null;
    if (this.pointer) this.onHover(found?.id ?? null);
    this.tip.textContent = found
      ? `${look(found.id).name}: ${found.n} из ${s.contenders} (${Math.round((found.n / s.contenders) * 100)} %), поколение ${found.gen}`
      : 'Выбери полосу на графике, чтобы узнать стратегию';
  }

  dispose(): void {
    this.surface.dispose();
  }
}
