import { num, pct, plural, type Fmt } from '../format';
import { font, INK } from '../theme';
import type { View } from './view';

export type Tool = 'trend' | 'level' | 'ruler' | 'fib';
export const TOOLS: readonly { readonly id: Tool; readonly name: string; readonly hint: string }[] = [
  { id: 'trend', name: 'Линия тренда', hint: 'две точки' },
  { id: 'level', name: 'Уровень', hint: 'одна цена' },
  { id: 'ruler', name: 'Линейка', hint: 'сколько прошла цена' },
  { id: 'fib', name: 'Фибоначчи', hint: 'уровни отката' },
];
export const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/** Точка на рынке: b — место на оси баров (дробное), p — цена в тиках. От масштаба и интервала не зависит. */
export interface Spot {
  b: number;
  p: number;
}
export interface Drawing {
  readonly tool: Tool;
  readonly a: Spot;
  readonly z: Spot;
}
export type Grip = 'a' | 'z' | 'body';

/** Бар ↔ номер свечи: центр свечи key лежит посередине её баров. */
export const toKey = (b: number, per: number): number => b / per - 0.5;
export const toBar = (key: number, per: number): number => (key + 0.5) * per;

export interface Measure {
  readonly change: number;
  readonly share: number;
  readonly candles: number;
}
export function measure(a: Spot, z: Spot, per: number): Measure {
  return { change: z.p - a.p, share: a.p > 0 ? z.p / a.p - 1 : 0, candles: Math.round((z.b - a.b) / per) };
}

export function fibPrices(a: Spot, z: Spot): number[] {
  // 0 — конец движения, 1 — его начало: откат отсчитывается от конца.
  return FIB.map((k) => z.p + (a.p - z.p) * k);
}

/** Расстояние от точки до отрезка, px. */
export function toSegment(x: number, y: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const t = len > 0 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len)) : 0;
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
}

/** Рисунки на графике. Живут, пока жив рынок. */
export class Drawings {
  readonly items: Drawing[] = [];
  selected: Drawing | null = null;
  draft: Drawing | null = null;

  clear(): void {
    this.items.length = 0;
    this.selected = this.draft = null;
  }

  remove(d: Drawing): void {
    const i = this.items.indexOf(d);
    if (i >= 0) this.items.splice(i, 1);
    if (this.selected === d) this.selected = null;
  }

  /** Черновик готов. Две одинаковые точки ничего не значат: такой рисунок отбрасывается. */
  commit(): void {
    const d = this.draft;
    this.draft = null;
    if (!d || (d.tool !== 'level' && d.a.b === d.z.b && d.a.p === d.z.p)) return;
    this.items.push(d);
    this.selected = d;
  }

  hit(x: number, y: number, v: View, per: number, touch: boolean): { d: Drawing; grip: Grip } | null {
    const near = touch ? 18 : 7;
    const X = (s: Spot): number => v.x(toKey(s.b, per));
    const s = this.selected;
    // Точки выбранного рисунка важнее всего, что под ними.
    if (s && s.tool !== 'level') {
      for (const grip of ['z', 'a'] as const) if (Math.hypot(x - X(s[grip]), y - v.y(s[grip].p)) < near + 4) return { d: s, grip };
    }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const d = this.items[i];
      if (!d) continue;
      const [x1, x2, y1, y2] = [X(d.a), X(d.z), v.y(d.a.p), v.y(d.z.p)];
      const inside = x > Math.min(x1, x2) - near && x < Math.max(x1, x2) + near;
      const on =
        d.tool === 'level'
          ? Math.abs(y - y1) < near
          : d.tool === 'trend'
            ? toSegment(x, y, x1, y1, x2, y2) < near
            : d.tool === 'fib'
              ? inside && fibPrices(d.a, d.z).some((p) => Math.abs(y - v.y(p)) < near)
              : inside && y > Math.min(y1, y2) - near && y < Math.max(y1, y2) + near;
      if (on) return { d, grip: 'body' };
    }
    return null;
  }

  draw(ctx: CanvasRenderingContext2D, v: View, per: number, fmt: Fmt, span: (candles: number) => string): void {
    ctx.save();
    for (const d of this.items) this.one(ctx, d, v, per, fmt, span, d === this.selected);
    if (this.draft) this.one(ctx, this.draft, v, per, fmt, span, true);
    ctx.restore();
  }

  private one(ctx: CanvasRenderingContext2D, d: Drawing, v: View, per: number, fmt: Fmt, span: (n: number) => string, active: boolean): void {
    const x1 = v.x(toKey(d.a.b, per));
    const x2 = v.x(toKey(d.z.b, per));
    const y1 = v.y(d.a.p);
    const y2 = v.y(d.z.p);
    ctx.strokeStyle = active ? INK.text : INK.text2;
    ctx.lineWidth = active ? 1.75 : 1.25;
    ctx.setLineDash([]);
    ctx.beginPath();
    if (d.tool === 'level') {
      ctx.moveTo(0, Math.round(y1) + 0.5);
      ctx.lineTo(v.w, Math.round(y1) + 0.5);
      ctx.stroke();
      return;
    }
    if (d.tool === 'trend') {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (d.tool === 'ruler') this.ruler(ctx, d, x1, y1, x2, y2, v, per, fmt, span);
    else this.fib(ctx, d, x1, x2, v, fmt);
    if (!active) return;
    for (const [x, y] of [
      [x1, y1],
      [x2, y2],
    ] as const) {
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, 7);
      ctx.fillStyle = INK.plate;
      ctx.fill();
      ctx.lineWidth = 1.75;
      ctx.stroke();
    }
  }

  private ruler(
    ctx: CanvasRenderingContext2D,
    d: Drawing,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    v: View,
    per: number,
    fmt: Fmt,
    span: (n: number) => string,
  ): void {
    const m = measure(d.a, d.z, per);
    const color = m.change >= 0 ? INK.up : INK.down;
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = color;
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    const mid = (x1 + x2) / 2;
    const dir = Math.sign(y2 - y1) || 1;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y1);
    ctx.moveTo(x1, y2);
    ctx.lineTo(x2, y2);
    ctx.moveTo(mid, y1);
    ctx.lineTo(mid, y2);
    if (Math.abs(y2 - y1) > 10) {
      ctx.moveTo(mid - 4, y2 - dir * 5);
      ctx.lineTo(mid, y2);
      ctx.lineTo(mid + 4, y2 - dir * 5);
    }
    ctx.stroke();
    ctx.strokeStyle = INK.text;
    const n = Math.abs(m.candles);
    const lines = [
      `${pct(m.share)}  ${fmt.price(m.change, true)}\u00a0$`,
      `${num(m.candles)} ${plural(n, 'свеча', 'свечи', 'свечей')}, ${span(n)}`,
    ];
    ctx.font = font(12, 500);
    ctx.textAlign = 'center';
    const w = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 16;
    const below = dir > 0;
    // Подпись у конца линейки, но всегда целиком в поле.
    const top = Math.max(v.top, Math.min(v.bot - 38, below ? y2 + 8 : y2 - 46));
    const cx = Math.max(w / 2 + 2, Math.min(v.w - w / 2 - 2, mid));
    ctx.fillStyle = INK.plate;
    ctx.fillRect(cx - w / 2, top, w, 38);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w / 2, below ? top : top + 36, w, 2);
    ctx.fillStyle = INK.text;
    ctx.fillText(lines[0] ?? '', cx, top + 12);
    ctx.fillStyle = INK.text2;
    ctx.font = font(12);
    ctx.fillText(lines[1] ?? '', cx, top + 27);
  }

  private fib(ctx: CanvasRenderingContext2D, d: Drawing, x1: number, x2: number, v: View, fmt: Fmt): void {
    const left = Math.min(x1, x2);
    const right = Math.max(Math.max(x1, x2), left + 90);
    const prices = fibPrices(d.a, d.z);
    ctx.font = font(11);
    // Подписи слева от уровней; если места нет — справа внутри.
    const outside = left > 96;
    ctx.textAlign = outside ? 'right' : 'left';
    let used = Infinity;
    prices.forEach((p, i) => {
      const y = Math.round(v.y(p)) + 0.5;
      const k = FIB[i] ?? 0;
      ctx.globalAlpha = k === 0 || k === 1 || k === 0.5 ? 1 : 0.65;
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (Math.abs(y - used) < 12) return;
      used = y;
      const label = `${num(k, 3)}  ${fmt.price(Math.round(p))}`;
      const w = ctx.measureText(label).width;
      const ly = outside ? y : y - 7;
      ctx.globalAlpha = 0.82;
      ctx.fillStyle = INK.plate;
      ctx.fillRect((outside ? left - 6 - w : left + 4) - 3, ly - 6, w + 6, 12);
      ctx.globalAlpha = 1;
      ctx.fillStyle = INK.text2;
      ctx.fillText(label, outside ? left - 6 : left + 4, ly + 0.5);
    });
    ctx.globalAlpha = 0.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, v.y(d.a.p));
    ctx.lineTo(x2, v.y(d.z.p));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }
}
