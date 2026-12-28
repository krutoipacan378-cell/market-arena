import type { Fmt } from '../format';
import { num } from '../format';
import { font, INK } from '../theme';
import type { Calc } from './indicators';
import { niceTicks } from './canvas';
import type { Kind, Prefs } from './prefs';
import type { View } from './view';

type Ctx = CanvasRenderingContext2D;
type Col = readonly number[];

/** Оттенок линии индикатора. Светлота берётся у цвета темы, поэтому линия читается и на светлом, и на тёмном. */
const tint = (hue: number): string => `oklch(from ${INK.you} l 0.12 ${hue})`;
export const inkOf = (id: 'sma' | 'ema' | 'vwap' | 'boll' | 'rsi' | 'macd' | 'signal'): string =>
  id === 'boll' ? INK.text3 : tint(id === 'ema' || id === 'signal' ? 310 : id === 'vwap' ? 350 : 245);

export interface Pane {
  readonly id: 'rsi' | 'macd';
  readonly top: number;
  readonly bot: number;
}
/** Видимые свечи: места в массивах, включительно. */
export interface Span {
  readonly from: number;
  readonly to: number;
}
export interface LegendItem {
  readonly name: string;
  readonly ink: string;
  readonly text: string;
}

function hline(ctx: Ctx, y: number, x2: number): void {
  const yy = Math.round(y) + 0.5;
  ctx.moveTo(0, yy);
  ctx.lineTo(x2, yy);
}

/** Линия по столбцу значений. Где значения ещё нет, линии тоже нет. */
function line(ctx: Ctx, col: Col, s: Span, x0: number, step: number, y: (v: number) => number, ink: string, width: number, dash: number[] = []): void {
  ctx.strokeStyle = INK.text2;
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  let pen = false;
  for (let i = s.from; i <= s.to; i++) {
    const v = col[i] ?? NaN;
    if (Number.isNaN(v)) {
      pen = false;
      continue;
    }
    const x = x0 + (i - s.from) * step;
    if (pen) ctx.lineTo(x, y(v));
    else ctx.moveTo(x, y(v));
    pen = true;
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Объём и свечи. Растущая свеча полая, падающая залита: они различимы и без цвета. */
export function candles(ctx: Ctx, calc: Calc, kind: Kind, v: View, s: Span, volBot: number, volH: number): void {
  const { groups } = calc.series;
  const { step } = v;
  const x0 = v.x(groups[s.from]?.key ?? 0);
  // Нечётная ширина: фитиль стоит ровно посередине.
  const body = step < 3 ? 1 : Math.min(41, Math.floor(step * 0.7) | 1);
  const half = (body - 1) / 2;
  ctx.save();
  if (volH > 0) {
    ctx.beginPath();
    ctx.rect(0, volBot - volH, v.w, volH);
    ctx.clip();
    let max = 1;
    for (let i = s.from; i <= s.to; i++) max = Math.max(max, groups[i]?.volume ?? 0);
    ctx.globalAlpha = 0.3;
    for (const up of [true, false]) {
      ctx.fillStyle = up ? INK.up : INK.down;
      for (let i = s.from; i <= s.to; i++) {
        const g = groups[i];
        if (!g || g.close >= g.open !== up || g.volume <= 0) continue;
        const h = Math.max(1, Math.round((g.volume / max) * volH));
        ctx.fillRect(Math.round(x0 + (i - s.from) * step) - half, volBot - h, body, h);
      }
    }
  }
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, v.top - 2, v.w, v.bot - v.top + 4);
  ctx.clip();
  if (kind === 'line') line(ctx, calc.closes, s, x0, step, (p) => v.y(p), INK.text, 1.75);
  else {
    const [ho, hh, hl, hc] = kind === 'heikin' ? calc.heikin() : [];
    for (const up of [true, false]) {
      ctx.fillStyle = up ? INK.up : INK.down;
      for (let i = s.from; i <= s.to; i++) {
        const g = groups[i];
        if (!g) continue;
        const open = ho?.[i] ?? g.open;
        const close = hc?.[i] ?? g.close;
        if (close >= open !== up) continue;
        const cx = Math.round(x0 + (i - s.from) * step);
        const top = Math.round(v.y(Math.max(open, close)));
        const bh = Math.max(1, Math.round(v.y(Math.min(open, close))) - top);
        const wickTop = Math.round(v.y(hh?.[i] ?? g.high));
        const wickBot = Math.round(v.y(hl?.[i] ?? g.low));
        if (body < 5 || bh < 4 || !up) {
          ctx.fillRect(cx, wickTop, 1, Math.max(1, wickBot - wickTop));
          ctx.fillRect(cx - half, top, body, bh);
          continue;
        }
        ctx.fillRect(cx, wickTop, 1, top - wickTop);
        ctx.fillRect(cx, top + bh, 1, wickBot - top - bh);
        ctx.fillRect(cx - half, top, body, 1);
        ctx.fillRect(cx - half, top + bh - 1, body, 1);
        ctx.fillRect(cx - half, top, 1, bh);
        ctx.fillRect(cx + half, top, 1, bh);
      }
    }
  }
  ctx.restore();
}

/** Линии поверх цены. Возвращает подписи для легенды; at — свеча, чьи значения показать. */
export function overlays(ctx: Ctx, calc: Calc, prefs: Prefs, v: View, s: Span, at: number, fmt: Fmt): LegendItem[] {
  const out: LegendItem[] = [];
  const { on, n } = prefs;
  if (!on.sma && !on.ema && !on.vwap && !on.boll) return out;
  const x0 = v.x(calc.series.groups[s.from]?.key ?? 0);
  const y = (p: number): number => v.y(p);
  const price = (col: Col | undefined): string => {
    const p = col?.[at] ?? NaN;
    return Number.isNaN(p) ? 'мало свечей' : fmt.price(p);
  };
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, v.top - 2, v.w, v.bot - v.top + 4);
  ctx.clip();
  if (on.boll) {
    const [mid = [], up = [], lo = []] = calc.bollinger(n.boll);
    const start = Math.max(s.from, up.findIndex((q) => !Number.isNaN(q)));
    if (start <= s.to && start >= 0 && !Number.isNaN(up[start] ?? NaN)) {
      ctx.beginPath();
      for (let i = start; i <= s.to; i++) ctx.lineTo(x0 + (i - s.from) * v.step, y(up[i] ?? NaN));
      for (let i = s.to; i >= start; i--) ctx.lineTo(x0 + (i - s.from) * v.step, y(lo[i] ?? NaN));
      ctx.globalAlpha = 0.09;
      ctx.fillStyle = INK.text3;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    const ink = inkOf('boll');
    line(ctx, up, s, x0, v.step, y, ink, 1);
    line(ctx, lo, s, x0, v.step, y, ink, 1);
    line(ctx, mid, s, x0, v.step, y, ink, 1, [4, 4]);
    const ready = !Number.isNaN(mid[at] ?? NaN);
    out.push({ name: `Bollinger ${n.boll}`, ink, text: ready ? `${price(lo)} – ${price(up)}` : 'мало свечей' });
  }
  if (on.vwap) {
    const [col = []] = calc.vwap();
    line(ctx, col, s, x0, v.step, y, inkOf('vwap'), 1.5, [2, 3]);
    out.push({ name: 'VWAP', ink: inkOf('vwap'), text: price(col) });
  }
  if (on.ema) {
    const [col = []] = calc.ema(n.ema);
    line(ctx, col, s, x0, v.step, y, inkOf('ema'), 1.5, [7, 3]);
    out.push({ name: `EMA ${n.ema}`, ink: inkOf('ema'), text: price(col) });
  }
  if (on.sma) {
    const [col = []] = calc.sma(n.sma);
    line(ctx, col, s, x0, v.step, y, inkOf('sma'), 1.5);
    out.push({ name: `SMA ${n.sma}`, ink: inkOf('sma'), text: price(col) });
  }
  ctx.restore();
  return out.reverse();
}

/** RSI или MACD под графиком. */
export function subPane(ctx: Ctx, p: Pane, calc: Calc, prefs: Prefs, v: View, s: Span, at: number, fmt: Fmt): void {
  const x0 = v.x(calc.series.groups[s.from]?.key ?? 0);
  const H = p.bot - p.top;
  ctx.strokeStyle = INK.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  hline(ctx, p.top, v.w);
  ctx.stroke();
  // Легенда занимает верхнюю строку, линии под ней.
  const top = p.top + (H > 56 ? 18 : 4);
  const bot = p.bot - 3;
  const label = (value: string, y: number): void => {
    ctx.fillStyle = INK.text3;
    ctx.font = font(11);
    ctx.textAlign = 'left';
    ctx.fillText(value, v.w + 8, y);
  };
  const none = (q: number): boolean => Number.isNaN(q);
  if (p.id === 'rsi') {
    label('70', bot - 0.7 * (bot - top));
    label('30', bot - 0.3 * (bot - top));
  } else label('0', (top + bot) / 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, p.top + 1, v.w, H - 1);
  ctx.clip();
  if (p.id === 'rsi') {
    const [col = []] = calc.rsi(prefs.n.rsi);
    const y = (q: number): number => bot - (q / 100) * (bot - top);
    ctx.globalAlpha = 0.07;
    ctx.fillStyle = INK.text3;
    ctx.fillRect(0, y(70), v.w, y(30) - y(70));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK.grid;
    ctx.beginPath();
    hline(ctx, y(70), v.w);
    hline(ctx, y(30), v.w);
    ctx.stroke();
    line(ctx, col, s, x0, v.step, y, inkOf('rsi'), 1.5);
    const q = col[at] ?? NaN;
    legend(ctx, [{ name: `RSI ${prefs.n.rsi}`, ink: inkOf('rsi'), text: none(q) ? 'мало свечей' : num(q, 1) }], p.top + 10, v.w);
  } else {
    const [main = [], signal = [], hist = []] = calc.macd();
    let max = 1;
    for (let i = s.from; i <= s.to; i++) for (const q of [main[i], signal[i], hist[i]]) if (q !== undefined && Math.abs(q) > max) max = Math.abs(q);
    const mid = (top + bot) / 2;
    const y = (q: number): number => mid - (q / max) * ((bot - top) / 2);
    ctx.strokeStyle = INK.grid;
    ctx.beginPath();
    hline(ctx, mid, v.w);
    ctx.stroke();
    const w = v.step < 3 ? 1 : Math.floor(v.step * 0.5) | 1;
    ctx.globalAlpha = 0.45;
    for (let i = s.from; i <= s.to; i++) {
      const q = hist[i] ?? NaN;
      if (none(q)) continue;
      ctx.fillStyle = q >= 0 ? INK.up : INK.down;
      const yy = Math.round(y(q));
      const zero = Math.round(mid);
      ctx.fillRect(Math.round(x0 + (i - s.from) * v.step) - (w - 1) / 2, Math.min(yy, zero), w, Math.max(1, Math.abs(zero - yy)));
    }
    ctx.globalAlpha = 1;
    line(ctx, signal, s, x0, v.step, y, inkOf('signal'), 1.25, [4, 3]);
    line(ctx, main, s, x0, v.step, y, inkOf('macd'), 1.5);
    const cell = (col: Col): string => (none(col[at] ?? NaN) ? 'мало свечей' : fmt.price(col[at] ?? 0, true));
    legend(
      ctx,
      [
        { name: 'MACD 12 26 9', ink: inkOf('macd'), text: cell(main) },
        { name: 'сигнал', ink: inkOf('signal'), text: cell(signal) },
      ],
      p.top + 10,
      v.w,
    );
  }
  ctx.restore();
}

/** Названия и последние значения рядом с цветом линии. */
export function legend(ctx: Ctx, items: readonly LegendItem[], y: number, maxW: number): void {
  let x = 8;
  ctx.textAlign = 'left';
  for (const it of items) {
    ctx.font = font(11);
    const nameW = ctx.measureText(it.name).width;
    ctx.font = font(11, 600);
    const w = 14 + nameW + 5 + ctx.measureText(it.text).width;
    if (x > 8 && x + w > maxW - 4) {
      x = 8;
      y += 16;
    }
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = INK.plate;
    ctx.fillRect(x - 4, y - 8, w + 8, 16);
    ctx.globalAlpha = 1;
    ctx.fillStyle = INK.text2;
    ctx.fillStyle = it.ink;
    ctx.fillRect(x, y - 1, 9, 2);
    ctx.fillStyle = INK.text2;
    ctx.font = font(11);
    ctx.fillText(it.name, x + 14, y + 0.5);
    ctx.fillStyle = INK.text;
    ctx.font = font(11, 600);
    ctx.fillText(it.text, x + 14 + nameW + 5, y + 0.5);
    x += w + 14;
  }
}

/** Ширина числа, в котором все цифры как «0»: не меняется вместе с ценой. */
export const digitsWidth = (ctx: Ctx, text: string): number => ctx.measureText(text.replace(/\d/g, '0')).width;

/** Число с цифрами одной ширины: у шрифта единица у́же, и бегущая цена дрожала бы. */
export function digits(ctx: Ctx, text: string, x: number, y: number): void {
  const zero = ctx.measureText('0').width;
  ctx.textAlign = 'center';
  for (const c of text) {
    const w = c >= '0' && c <= '9' ? zero : ctx.measureText(c).width;
    ctx.fillText(c, x + w / 2, y);
    x += w;
  }
}

/** Сетка и подписи цены. taken — где стоят ярлыки: под ними подписей нет. */
export function priceAxis(ctx: Ctx, v: View, fmt: Fmt, taken: readonly number[]): void {
  ctx.lineWidth = 1;
  ctx.strokeStyle = INK.grid;
  ctx.fillStyle = INK.text3;
  ctx.font = font(12);
  ctx.textAlign = 'left';
  ctx.beginPath();
  for (const p of niceTicks(v.range.lo, v.range.hi, (v.bot - v.top) / 42, 1)) {
    const y = v.y(p);
    hline(ctx, y, v.w);
    if (y > v.top + 4 && y < v.bot - 3 && taken.every((t) => Math.abs(y - t) > 15)) ctx.fillText(fmt.price(p), v.w + 8, Math.round(y) + 0.5);
  }
  ctx.stroke();
}
