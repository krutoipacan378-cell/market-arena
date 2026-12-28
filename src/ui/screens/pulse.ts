import type { Bar } from '../../worker/protocol';
import { Surface } from '../chart/canvas';
import { h } from '../dom';
import type { Market } from '../market';
import { INK } from '../theme';

const MIN_STEP = 7;

/**
 * Пульс рынка на стартовом экране: каждая секунда — столбик настоящих сделок,
 * вверх покупки по инициативе покупателей, вниз продажи. Сквозь столбики идёт цена.
 */
export class Pulse {
  readonly el: HTMLCanvasElement;
  private readonly surface: Surface;
  /** Сглаженные границы, чтобы картина не прыгала. */
  private lo = 0;
  private hi = 0;
  private peak = 1;

  constructor(private readonly market: Market) {
    this.el = h('canvas', { class: 'pulse', 'aria-hidden': 'true', 'data-testid': 'menu-pulse' });
    this.surface = new Surface(this.el, () => undefined);
  }

  reset(): void {
    this.lo = 0;
    this.hi = 0;
    this.peak = 1;
  }

  draw(): void {
    const f = this.market.frame;
    if (!f || !this.surface.begin()) return;
    const { ctx, w, h: H } = this.surface;
    const n = Math.ceil(w / MIN_STEP) + 2;
    const bars: readonly Bar[] = [...this.market.bars.slice(-n), f.current];
    // Пока истории мало, столбики шире: лента всегда во всю ширину.
    const step = Math.max(MIN_STEP, w / Math.max(1, bars.length - 2));
    const width = step * 0.58;
    let lo = Infinity;
    let hi = -Infinity;
    let peak = 20;
    for (const b of bars) {
      lo = Math.min(lo, b.low);
      hi = Math.max(hi, b.high);
      peak = Math.max(peak, b.buyVolume, b.volume - b.buyVolume);
    }
    const pad = Math.max((hi - lo) * 0.15, hi * 0.0004);
    const ease = this.hi === 0 ? 1 : 0.12;
    this.lo += (lo - pad - this.lo) * ease;
    this.hi += (hi + pad - this.hi) * ease;
    this.peak += (peak - this.peak) * ease;
    const mid = H * 0.62;
    // Доля текущей секунды двигает ленту плавно, а не рывком раз в секунду.
    const part = (f.now % 1000) / 1000;
    const x = (i: number): number => w - (bars.length - 1 - i + part) * step - 60;
    const y = (p: number): number => 8 + ((this.hi - p) / Math.max(1e-9, this.hi - this.lo)) * (H - 16);

    ctx.fillStyle = INK.grid;
    ctx.fillRect(0, mid, w, 1);
    bars.forEach((b, i) => {
      const fresh = Math.max(0.28, 1 - (bars.length - i) / bars.length);
      const up = Math.sqrt(b.buyVolume / this.peak) * mid * 0.86;
      const down = Math.sqrt((b.volume - b.buyVolume) / this.peak) * (H - mid) * 0.9;
      ctx.globalAlpha = fresh * 0.75;
      ctx.fillStyle = INK.up;
      ctx.fillRect(x(i), mid - up, width, up);
      ctx.fillStyle = INK.down;
      ctx.fillRect(x(i), mid + 1, width, down);
    });
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK.text;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    bars.forEach((b, i) => (i === 0 ? ctx.moveTo(x(i), y(b.close)) : ctx.lineTo(x(i) + width / 2, y(b.close))));
    ctx.stroke();
    ctx.fillStyle = INK.you;
    ctx.beginPath();
    ctx.arc(x(bars.length - 1) + width / 2, y(f.last), 4, 0, Math.PI * 2);
    ctx.fill();
  }
}
