import type { Debrief } from '../../worker/protocol';
import { eventSpec } from '../../sim/events/catalog';
import { niceTicks, Surface } from '../chart/canvas';
import { attr, h, key, txt } from '../dom';
import { clock, type Fmt, plural } from '../format';
import { font, INK } from '../theme';

type Deal = Debrief['deals'][number];
interface Mark {
  readonly deal: Deal;
  readonly good: boolean;
  readonly n: number;
}

const SPEEDS = [5, 20, 60] as const;
const AXIS = 62;
const TOP = 22;
const STOCK = 44;

/** Повтор раунда: цена, заявки игрока и его сделки. Время можно крутить туда и обратно. */
export class RoundReplay {
  readonly el: HTMLElement;
  private readonly surface: Surface;
  private readonly slider: HTMLInputElement;
  private readonly facts = h('p', { class: 'rr__facts num', 'data-testid': 'rr-facts' }, ' ');
  private readonly story = h('p', { class: 'rr__story', 'data-testid': 'rr-story' }, ' ');
  private readonly playBtn: HTMLButtonElement;
  private readonly speedBtns: HTMLButtonElement[];
  private readonly marks: readonly Mark[];
  private readonly markBtns: HTMLButtonElement[];
  private t: number;
  private speed: number = SPEEDS[1];
  private raf = 0;
  private last = 0;
  private picked: Mark | null = null;

  constructor(
    private readonly d: Debrief,
    private readonly fmt: Fmt,
  ) {
    const end = this.end;
    this.t = end;
    this.marks = [...d.best.map((deal, i) => ({ deal, good: true, n: i + 1 })), ...d.worst.map((deal, i) => ({ deal, good: false, n: i + 1 }))];
    const canvas = h('canvas', { class: 'rr__canvas', role: 'img', 'aria-label': 'Повтор раунда: цена, твои заявки и сделки. Время меняет ползунок ниже.' });
    this.slider = h('input', { type: 'range', min: 0, max: end, step: 1000, value: end, 'aria-label': 'Время раунда', 'data-testid': 'rr-slider' });
    this.slider.addEventListener('input', () => {
      this.stop();
      this.seek(Number(this.slider.value));
    });
    this.playBtn = key('Смотреть', { id: 'rr-play', kind: 'plain', onclick: () => this.toggle() });
    this.speedBtns = SPEEDS.map((v) => h('button', { type: 'button', 'data-testid': `rr-x${v}`, 'aria-pressed': String(v === this.speed), onclick: () => this.setSpeed(v) }, `×${v}`));
    this.markBtns = this.marks.map((m) =>
      h(
        'button',
        { type: 'button', class: 'rr__mark num', 'data-tone': m.good ? 'up' : 'down', 'aria-pressed': 'false', onclick: () => this.pick(m) },
        `${m.good ? 'Лучшая' : 'Худшая'} ${m.n}`,
        h('b', null, fmt.money(m.deal.result, { sign: true })),
      ),
    );
    this.el = h(
      'div',
      { class: 'rr', 'data-testid': 'round-replay' },
      canvas,
      h('div', { class: 'rr__bar' }, this.playBtn, h('div', { class: 'seg', role: 'group', 'aria-label': 'Скорость повтора' }, ...this.speedBtns), this.slider),
      this.facts,
      this.story,
      this.marks.length > 0 ? h('div', { class: 'rr__marks', role: 'group', 'aria-label': 'Лучшие и худшие сделки' }, ...this.markBtns) : null,
    );
    this.surface = new Surface(canvas, () => this.draw());
    const drag = (e: PointerEvent): void => {
      const plot = this.surface.w - AXIS;
      this.stop();
      this.seek((e.offsetX / Math.max(1, plot)) * this.end);
    };
    canvas.addEventListener('pointerdown', (e) => {
      const hit = this.marks.find((m) => Math.hypot(this.x(m.deal.time) - e.offsetX, this.yOf(m) - e.offsetY) < 16);
      if (hit) {
        this.pick(hit);
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      drag(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) drag(e);
    });
  }

  private get end(): number {
    return Math.max(1000, this.d.curve.at(-1)?.t ?? this.d.durationMs);
  }

  private toggle(): void {
    if (this.raf) {
      this.stop();
      return;
    }
    if (this.t >= this.end) this.t = 0;
    this.picked = null;
    this.last = performance.now();
    txt(this.playBtn.querySelector('span') as Element, 'Пауза');
    const tick = (now: number): void => {
      const next = this.t + (now - this.last) * this.speed;
      this.last = now;
      this.raf = next < this.end ? requestAnimationFrame(tick) : 0;
      if (!this.raf) this.stop();
      this.seek(next);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    txt(this.playBtn.querySelector('span') as Element, 'Смотреть');
  }

  private setSpeed(v: number): void {
    this.speed = v;
    this.speedBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(SPEEDS[i] === v)));
  }

  private pick(m: Mark): void {
    this.stop();
    this.seek(m.deal.time);
    this.picked = m;
    this.draw();
  }

  private seek(t: number): void {
    this.t = Math.min(this.end, Math.max(0, t));
    this.picked = null;
    this.slider.value = String(this.t);
    this.slider.setAttribute('aria-valuetext', clock(this.t));
    this.slider.style.setProperty('--share', `${((this.t / this.end) * 100).toFixed(1)}%`);
    this.draw();
  }

  private x(t: number): number {
    return (t / this.end) * (this.surface.w - AXIS - 4);
  }

  private scale = { lo: 0, hi: 1, h: 1 };
  private y(p: number): number {
    const { lo, hi, h: H } = this.scale;
    return TOP + ((hi - p) / (hi - lo)) * H;
  }

  /** Метка стоит под покупкой и над продажей, чтобы не закрывать цену. */
  private yOf(m: Mark): number {
    return this.y(m.deal.price) + (m.deal.side === 'buy' ? 18 : -18);
  }

  draw(): void {
    this.tell();
    if (!this.surface.begin()) return;
    const { ctx, w, h: H } = this.surface;
    const { bars, quotes, events, news } = this.d.replay;
    const plot = w - AXIS;
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of bars) {
      lo = Math.min(lo, b.low);
      hi = Math.max(hi, b.high);
    }
    for (const x of this.d.deals) {
      lo = Math.min(lo, x.price);
      hi = Math.max(hi, x.price);
    }
    if (!(hi > lo)) [lo, hi] = [(this.d.curve[0]?.price ?? 1) - 10, (this.d.curve[0]?.price ?? 1) + 10];
    const pad = (hi - lo) * 0.12;
    this.scale = { lo: lo - pad, hi: hi + pad, h: H - TOP - STOCK - 24 };
    ctx.font = font(12);
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 1;
    ctx.textAlign = 'left';
    for (const v of niceTicks(this.scale.lo / 100, this.scale.hi / 100, this.scale.h / 38, 0.01)) {
      const y = Math.round(this.y(v * 100)) + 0.5;
      ctx.strokeStyle = INK.grid;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(plot, y);
      ctx.stroke();
      ctx.fillStyle = INK.text3;
      ctx.fillText(this.fmt.price(v * 100), plot + 8, y);
    }
    ctx.textAlign = 'center';
    for (const m of niceTicks(0, this.end / 60_000, 6, 0.5)) {
      const cx = this.x(m * 60_000);
      if (cx > 14 && cx < plot - 14) ctx.fillText(clock(m * 60_000), cx, H - 8);
    }

    // Действующие события: полоса сверху с названием.
    ctx.textAlign = 'left';
    let free = 0;
    for (const e of events) {
      const a = this.x(e.t);
      const z = Math.min(plot, this.x(Math.min(e.until, this.end)));
      ctx.globalAlpha = e.t <= this.t ? 1 : 0.35;
      ctx.fillStyle = INK.line;
      ctx.fillRect(a, 0, Math.max(2, z - a), 3);
      ctx.fillStyle = INK.text2;
      const name = eventSpec(e.id).name;
      const width = ctx.measureText(name).width;
      if (a >= free && a + width < plot) {
        ctx.fillText(name, a, 12);
        free = a + width + 12;
      }
    }

    // Свечи: группируются, чтобы не сливались на узком экране. Будущее бледное.
    const group = Math.max(1, Math.ceil(4 / Math.max(0.1, plot / Math.max(1, bars.length))));
    const body = Math.max(1.5, (plot / Math.max(1, bars.length)) * group * 0.62);
    for (let i = 0; i < bars.length; i += group) {
      const part = bars.slice(i, i + group);
      const a = part[0] as (typeof bars)[number];
      const z = part.at(-1) as (typeof bars)[number];
      const t = (i + group / 2) * 1000;
      const up = z.close >= a.open;
      ctx.globalAlpha = i * 1000 <= this.t ? 1 : 0.16;
      ctx.strokeStyle = ctx.fillStyle = up ? INK.up : INK.down;
      const cx = this.x(t);
      ctx.beginPath();
      ctx.moveTo(cx, this.y(Math.max(...part.map((b) => b.high))));
      ctx.lineTo(cx, this.y(Math.min(...part.map((b) => b.low))));
      ctx.stroke();
      const top = this.y(Math.max(a.open, z.close));
      ctx.fillRect(cx - body / 2, top, body, Math.max(1, this.y(Math.min(a.open, z.close)) - top));
    }

    // Заявки игрока ступеньками.
    ctx.strokeStyle = INK.you;
    ctx.globalAlpha = 0.75;
    for (const side of ['bid', 'ask'] as const) {
      ctx.beginPath();
      let on = false;
      for (const q of quotes) {
        if (q.t > this.t) break;
        const p = q[side];
        if (p === null) {
          on = false;
          continue;
        }
        const y = this.y(p);
        if (on) ctx.lineTo(this.x(q.t), y);
        else ctx.moveTo(this.x(q.t), y);
        ctx.lineTo(this.x(Math.min(this.t, q.t + 1000)), y);
        on = true;
      }
      ctx.stroke();
    }

    // Все сделки точками, лучшие и худшие с номерами.
    ctx.globalAlpha = 1;
    for (const x of this.d.deals) {
      if (x.time > this.t) break;
      const cx = this.x(x.time);
      const cy = this.y(x.price);
      const dir = x.side === 'buy' ? 1 : -1;
      ctx.fillStyle = INK.you;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx - 3.5, cy + dir * 7);
      ctx.lineTo(cx + 3.5, cy + dir * 7);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.font = font(12, 600);
    for (const m of this.marks) {
      const cx = this.x(m.deal.time);
      const cy = this.yOf(m);
      ctx.globalAlpha = m.deal.time <= this.t ? 1 : 0.4;
      ctx.fillStyle = INK.plate;
      ctx.strokeStyle = m.good ? INK.up : INK.down;
      ctx.lineWidth = this.picked === m ? 3 : 1.5;
      ctx.beginPath();
      // Круг у удачной, квадрат у неудачной: видно и без цвета.
      if (m.good) ctx.arc(cx, cy, 9, 0, 7);
      else ctx.rect(cx - 8, cy - 8, 16, 16);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK.text;
      ctx.fillText(String(m.n), cx, cy + 0.5);
    }
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;

    for (const n of news) {
      const cx = this.x(n.t);
      ctx.globalAlpha = n.t <= this.t ? 1 : 0.35;
      ctx.fillStyle = n.sentiment >= 0 ? INK.up : INK.down;
      ctx.fillRect(Math.round(cx) - 1, TOP - 2, 2, 7);
    }
    ctx.globalAlpha = 1;
    this.stock(ctx, H - STOCK - 18, plot);

    const cx = Math.round(this.x(this.t)) + 0.5;
    ctx.strokeStyle = INK.text;
    ctx.beginPath();
    ctx.moveTo(cx, TOP - 4);
    ctx.lineTo(cx, H - 18);
    ctx.stroke();
  }

  /** Запас акций относительно стартового. */
  private stock(ctx: CanvasRenderingContext2D, top: number, plot: number): void {
    const { curve, startShares } = this.d;
    const far = Math.max(10, ...curve.map((c) => Math.abs(c.shares - startShares)));
    const mid = top + STOCK / 2;
    ctx.strokeStyle = INK.line;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(mid) + 0.5);
    ctx.lineTo(plot, Math.round(mid) + 0.5);
    ctx.stroke();
    ctx.fillStyle = INK.text3;
    const step = Math.max(1, this.x(1000));
    for (const c of curve) {
      const dy = ((c.shares - startShares) / far) * (STOCK / 2 - 3);
      ctx.globalAlpha = c.t <= this.t ? 0.8 : 0.2;
      const cx = this.x(c.t);
      ctx.fillRect(cx, dy > 0 ? mid - dy : mid, Math.min(step, plot - cx), Math.abs(dy));
    }
    ctx.globalAlpha = 1;
    ctx.font = font(12);
    ctx.textAlign = 'left';
    ctx.fillText('запас', plot + 8, mid);
  }

  /** Подписи под графиком: что происходит в этот момент. */
  private tell(): void {
    const { curve, replay, deals } = this.d;
    const c = curve[Math.min(curve.length - 1, Math.round(this.t / 1000))];
    if (c) txt(this.facts, `${clock(this.t)}  прибыль ${this.fmt.money(c.pnl, { sign: true })}, цена ${this.fmt.price(c.price)}, акций ${this.fmt.qty(c.shares)}`);
    this.markBtns.forEach((b, i) => attr(b, 'aria-pressed', String(this.marks[i] === this.picked)));
    if (this.picked) {
      txt(this.story, this.picked.deal.why);
      return;
    }
    const near = <T extends { readonly t: number }>(list: readonly T[], ms: number): T | undefined => list.filter((x) => x.t <= this.t && this.t - x.t < ms).at(-1);
    const n = near(replay.news, 12_000);
    const e = near(replay.events, 8000);
    const done = deals.filter((x) => x.time <= this.t).length;
    txt(
      this.story,
      e ? `Событие: ${eventSpec(e.id).name}.` : n ? `Новость: ${n.headline}.` : `К этому моменту ${done} ${plural(done, 'сделка', 'сделки', 'сделок')}.`,
    );
  }

  dispose(): void {
    this.stop();
    this.surface.dispose();
  }
}
