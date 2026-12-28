import { cssOf, mixRgb, type Rgb } from '../../render/colors';
import { rgbOf, tone } from '../../render/colors';
import { cash, num, pct, plural } from '../../ui/format';
import { look } from '../../ui/theme';
import type { FrameMsg, LabStrategy } from '../../worker/protocol';
import { niceStep } from '../compute';
import { Balls } from '../balls';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { f32, Lines, Ribbons } from '../kit';
import type { Label } from '../labels';

const CAP = 32;
const W = 15;
const D = 12;
const HALF = 3.4;
const X0 = -W / 2;
const Z0 = D / 2;
const TRAIL = 60;

/** Карта стратегий: вправо риск, вверх доход, вглубь число сделок. */
export class StrategyMap implements Diagram {
  readonly view = { azimuth: 0.46, elevation: 0.32, radius: 9.2, half: 4.2, at: [0, 0, 0] as const, pad: 100 };
  private readonly balls: Balls;
  private readonly lines: Lines;
  private readonly ribs: Ribbons;
  private list: readonly LabStrategy[] = [];
  private readonly slot = new Map<string, number>();
  private readonly ids: string[] = [];
  private readonly now = f32(CAP * 4);
  private readonly to = f32(CAP * 4);
  private readonly alive = new Uint8Array(CAP);
  /** Пройденный путь: риск, доход, сделки. */
  private readonly trail = f32(CAP * TRAIL * 3);
  private readonly trailN = new Uint8Array(CAP);
  private trailAt = 0;
  private readonly max = { risk: 0, ret: 0, trades: 0 };
  private readonly maxTo = { risk: 1e-6, ret: 1e-4, trades: 1 };
  private fresh = true;
  private mark = -1;
  private readonly names: Label[] = [];
  private readonly rx: Label[] = [];
  private readonly ry: Label[] = [];
  private readonly rz: Label[] = [];
  private readonly axes: readonly [Label, Label, Label];

  constructor(private readonly c: Context) {
    const { bin, s, labels } = c;
    this.lines = new Lines(bin, s, 300, 0);
    this.ribs = new Ribbons(bin, s, CAP * (TRAIL + 2), 1);
    this.balls = new Balls(bin, s, CAP);
    for (const o of [this.lines.mesh, this.ribs.mesh, this.balls.mesh]) c.add(o);
    labels.spread = true;
    for (let i = 0; i < 5; i++) this.rx.push(labels.add('tick', '', { dy: 13, rank: 20 }));
    for (let i = 0; i < 9; i++) this.ry.push(labels.add('tick', '', { dx: -9, align: 1, rank: 22 }));
    for (let i = 0; i < 4; i++) this.rz.push(labels.add('tick', '', { dx: 10, align: 0, rank: 19 }));
    this.axes = [
      labels.add('axis', 'Риск: обычный скачок за 5 с', { dy: 32, rank: 40 }),
      labels.add('axis', 'Доход со старта', { dy: -14, rank: 41 }),
      labels.add('axis', 'Число сделок', { dy: 20, rank: 42 }),
    ];
    labels.resort();
    this.read();
  }

  themeChanged(): void {
    this.fresh = true;
  }

  turned(): void {
    this.fresh = true;
  }

  data(_: FrameMsg, rich: boolean): void {
    if (rich) this.read();
  }

  private read(): void {
    this.list = this.c.store.strategies;
    this.alive.fill(0);
    let risk = 1e-6;
    let ret = 1e-4;
    let trades = 1;
    for (const st of this.list) {
      let i = this.slot.get(st.strategyId);
      if (i === undefined) {
        if (this.ids.length >= CAP) continue;
        i = this.ids.length;
        this.slot.set(st.strategyId, i);
        this.ids.push(st.strategyId);
        this.names.push(this.c.labels.add('name', st.strategyId === 'player' ? 'Ты' : look(st.strategyId).name, { rank: 60 + st.count }));
        this.now.set([st.risk, st.ret, st.trades, 0], i * 4);
      }
      this.alive[i] = 1;
      this.to.set([st.risk, st.ret, st.trades, Math.sqrt(st.count)], i * 4);
      risk = Math.max(risk, st.risk);
      ret = Math.max(ret, Math.abs(st.ret));
      trades = Math.max(trades, st.trades);
    }
    this.c.labels.resort();
    this.maxTo.risk = risk * 1.05;
    this.maxTo.ret = ret * 1.08;
    this.maxTo.trades = trades * 1.05;
    if (this.max.risk === 0) Object.assign(this.max, this.maxTo);
    // След пишем раз в четыре пакета: примерно раз в секунду.
    if (this.trailAt++ % 4 === 0) {
      for (let i = 0; i < this.ids.length; i++) {
        const o = i * TRAIL * 3;
        this.trail.copyWithin(o + 3, o, o + (TRAIL - 1) * 3);
        this.trail.set([this.to[i * 4]!, this.to[i * 4 + 1]!, this.to[i * 4 + 2]!], o);
        this.trailN[i] = Math.min(TRAIL, this.trailN[i]! + 1);
      }
    }
    this.fresh = true;
  }

  private x(risk: number): number {
    return X0 + (risk / this.max.risk) * W;
  }
  private y(ret: number): number {
    return (ret / this.max.ret) * HALF;
  }
  /** Сделок у снайперов и инвесторов — в сотни раз больше или меньше, поэтому корень. */
  private z(trades: number): number {
    return Z0 - Math.sqrt(Math.max(0, trades) / this.max.trades) * D;
  }

  tick(dt: number): boolean {
    if (!this.fresh) return false;
    const e = this.c.calm ? 1 : 1 - Math.exp(-dt * 4);
    let gap = 0;
    for (const k of ['risk', 'ret', 'trades'] as const) {
      gap = Math.max(gap, Math.abs(this.maxTo[k] / this.max[k] - 1));
      this.max[k] += (this.maxTo[k] - this.max[k]) * e;
    }
    for (let i = 0; i < this.ids.length * 4; i++) {
      const d = this.to[i]! - this.now[i]!;
      this.now[i] = this.now[i]! + d * e;
      const k = i % 4;
      gap = Math.max(gap, Math.abs(d) / (k === 0 ? this.max.risk : k === 1 ? this.max.ret : k === 2 ? this.max.trades : 4));
    }
    this.fresh = gap > 0.002;
    this.draw();
    return true;
  }

  private rgb(i: number): Rgb {
    const id = this.ids[i]!;
    return id === 'player' ? this.c.s.pal.you : tone(rgbOf(look(id).color));
  }

  private draw(): void {
    const { pal } = this.c.s;
    const l = this.lines;
    const x1 = -X0;
    const z1 = Z0 - D;
    const { front, right } = this.c;
    const zf = front * Z0;
    const xr = right * x1;
    const vx = -front * x1;
    const vz = right * Z0;
    const out = front * right;
    this.axes[0].at(0, -HALF, zf);
    this.axes[1].at(vx, HALF * 1.06, vz);
    this.axes[2].at(xr, -HALF, 0);
    this.axes[2].align = out > 0 ? 0 : 1;
    this.axes[2].dx = out * 58;
    l.begin();
    // Плоскость нуля: выше заработали, ниже потеряли.
    for (let i = 0; i <= 10; i++) {
      const x = X0 + (W * i) / 10;
      const z = Z0 - (D * i) / 10;
      const a = i % 10 === 0 ? 0.4 : 0.1;
      l.line(x, 0, Z0, x, 0, z1, pal.ink, a);
      l.line(X0, 0, z, x1, 0, z, pal.ink, a);
    }
    for (const [ax, az, bx, bz] of [[X0, Z0, x1, Z0], [x1, Z0, x1, z1], [X0, z1, x1, z1], [X0, Z0, X0, z1]] as const) {
      l.line(ax, -HALF, az, bx, -HALF, bz, pal.ink, 0.22);
    }
    for (const x of [X0, x1]) for (const z of [Z0, z1]) l.line(x, -HALF, z, x, 0, z, pal.ink, 0.15);
    l.line(vx, -HALF, vz, vx, HALF, vz, pal.ink, 0.45);
    const sx = niceStep(this.max.risk, this.c.narrow() ? 3 : 5);
    this.rx.forEach((lab, i) => {
      const v = (i + 1) * sx;
      lab.want = v <= this.max.risk * 1.01;
      if (!lab.want) return;
      lab.set(pct(v, sx < 0.0001 ? 3 : sx < 0.001 ? 2 : sx < 0.01 ? 1 : 0, false)).at(this.x(v), -HALF, zf);
      l.line(this.x(v), -HALF, zf, this.x(v), -HALF, zf + front * 0.25, pal.ink, 0.6);
    });
    const sy = niceStep(this.max.ret, 3);
    const inside = this.c.narrow();
    this.ry.forEach((lab, i) => {
      lab.align = inside ? 0 : 1;
      lab.dx = inside ? 6 : -9;
      const v = (i - 4) * sy;
      lab.want = Math.abs(v) <= this.max.ret * 1.01;
      if (!lab.want) return;
      lab.set(v === 0 ? '0 %' : pct(v, sy < 0.001 ? 2 : sy < 0.01 ? 1 : 0)).at(vx, this.y(v), vz);
      l.line(vx - front * 0.2, this.y(v), vz, vx, this.y(v), vz, pal.ink, 0.6);
      if (v === 0) return;
      l.line(X0, this.y(v), -zf, x1, this.y(v), -zf, pal.ink, 0.08);
      l.line(-xr, this.y(v), Z0, -xr, this.y(v), z1, pal.ink, 0.08);
    });
    this.rz.forEach((lab, i) => {
      const raw = this.max.trades * ((i + 1) / 4) ** 2;
      const p = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
      const v = Math.max(1, Math.round(raw / p) * p);
      lab.want = v <= this.max.trades * 1.01;
      if (!lab.want) return;
      lab.set(num(v)).at(xr, -HALF, this.z(v));
      lab.align = out > 0 ? 0 : 1;
      lab.dx = out * 10;
      l.line(xr, -HALF, this.z(v), xr + right * 0.25, -HALF, this.z(v), pal.ink, 0.6);
    });
    l.end();

    const r = this.ribs;
    const b = this.balls;
    r.begin();
    for (let i = 0; i < this.ids.length; i++) {
      const o = i * 4;
      const c = this.rgb(i);
      const on = this.mark < 0 || this.mark === i;
      const live = this.alive[i] === 1;
      const x = this.x(this.now[o]!);
      const y = this.y(this.now[o + 1]!);
      const z = this.z(this.now[o + 2]!);
      const size = live ? 0.1 + 0.052 * this.now[o + 3]! : 0;
      b.pos[o] = x;
      b.pos[o + 1] = y;
      b.pos[o + 2] = z;
      b.pos[o + 3] = size;
      b.tint[o] = c[0];
      b.tint[o + 1] = c[1];
      b.tint[o + 2] = c[2];
      b.tint[o + 3] = on ? 1 : 0.16;
      b.ring[i] = this.mark === i || this.ids[i] === 'player' ? 1 : 0;
      const lab = this.names[i]!;
      lab.want = live;
      lab.at(x, y, z).tint(cssOf(pal.light ? mixRgb(c, [0, 0, 0], 0.1) : mixRgb(c, [1, 1, 1], on ? 0.3 : 0)));
      lab.el.classList.toggle('lab-label--off', !on);
      if (!live) continue;
      const a = on ? 0.75 : 0.1;
      r.seg(x, 0, z, x, y, z, 1.2, 1.2, c, a * 0.5, c, a);
      // След: откуда стратегия пришла.
      const t = i * TRAIL * 3;
      let px = x;
      let py = y;
      let pz = z;
      for (let k = 0; k < this.trailN[i]!; k++) {
        const qx = this.x(this.trail[t + k * 3]!);
        const qy = this.y(this.trail[t + k * 3 + 1]!);
        const qz = this.z(this.trail[t + k * 3 + 2]!);
        const f = a * (this.mark === i ? 0.9 : 0.4);
        r.seg(px, py, pz, qx, qy, qz, 1.4, 1.4, c, f * (1 - k / TRAIL), c, f * (1 - (k + 1) / TRAIL));
        px = qx;
        py = qy;
        pz = qz;
      }
    }
    r.end();
    b.flush(this.ids.length);
  }

  status(): { text: string; blank: boolean } | null {
    return this.list.length === 0 ? { text: 'Считаем риск и доход стратегий.', blank: true } : null;
  }

  pick(r: Ray): string | null {
    const i = this.balls.hit(r, 16);
    return i >= 0 ? `s:${i}` : null;
  }

  highlight(key: string | null, pinned: string | null): void {
    const k = key ?? pinned;
    const next = k ? Number(k.slice(2)) : -1;
    if (next === this.mark) return;
    this.mark = next;
    this.fresh = true;
  }

  tip(key: string): Info | null {
    const i = Number(key.slice(2));
    const id = this.ids[i];
    const st = this.list.find((s) => s.strategyId === id);
    if (!id || !st) return null;
    return {
      key,
      title: id === 'player' ? 'Ты' : look(id).name,
      color: cssOf(this.rgb(i)),
      rows: [
        ['Доход со старта', pct(st.ret)],
        ['Скачок за 5 секунд', pct(st.risk, 3, false)],
        ['Сделок', num(st.trades)],
        ['Ботов', num(st.count)],
        ['Средний капитал', cash(st.equity)],
      ],
    };
  }

  detail(key: string): Info | null {
    const t = this.tip(key);
    const id = this.ids[Number(key.slice(2))];
    if (!t || !id) return null;
    const st = this.list.find((s) => s.strategyId === id);
    const each = st && st.count > 1 ? Math.round(st.trades / st.count) : 0;
    const more = each > 0 ? [['Сделок на бота', `${num(each)} ${plural(each, 'сделка', 'сделки', 'сделок')}`] as const] : [];
    return { ...t, text: look(id).description, rows: [...t.rows, ...more] };
  }
}
