import type { Debrief } from '../../worker/protocol';
import { h } from '../dom';
import { clock, type Fmt, num } from '../format';
import { font, INK } from '../theme';
import { niceTicks, Surface } from './canvas';

/** Прибыль за раунд с метками сделок. */
export class PnlChart {
  readonly el: HTMLElement;
  private readonly surface: Surface;
  private readonly tip: HTMLElement;
  private at: number | null = null;

  constructor(
    private readonly d: Debrief,
    private readonly fmt: Fmt,
  ) {
    const canvas = h('canvas', {
      class: 'pnl__canvas',
      role: 'img',
      tabindex: 0,
      'aria-label': `График прибыли за раунд. Итог ${fmt.money(d.result, { sign: true })}, сделок ${d.fillCount}.`,
    });
    this.tip = h('p', { class: 'pnl__tip num' }, ' ');
    this.el = h('div', { class: 'pnl', 'data-testid': 'debrief-chart' }, canvas, this.tip);
    this.surface = new Surface(canvas, () => this.draw());
    canvas.addEventListener('pointermove', (e) => {
      this.at = e.offsetX;
      this.draw();
    });
    canvas.addEventListener('pointerleave', () => {
      this.at = null;
      this.draw();
    });
    canvas.addEventListener('keydown', (e) => {
      const dir = e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowRight' ? 1 : 0;
      if (dir === 0) return;
      e.preventDefault();
      this.at = Math.max(0, Math.min(this.surface.w, (this.at ?? this.surface.w / 2) + dir * 8));
      this.draw();
    });
  }

  draw(): void {
    const { curve, marks } = this.d;
    const end = curve.at(-1);
    if (!end || curve.length < 2 || !this.surface.begin()) return;
    const { ctx, w, h: H } = this.surface;
    ctx.font = font(12);
    const dollars = (u: number): number => this.fmt.dollars(u);
    let lo = 0;
    let hi = 0;
    for (const c of curve) {
      lo = Math.min(lo, dollars(c.pnl));
      hi = Math.max(hi, dollars(c.pnl));
    }
    const pad = Math.max(1, (hi - lo) * 0.12);
    lo -= pad;
    hi += pad;
    const axis = Math.ceil(Math.max(ctx.measureText(`${num(lo, 0, true)} $`).width, ctx.measureText(`${num(hi, 0, true)} $`).width)) + 16;
    const plotW = w - axis;
    const plotH = H - 20;
    const span = Math.max(1000, end.t);
    const x = (t: number): number => (t / span) * (plotW - 6);
    const y = (v: number): number => ((hi - v) / (hi - lo)) * plotH;
    ctx.font = font(12);
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    for (const v of niceTicks(lo, hi, plotH / 40)) {
      const yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = Math.abs(v) < 1e-9 ? 'rgba(236,231,221,0.4)' : INK.grid;
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(plotW, yy);
      ctx.stroke();
      ctx.fillStyle = INK.text3;
      ctx.textAlign = 'left';
      if (yy > 6) ctx.fillText(`${num(v, 0, true)} $`, plotW + 8, yy);
    }
    ctx.textAlign = 'center';
    for (const t of niceTicks(0, span / 60_000, 6, 0.5)) {
      const cx = x(t * 60_000);
      if (cx > 16 && cx < plotW - 16) ctx.fillText(clock(t * 60_000), cx, H - 8);
    }
    const line = new Path2D();
    curve.forEach((c, i) => (i === 0 ? line.moveTo(x(c.t), y(dollars(c.pnl))) : line.lineTo(x(c.t), y(dollars(c.pnl)))));
    const area = new Path2D(line);
    area.lineTo(x(end.t), y(0));
    area.lineTo(0, y(0));
    ctx.globalAlpha = 0.14;
    for (const [color, top, height] of [
      [INK.up, 0, y(0)],
      [INK.down, y(0), plotH - y(0)],
    ] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, top, plotW, height);
      ctx.clip();
      ctx.fillStyle = color;
      ctx.fill(area);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK.text;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke(line);
    // Метки сделок на линии: треугольник вверх — покупка, вниз — продажа.
    const at = (t: number): (typeof curve)[number] => curve[Math.max(0, Math.min(curve.length - 1, Math.round(t / 1000)))] ?? end;
    // Когда сделок сотни, соседние метки сливаются: оставляем одну на участок.
    const lastX = { buy: -99, sell: -99 };
    for (const m of marks) {
      const cx = x(m.t);
      const buy = m.side === 'buy';
      if (cx - lastX[m.side] < 10) continue;
      lastX[m.side] = cx;
      const cy = y(dollars(at(m.t).pnl)) + (buy ? 9 : -9);
      ctx.fillStyle = INK.you;
      ctx.beginPath();
      ctx.moveTo(cx, cy + (buy ? -4 : 4));
      ctx.lineTo(cx - 4, cy + (buy ? 3 : -3));
      ctx.lineTo(cx + 4, cy + (buy ? 3 : -3));
      ctx.fill();
    }
    let p = end;
    if (this.at !== null) {
      p = at((Math.min(this.at, plotW - 6) / (plotW - 6)) * span);
      const cx = Math.round(x(p.t)) + 0.5;
      ctx.strokeStyle = 'rgba(236,231,221,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, plotH);
      ctx.stroke();
      ctx.fillStyle = INK.text;
      ctx.beginPath();
      ctx.arc(cx, y(dollars(p.pnl)), 4, 0, 7);
      ctx.fill();
    }
    this.tip.textContent = `${clock(p.t)}  прибыль ${this.fmt.money(p.pnl, { sign: true })}, цена ${this.fmt.price(p.price)}, акций ${this.fmt.qty(p.shares)}`;
  }

  dispose(): void {
    this.surface.dispose();
  }
}
