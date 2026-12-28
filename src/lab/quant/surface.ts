import { Vector2, Vector3 } from 'three';
import type { Rgb } from '../../render/colors';
import { niceStep } from '../compute';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { f32, HeightField, Lines, Ribbons } from '../kit';
import type { Label } from '../labels';
import { logReturns } from './maths';
import type { Input, QuantModel, Ramp, Result } from './models';

const W = 16;
const D = 12;
const H = 5;
const X0 = -W / 2;
const Z0 = D / 2;
/** Чаще пересчитывать незачем: на скорости x20 бары идут двадцать раз в секунду. */
const EVERY_MS = 1200;
const KEEP = 1501;

/** Цвета снизу, посередине и сверху: для тёмных и для светлой темы. */
const RAMPS: Readonly<Record<Ramp, { readonly dark: readonly [Rgb, Rgb, Rgb]; readonly light: readonly [Rgb, Rgb, Rgb] }>> = {
  heat: { dark: [[0.16, 0.21, 0.3], [0.78, 0.36, 0.27], [1, 0.86, 0.5]], light: [[0.72, 0.77, 0.8], [0.82, 0.5, 0.33], [0.5, 0.13, 0.08]] },
  ice: { dark: [[0.1, 0.18, 0.36], [0.16, 0.52, 0.72], [0.82, 0.97, 0.93]], light: [[0.76, 0.82, 0.86], [0.3, 0.56, 0.72], [0.06, 0.22, 0.42]] },
  rose: { dark: [[0.19, 0.16, 0.34], [0.62, 0.25, 0.53], [1, 0.72, 0.55]], light: [[0.8, 0.77, 0.85], [0.66, 0.36, 0.56], [0.36, 0.08, 0.26]] },
  moss: { dark: [[0.1, 0.23, 0.27], [0.2, 0.55, 0.44], [0.9, 0.93, 0.55]], light: [[0.77, 0.83, 0.8], [0.34, 0.6, 0.46], [0.09, 0.3, 0.2]] },
  split: { dark: [[0.93, 0.4, 0.35], [0.2, 0.25, 0.31], [0.24, 0.76, 0.6]], light: [[0.68, 0.22, 0.14], [0.84, 0.84, 0.81], [0.1, 0.45, 0.33]] },
};

/** Одна поверхность на все модели квантов: сетка, оси, подписи и линии. Что считать, знает модель. */
export class FormulaSurface implements Diagram {
  readonly view = { azimuth: 0.62, elevation: 0.5, radius: 9.8, half: 3.5, at: [0, 2.6, 0] as const, pad: 96 };
  private readonly field: HeightField;
  private readonly lines: Lines;
  private readonly ribs: Ribbons;
  private readonly calc: ReturnType<QuantModel['make']>;
  private readonly now: Float32Array;
  private result: Result | null = null;
  private why = 'Считаем поверхность.';
  private lo = 0;
  private hi = 1;
  private loTo = 0;
  private hiTo = 1;
  private seen = -2;
  private packets = -1;
  private countedAt = -Infinity;
  private fresh = true;
  private hover = '';
  private readonly cell = new Vector2();
  private readonly dx: number;
  private readonly dz: number;
  private readonly xt: Label[] = [];
  private readonly yt: Label[] = [];
  private readonly zt: Label[] = [];
  private readonly axes: readonly [Label, Label, Label];
  private readonly c0 = { value: new Vector3() };
  private readonly c1 = { value: new Vector3() };
  private readonly c2 = { value: new Vector3() };
  private readonly uSpan = { value: new Vector2(0, 1) };

  constructor(
    private readonly c: Context,
    private readonly model: QuantModel,
  ) {
    const { bin, s, labels } = c;
    const { cols, rows, names } = model;
    this.calc = model.make();
    this.now = f32(cols * rows).fill(NaN);
    this.dx = W / (cols - 1);
    this.dz = D / (rows - 1);
    const split = model.ramp === 'split';
    const net = (n: number): string => Math.max(1, (n - 1) / 20).toFixed(3);
    this.field = new HeightField(
      bin,
      s,
      cols,
      rows,
      /* glsl */ `
      uniform vec3 c0, c1, c2;
      uniform vec2 uSpan;
      vec3 paint(float raw, float p, float h, vec3 n, vec2 cell) {
        ${split ? 'float m = max(abs(uSpan.x), abs(uSpan.y)); float t = 0.5 + 0.5 * clamp(p / m, -1.0, 1.0); t = 0.5 + sign(t - 0.5) * 0.5 * pow(abs(t - 0.5) * 2.0, 0.75);' : 'float t = clamp((p - uSpan.x) / (uSpan.y - uSpan.x), 0.0, 1.0);'}
        vec3 heat = t < 0.5 ? mix(c0, c1, t * 2.0) : mix(c1, c2, t * 2.0 - 1.0);
        vec3 c = mix(shade(heat, n), heat, 0.34);
        vec3 ink = mix(mix(heat, uInk, 0.6), heat * 0.5, uLit);
        ${model.id === 'corr' ? '' : `c = mix(c, ink, max(iso(cell.x / ${net(cols)}, 0.8), iso(cell.y / ${net(rows)}, 0.8)) * 0.3);`}
        // На ровном месте горизонтали нет: иначе вся плоскость стала бы одной линией.
        c = mix(c, ink, iso(raw / uStep, 1.2) * 0.45 * smoothstep(0.0015, 0.006, fwidth(raw / uStep)));
        return c;
      }`,
      { c0: this.c0, c1: this.c1, c2: this.c2, uSpan: this.uSpan },
    );
    this.field.u.uOrigin.value.set(X0, Z0);
    this.field.u.uCell.value.set(this.dx, -this.dz);
    c.add(this.field.mesh);
    this.lines = new Lines(bin, s, 300);
    this.ribs = new Ribbons(bin, s, 2400, 2);
    c.add(this.lines.mesh);
    c.add(this.ribs.mesh);
    for (let i = 0; i < 16; i++) this.xt.push(labels.add('tick', '', { dy: 13, rank: 30 - i }));
    for (let i = 0; i < 16; i++) this.yt.push(labels.add('tick', '', { rank: 29 - i }));
    for (let i = 0; i < 9; i++) this.zt.push(labels.add('tick', '', { dx: -9, align: 1, rank: 20 }));
    this.axes = [
      labels.add('axis', names[2], { dy: -16, rank: 42 }),
      labels.add('axis', names[0], { dy: 34, rank: 41 }),
      labels.add('axis', names[1], { rank: 40 }),
    ];
    labels.resort();
    this.themeChanged();
    this.count();
  }

  themeChanged(): void {
    const { pal } = this.c.s;
    const [a, b, d] = RAMPS[this.model.ramp][pal.light ? 'light' : 'dark'];
    this.c0.value.set(...a);
    this.c1.value.set(...b);
    this.c2.value.set(...d);
    this.fresh = true;
  }

  turned(): void {
    this.fresh = true;
  }

  data(): void {
    const { market, store } = this.c;
    const bar = market.bars.at(-1)?.i ?? -1;
    if (bar === this.seen && store.packets === this.packets) return;
    if (performance.now() - this.countedAt < EVERY_MS) return;
    this.count();
  }

  private count(): void {
    const { market, store } = this.c;
    this.seen = market.bars.at(-1)?.i ?? -1;
    this.packets = store.packets;
    this.countedAt = performance.now();
    const { real } = market;
    const n = market.bars.length;
    if (n < this.model.bars) {
      this.result = null;
      this.why = `Модели нужна история: ${this.model.bars} ${real ? 'свечей' : 'секунд рынка'}, пока есть ${n}.`;
      return;
    }
    const close = Float64Array.from(market.bars.slice(-KEEP), (b) => b.close / market.fmt.scale.price);
    const q: Input = {
      market,
      store,
      close,
      r: logReturns(close),
      real,
      unit: real ? 1 : 60,
      span: (v) => (real ? `${v} св.` : v < 60 ? `${v} с` : v % 60 === 0 ? `${v / 60} мин` : `${Math.floor(v / 60)} мин ${v % 60} с`),
    };
    const out = this.calc(q);
    if (typeof out === 'string') {
      this.result = null;
      this.why = out;
      return;
    }
    const first = this.result === null;
    this.result = out;
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of out.z) {
      if (Number.isNaN(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (!(hi > lo)) hi = lo + (Math.abs(lo) || 1);
    this.loTo = this.model.fit ? Math.max(0, lo - (hi - lo) * 0.25) : Math.min(0, lo);
    this.hiTo = Math.max(hi + (hi - lo) * 0.04, 1e-12);
    if (first) {
      this.lo = this.loTo;
      this.hi = this.hiTo;
    }
    this.fresh = true;
  }

  params(): readonly (readonly [string, string])[] {
    return this.result?.params ?? [];
  }

  tick(dt: number): boolean {
    if (!this.fresh || !this.result) return false;
    const e = this.c.calm ? 1 : 1 - Math.exp(-dt * 5);
    const size = this.hiTo - this.loTo;
    this.lo += (this.loTo - this.lo) * e;
    this.hi += (this.hiTo - this.hi) * e;
    let gap = (Math.abs(this.loTo - this.lo) + Math.abs(this.hiTo - this.hi)) / size;
    const { z } = this.result;
    const g = this.field.data;
    for (let i = 0; i < z.length; i++) {
      const to = z[i]!;
      const v = this.now[i]!;
      if (Number.isNaN(to) || Number.isNaN(v)) this.now[i] = to;
      else {
        this.now[i] = v + (to - v) * e;
        gap = Math.max(gap, Math.abs(to - v) / size);
      }
      const x = this.now[i]!;
      const ok = !Number.isNaN(x);
      g[i * 4] = ok ? x - this.lo : 0;
      g[i * 4 + 1] = ok ? x : 0;
      g[i * 4 + 2] = ok ? 1 : 0;
    }
    this.fresh = gap > 0.002;
    this.field.u.uYScale.value = H / (this.hi - this.lo);
    this.field.u.uStep.value = niceStep(this.hi - this.lo, 9);
    this.uSpan.value.set(this.lo, this.hi);
    this.field.upload();
    this.draw(this.result);
    return true;
  }

  private draw(res: Result): void {
    const { pal } = this.c.s;
    const { cols, rows } = this.model;
    const l = this.lines;
    const k = H / (this.hi - this.lo);
    const y = (v: number): number => (v - this.lo) * k;
    const x = (i: number): number => X0 + i * this.dx;
    const z = (j: number): number => Z0 - j * this.dz;
    const { front, right } = this.c;
    const zf = front * Z0;
    const xr = -right * X0;
    const vx = front * X0;
    const vz = right * Z0;
    const out = front * right;
    l.begin();
    for (const s of [-1, 1]) {
      l.line(X0, 0, s * Z0, -X0, 0, s * Z0, pal.ink, 0.45);
      l.line(s * X0, 0, Z0, s * X0, 0, -Z0, pal.ink, 0.45);
    }
    l.line(vx, 0, vz, vx, H, vz, pal.ink, 0.4);
    this.axes[0].at(vx, H * 1.04, vz);
    this.axes[1].at(0, 0, zf);
    this.axes[2].at(xr, 0, 0);
    this.axes[2].align = out > 0 ? 0 : 1;
    this.axes[2].dx = out * (this.model.id === 'corr' ? 150 : 64);
    this.axes[2].dy = 6;

    const step = niceStep(this.hi - this.lo, 4);
    const from = Math.ceil(this.lo / step - 1e-6);
    this.zt.forEach((lab, i) => {
      const v = (from + i) * step;
      lab.want = v <= this.hi * (1 + 1e-6);
      if (!lab.want) return;
      const h = y(v);
      lab.set(res.show(Math.abs(v) < step * 1e-6 ? 0 : v)).at(vx, h, vz);
      const zero = Math.abs(v) < step * 1e-6 && this.lo < 0;
      l.line(X0, h, -zf, -X0, h, -zf, pal.ink, zero ? 0.45 : 0.12);
      l.line(-xr, h, Z0, -xr, h, -Z0, pal.ink, zero ? 0.45 : 0.12);
    });
    this.xt.forEach((lab, i) => {
      const t = res.xt[i];
      lab.want = t !== undefined;
      if (!t) return;
      lab.set(t[1]).at(x(t[0]), 0, zf);
      l.line(x(t[0]), 0, zf, x(t[0]), 0, zf + front * 0.25, pal.ink, 0.6);
    });
    this.yt.forEach((lab, i) => {
      const t = res.yt[i];
      lab.want = t !== undefined;
      if (!t) return;
      lab.set(t[1]).at(xr, 0, z(t[0]));
      lab.align = out > 0 ? 0 : 1;
      lab.dx = out * 11;
      l.line(xr, 0, z(t[0]), xr + right * 0.25, 0, z(t[0]), pal.ink, 0.6);
    });
    l.end();

    const r = this.ribs;
    r.begin();
    for (const t of res.tracks ?? []) {
      const col = t.bold ? pal.you : pal.ink;
      const w = t.bold ? 3 : 1.3;
      const a = t.bold ? 1 : 0.55;
      for (let i = 1; i < t.pts.length; i++) {
        const p = t.pts[i - 1]!;
        const q = t.pts[i]!;
        r.seg(x(p[0]), y(p[2]) + 0.05, z(p[1]), x(q[0]), y(q[2]) + 0.05, z(q[1]), w, w, col, a, col, a);
      }
    }
    if (this.hover) {
      const [hi, hj] = this.hover.split(':').map(Number) as [number, number];
      const seg = (a: number, b: number): void => {
        const p = this.now[a]!;
        const q = this.now[b]!;
        if (Number.isNaN(p) || Number.isNaN(q)) return;
        r.seg(x(a % cols), y(p) + 0.04, z(Math.floor(a / cols)), x(b % cols), y(q) + 0.04, z(Math.floor(b / cols)), 1.8, 1.8, pal.ink, 0.9, pal.ink, 0.9);
      };
      for (let i = 1; i < cols; i++) seg(hj * cols + i - 1, hj * cols + i);
      for (let j = 1; j < rows; j++) seg((j - 1) * cols + hi, j * cols + hi);
    }
    r.end();
  }

  status(): { text: string; blank: boolean } | null {
    return this.result ? null : { text: this.why, blank: true };
  }

  pick(r: Ray): string | null {
    if (!this.result || !this.field.hit(r.o, r.d, this.cell)) return null;
    return `${this.cell.x}:${this.cell.y}`;
  }

  highlight(key: string | null, pinned: string | null): void {
    const next = key ?? pinned ?? '';
    if (next === this.hover) return;
    this.hover = next;
    this.fresh = true;
  }

  tip(key: string): Info | null {
    const { result: res, model } = this;
    if (!res) return null;
    const [i, j] = key.split(':').map(Number) as [number, number];
    const v = res.z[j * model.cols + i];
    if (v === undefined || Number.isNaN(v)) return null;
    return {
      key,
      title: `${model.names[2]} ${res.show(v)}`,
      rows: [
        [model.names[0], res.x(i)],
        [model.names[1], res.y(j)],
      ],
    };
  }

  detail(): Info | null {
    return null;
  }
}
