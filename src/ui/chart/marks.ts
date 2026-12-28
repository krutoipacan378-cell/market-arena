import type { ActiveEvent, Bar, NewsItem, PlayerFill } from '../../worker/protocol';
import { eventSpec } from '../../sim/events/catalog';
import { BAR_MS } from '../market';
import { font, INK } from '../theme';
import type { Series } from './candles';
import type { View } from './view';

export type MarkItem =
  | { readonly type: 'news'; readonly news: NewsItem }
  | { readonly type: 'event'; readonly event: ActiveEvent }
  | { readonly type: 'fill'; readonly fill: PlayerFill };

/** Метки одной свечи или соседних, если свечи у́же метки. */
export interface Mark {
  readonly lane: 'top' | 'buy' | 'sell';
  readonly items: MarkItem[];
  /** Самое важное: по нему место, цвет и значок. */
  lead: MarkItem;
  key: number;
}

const WIDTH = 18;
/** Высота полосы новостей и событий над ценой. */
export const LANE = 20;

export const itemTime = (m: MarkItem): number => (m.type === 'news' ? m.news.time : m.type === 'event' ? m.event.startedAt : m.fill.time);
export const itemBar = (m: MarkItem): number => (m.type === 'fill' ? m.fill.bar : Math.floor(itemTime(m) / BAR_MS));
const weight = (m: MarkItem): number => (m.type === 'news' ? m.news.importance : m.type === 'event' ? (eventSpec(m.event.id).major ? 3.5 : 2.5) : 0);

export function sameItem(a: MarkItem, b: MarkItem | null): boolean {
  if (a.type === 'news') return b?.type === 'news' && a.news.id === b.news.id;
  if (a.type === 'event') return b?.type === 'event' && a.event.uid === b.event.uid;
  return b?.type === 'fill' && a.fill.id === b.fill.id;
}

export type Tone = 'good' | 'bad' | 'odd';
export function itemTone(m: MarkItem): Tone {
  if (m.type === 'event') return eventSpec(m.event.id).tone;
  if (m.type === 'news') return m.news.sentiment > 0 ? 'good' : m.news.sentiment < 0 ? 'bad' : 'odd';
  return 'odd';
}
export const toneArrow = (t: Tone): string => (t === 'good' ? '▲' : t === 'bad' ? '▼' : '◆');

/** Что стало со слухом: опровергнут, подтверждён или пока неизвестно. */
export function verdict(n: NewsItem, all: readonly NewsItem[]): 'denial' | 'confirm' | null {
  for (const a of all) if (a.about === n.id && (a.kind === 'denial' || a.kind === 'confirm')) return a.kind;
  return null;
}

export function cluster(
  news: readonly NewsItem[],
  events: readonly ActiveEvent[],
  fills: readonly PlayerFill[],
  per: number,
  bucket: number,
): Mark[] {
  const out = new Map<string, Mark>();
  const add = (item: MarkItem, lane: Mark['lane']): void => {
    const key = Math.floor(itemBar(item) / per);
    const id = `${lane}${Math.floor(key / bucket)}`;
    const m = out.get(id);
    if (!m) out.set(id, { lane, items: [item], lead: item, key });
    else {
      m.items.push(item);
      if (weight(item) >= weight(m.lead)) {
        m.lead = item;
        m.key = key;
      }
    }
  };
  for (const n of news) add({ type: 'news', news: n }, 'top');
  for (const e of events) add({ type: 'event', event: e }, 'top');
  for (const f of fills) add({ type: 'fill', fill: f }, f.side);
  for (const m of out.values()) if (m.lane === 'top' && m.items.length > 1) m.items.sort((a, b) => itemTime(a) - itemTime(b));
  return [...out.values()];
}

export interface Change {
  readonly label: string;
  /** Доля; 'wait' — время ещё не прошло; null — рынок уже забыл эти бары. */
  readonly value: number | 'wait' | null;
}

/** Цена закрытия бара i: только по закрытым барам. */
export function closeAt(bars: readonly Bar[], i: number): number | 'wait' | null {
  const first = bars[0]?.i;
  const last = bars.at(-1)?.i;
  if (first === undefined || last === undefined || i > last) return 'wait';
  return i < first ? null : (bars[i - first]?.close ?? null);
}

/** Как изменилась цена через steps баров после бара i по сравнению с base. */
export function changesAfter(bars: readonly Bar[], i: number, base: number | null, steps: readonly { label: string; bars: number }[]): Change[] {
  return steps.map(({ label, bars: n }) => {
    const p = closeAt(bars, i + n);
    return { label, value: typeof p !== 'number' ? p : base === null || base <= 0 ? null : p / base - 1 };
  });
}

/** Метки на холсте. Группировка считается заново, только когда меняются данные или масштаб. */
export class Marks {
  private list: Mark[] = [];
  private seen: readonly [unknown, unknown, number, number, number] = [null, null, 0, 0, 0];
  /** Где сейчас нарисованы метки: x, y. */
  private readonly spots: { x: number; y: number; mark: Mark }[] = [];

  update(news: readonly NewsItem[], events: readonly ActiveEvent[], fills: readonly PlayerFill[], per: number, step: number): void {
    const bucket = Math.max(1, Math.ceil(WIDTH / step));
    const s = this.seen;
    if (s[0] === news && s[1] === events && s[2] === fills.length && s[3] === per && s[4] === bucket) return;
    this.seen = [news, events, fills.length, per, bucket];
    this.list = cluster(news, events, fills, per, bucket);
  }

  hit(x: number, y: number, touch: boolean): Mark | null {
    let best: Mark | null = null;
    let near = touch ? 24 : 12;
    for (const s of this.spots) {
      const d = Math.max(Math.abs(s.x - x), Math.abs(s.y - y));
      if (d < near) {
        near = d;
        best = s.mark;
      }
    }
    return best;
  }

  /** Метка с этой новостью или ближайшая к бару; для клавиатуры и ленты новостей. */
  find(newsId: number | undefined, bar: number, reach: number): { mark: Mark; at: number } | null {
    let best: { mark: Mark; at: number } | null = null;
    let near = reach;
    for (const mark of this.list) {
      for (const [at, m] of mark.items.entries()) {
        if (newsId !== undefined) {
          if (m.type === 'news' && m.news.id === newsId) return { mark, at };
          continue;
        }
        const d = Math.abs(itemBar(m) - bar);
        if (d > near) continue;
        near = d;
        best = { mark, at };
      }
    }
    return best;
  }

  draw(ctx: CanvasRenderingContext2D, v: View, series: Series, lineEnd: number, open: MarkItem | null): void {
    this.spots.length = 0;
    for (const mark of this.list) {
      const x = v.x(mark.key);
      if (x < -10 || x > v.w + 2) continue;
      const active = open !== null && mark.items.some((m) => sameItem(m, open));
      if (mark.lane === 'top') this.top(ctx, mark, x, lineEnd, active);
      else this.fill(ctx, mark, x, v, series, active);
    }
  }

  private top(ctx: CanvasRenderingContext2D, mark: Mark, x: number, lineEnd: number, active: boolean): void {
    const { lead } = mark;
    const cx = Math.round(x) + 0.5;
    const cy = LANE / 2;
    this.spots.push({ x: cx, y: cy, mark });
    const tone = itemTone(lead);
    const color = tone === 'good' ? INK.up : tone === 'bad' ? INK.down : INK.text2;
    // Линия через весь график только у крупного: иначе за частоколом не видно цены.
    if (active || weight(lead) >= 3) {
      ctx.strokeStyle = active ? INK.hair : INK.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, LANE - 2);
      ctx.lineTo(cx, lineEnd);
      ctx.stroke();
    }
    const n = mark.items.length;
    const label = n > 1 ? String(Math.min(99, n)) : '';
    const w = n > 9 ? 19 : 15;
    const hollow = n === 1 && lead.type === 'news' && lead.news.kind === 'rumor';
    ctx.fillStyle = ctx.strokeStyle = color;
    if (n === 1 && lead.type === 'event') {
      // Событие — ромб, новость — квадрат.
      ctx.beginPath();
      ctx.moveTo(cx, cy - 8.5);
      ctx.lineTo(cx + 8.5, cy);
      ctx.lineTo(cx, cy + 8.5);
      ctx.lineTo(cx - 8.5, cy);
      ctx.fill();
    } else if (hollow) {
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - w / 2 + 0.75, cy - 6.25, w - 1.5, 12.5);
    } else ctx.fillRect(cx - w / 2, cy - 7, w, 14);
    if (active) {
      ctx.strokeStyle = INK.text;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - w / 2 - 2, cy - 9, w + 4, 18);
    }
    ctx.fillStyle = hollow ? color : INK.ground;
    if (label) {
      ctx.font = font(11, 600);
      ctx.textAlign = 'center';
      ctx.fillText(label, cx, cy + 1);
    } else if (tone === 'odd') ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
    else triangle(ctx, cx, cy, 3.6, tone === 'good');
  }

  private fill(ctx: CanvasRenderingContext2D, mark: Mark, x: number, v: View, series: Series, active: boolean): void {
    const g = series.at(mark.key);
    if (!g) return;
    const buy = mark.lane === 'buy';
    const edge = v.y(buy ? g.low : g.high);
    if (edge < v.top - 4 || edge > v.bot + 4) return;
    const y = Math.max(v.top + 6, Math.min(v.bot - 6, edge + (buy ? 9 : -9)));
    this.spots.push({ x, y, mark });
    ctx.fillStyle = active ? INK.text : INK.plate;
    triangle(ctx, x, y, active ? 8 : 6.5, buy);
    ctx.fillStyle = INK.you;
    triangle(ctx, x, y, 4.5, buy);
    if (mark.items.length < 2) return;
    ctx.font = font(11);
    ctx.textAlign = 'center';
    ctx.fillStyle = INK.text2;
    const ty = y + (buy ? 12 : -11);
    if (ty > v.top && ty < v.bot + 4) ctx.fillText(String(mark.items.length), x, ty);
  }
}

export function triangle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, up: boolean): void {
  const d = up ? -1 : 1;
  ctx.beginPath();
  ctx.moveTo(cx, cy + d * r);
  ctx.lineTo(cx - r, cy - d * r * 0.8);
  ctx.lineTo(cx + r, cy - d * r * 0.8);
  ctx.fill();
}
