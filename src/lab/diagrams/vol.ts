import { Vector2, Vector3 } from 'three';
import { mixRgb, type Rgb } from '../../render/colors';
import { clock, num, pct } from '../../ui/format';
import { niceStep, VOL_WINDOWS, volNeeds, volSurface } from '../compute';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { f32, HeightField, Lines, Ribbons } from '../kit';
import type { Label } from '../labels';

const COLS = 120;
const K = VOL_WINDOWS.length;
/** Между таймфреймами поверхность сглажена: по столько строк на промежуток. */
const SUB = 6;
const ROWS = (K - 1) * SUB + 1;
const W = 17;
const D = 11;
const H = 4.4;
const DX = W / (COLS - 1);
const DZ = D / (ROWS - 1);
const X0 = -W / 2;
const Z0 = D / 2;
const KEEP = VOL_WINDOWS[K - 1]! * 3 + COLS * 4 + 8;

/** Поверхность волатильности: время × таймфрейм × размах цены. Всё считается из закрытых баров. */
export class VolSurface implements Diagram {
  readonly view = { azimuth: 0.6, elevation: 0.5, radius: 9.4, half: 2.6, at: [0, 0.7, 0] as const, pad: 118 };
  private readonly field: HeightField;
  private readonly lines: Lines;
  private readonly ribs: Ribbons;
  private readonly closes = new Float64Array(KEEP);
  private readonly scratch = new Float64Array(KEEP);
  private readonly raw = f32(K * COLS);
  /** Значения строк таймфреймов на экране: плавно догоняют raw. */
  private readonly now = f32(K * COLS);
  private max = 0;
  private maxTo = 0.001;
  private seen = -1;
  private bars = 0;
  private stride = 1;
  private active = 0;
  private fresh = true;
  private hover = '';
  private readonly cell = new Vector2();
  private readonly ticks: Label[] = [];
  private readonly names: Label[] = [];
  private readonly times: Label[] = [];
  private readonly axes: readonly [Label, Label, Label];
  private readonly uLow = { value: new Vector3() };
  private readonly uMid = { value: new Vector3() };
  private readonly uHigh = { value: new Vector3() };

  constructor(private readonly c: Context) {
    const { bin, s, labels } = c;
    this.field = new HeightField(
      bin,
      s,
      COLS,
      ROWS,
      /* glsl */ `
      uniform vec3 uLow, uMid, uHigh;
      vec3 paint(float raw, float p, float h, vec3 n, vec2 cell) {
        float t = clamp(h / ${H.toFixed(1)}, 0.0, 1.0);
        vec3 heat = t < 0.45 ? mix(uLow, uMid, t / 0.45) : mix(uMid, uHigh, (t - 0.45) / 0.55);
        vec3 c = mix(shade(heat, n), heat, 0.28);
        c = mix(c, mix(mix(heat, uInk, 0.5), heat * 0.55, uLit), iso(raw / uStep, 1.0) * 0.5);
        return c;
      }`,
      { uLow: this.uLow, uMid: this.uMid, uHigh: this.uHigh },
    );
    this.field.u.uOrigin.value.set(X0, Z0);
    this.field.u.uCell.value.set(DX, -DZ);
    c.add(this.field.mesh);
    this.lines = new Lines(bin, s, 200);
    this.ribs = new Ribbons(bin, s, (K + 1) * COLS + ROWS, 2);
    c.add(this.lines.mesh);
    c.add(this.ribs.mesh);
    const live = !c.market.real;
    VOL_WINDOWS.forEach((w, k) => {
      const name = live ? (w < 60 ? `${w} с` : `${w / 60} мин`) : `${w} св.`;
      this.names.push(labels.add('tick', name, { rank: 30 - k }));
    });
    for (let i = 0; i < 5; i++) this.ticks.push(labels.add('tick', '', { dx: -9, align: 1, rank: 20 }));
    for (let i = 0; i < 4; i++) this.times.push(labels.add('tick', '', { dy: 13, rank: 25 - i }));
    this.axes = [
      labels.add('axis', live ? 'Размах за минуту' : 'Размах за свечу', { dy: -15, rank: 40 }),
      labels.add('axis', 'Время', { dy: 32, rank: 41 }),
      labels.add('axis', 'Шаг измерения', { rank: 42 }),
    ];
    labels.resort();
    this.now.fill(NaN);
    this.themeChanged();
    this.recount();
  }

  private get unit(): number {
    return this.c.market.real ? 1 : 60;
  }

  themeChanged(): void {
    const { pal } = this.c.s;
    const low: Rgb = pal.light ? mixRgb(pal.bg, [0.55, 0.62, 0.62], 0.55) : [0.16, 0.21, 0.24];
    const mid: Rgb = pal.light ? [0.74, 0.55, 0.42] : [0.55, 0.4, 0.33];
    const high: Rgb = pal.light ? [0.45, 0.16, 0.1] : [0.96, 0.82, 0.66];
    this.uLow.value.set(...low);
    this.uMid.value.set(...mid);
    this.uHigh.value.set(...high);
    this.fresh = true;
  }

  turned(): void {
    this.fresh = true;
  }

  data(): void {
    const last = this.c.market.bars.at(-1)?.i ?? -1;
    if (last !== this.seen) this.recount();
  }

  private recount(): void {
    const { bars } = this.c.market;
    this.seen = bars.at(-1)?.i ?? -1;
    this.bars = bars.length;
    const n = Math.min(KEEP, bars.length);
    if (n < 2) return;
    for (let i = 0; i < n; i++) this.closes[i] = bars[bars.length - n + i]!.close;
    // Пока история короткая, столбец — одна секунда; потом три, чтобы было видно последние шесть минут.
    this.stride = bars.length > 460 ? 3 : 1;
    volSurface(this.closes, n, VOL_WINDOWS, COLS, this.stride, this.unit, this.raw, this.scratch);
    let max = 0;
    this.active = 0;
    for (let k = 0; k < K; k++) {
      let any = false;
      for (let i = 0; i < COLS; i++) {
        const v = this.raw[k * COLS + i]!;
        if (Number.isNaN(v)) continue;
        any = true;
        if (v > max) max = v;
      }
      if (any) this.active = k + 1;
    }
    this.maxTo = Math.max(1e-6, max * 1.04);
    if (this.max === 0) this.max = this.maxTo;
    this.fresh = true;
  }

  tick(dt: number): boolean {
    if (!this.fresh) return false;
    const e = this.c.calm ? 1 : 1 - Math.exp(-dt * 5);
    this.max += (this.maxTo - this.max) * e;
    let gap = Math.abs(this.maxTo / this.max - 1);
    for (let i = 0; i < this.now.length; i++) {
      const to = this.raw[i]!;
      const v = this.now[i]!;
      if (Number.isNaN(to) || Number.isNaN(v)) this.now[i] = to;
      else {
        this.now[i] = v + (to - v) * e;
        gap = Math.max(gap, Math.abs(to - v) / this.max);
      }
    }
    this.fresh = gap > 0.003;
    this.weave();
    this.draw();
    return true;
  }

  /** Строки таймфреймов → гладкая сетка. Где данных мало, поверхности просто нет. */
  private weave(): void {
    const g = this.field.data;
    for (let j = 0; j < ROWS; j++) {
      const k = Math.min(K - 2, Math.floor(j / SUB));
      const t = j / SUB - k;
      for (let i = 0; i < COLS; i++) {
        const p1 = this.now[k * COLS + i]!;
        const p2 = this.now[(k + 1) * COLS + i]!;
        const v = t === 0 ? p1 : t === 1 ? p2 : p1 + (p2 - p1) * (t * t * (3 - 2 * t));
        const o = (j * COLS + i) * 4;
        const ok = !Number.isNaN(v);
        g[o] = ok ? v : 0;
        g[o + 2] = ok ? 1 : 0;
      }
    }
    this.field.u.uYScale.value = H / this.max;
    this.field.u.uStep.value = niceStep(this.max, 8);
    this.field.upload();
  }

  private draw(): void {
    const { pal } = this.c.s;
    const l = this.lines;
    const k = H / this.max;
    const back = Z0 - D;
    l.begin();
    l.line(X0, 0, Z0, -X0, 0, Z0, pal.ink, 0.5);
    l.line(X0, 0, Z0, X0, 0, back, pal.ink, 0.3);
    l.line(X0, 0, back, -X0, 0, back, pal.ink, 0.3);
    l.line(-X0, 0, Z0, -X0, 0, back, pal.ink, 0.5);
    const { front, right } = this.c;
    const zf = front * Z0;
    const xr = -right * X0;
    const vx = front * X0;
    const vz = right * Z0;
    const out = front * right;
    this.axes[0].at(vx, H * 1.04, vz);
    this.axes[1].at(0, 0, zf);
    this.axes[2].at(xr, 0, 0);
    this.axes[2].align = out > 0 ? 0 : 1;
    this.axes[2].dx = out * 62;
    this.axes[2].dy = 6;
    l.line(vx, 0, vz, vx, H, vz, pal.ink, 0.4);
    const step = niceStep(this.max, 4);
    const inside = this.c.narrow();
    this.ticks.forEach((lab, i) => {
      lab.align = inside ? 0 : 1;
      lab.dx = inside ? 6 : -9;
      const v = (i + 1) * step;
      lab.want = v * k <= H * 1.02;
      if (!lab.want) return;
      lab.set(pct(v, step < 0.0009 ? 2 : step < 0.009 ? 1 : 0, false)).at(vx, v * k, vz);
      l.line(X0, v * k, -zf, -X0, v * k, -zf, pal.ink, 0.1);
      l.line(-xr, v * k, Z0, -xr, v * k, back, pal.ink, 0.1);
      l.line(vx - front * 0.2, v * k, vz, vx, v * k, vz, pal.ink, 0.6);
    });
    this.times.forEach((lab, i) => {
      const ago = i * 39 * this.stride;
      const x = -X0 - i * 39 * DX;
      lab.set(i === 0 ? 'сейчас' : this.c.market.real ? `${ago} св. назад` : `${clock(ago * 1000)} назад`).at(x, 0, zf);
      l.line(x, 0, zf, x, 0, zf + front * 0.3, pal.ink, 0.6);
    });
    this.names.forEach((lab, i) => {
      const z = Z0 - i * SUB * DZ;
      l.line(xr, 0, z, xr + right * 0.25, 0, z, pal.ink, 0.6);
      lab.at(xr, 0, z);
      lab.align = out > 0 ? 0 : 1;
      lab.dx = out * 12;
      lab.el.classList.toggle('lab-label--off', i >= this.active);
      if (i >= this.active) l.line(X0, 0, z, -X0, 0, z, pal.ink, 0.12);
    });
    l.end();

    // Рёбра настоящих измерений: между ними поверхность только сглажена.
    const [hi, hk] = this.hover ? (this.hover.split(':').map(Number) as [number, number]) : [-1, -1];
    const r = this.ribs;
    r.begin();
    for (let q = 0; q < K; q++) {
      const strong = q === hk;
      const a = strong ? 1 : 0.4;
      const z = Z0 - q * SUB * DZ;
      for (let i = 1; i < COLS; i++) {
        const y0 = this.now[q * COLS + i - 1]!;
        const y1 = this.now[q * COLS + i]!;
        if (Number.isNaN(y0) || Number.isNaN(y1)) continue;
        const w = strong ? 2.4 : 1;
        r.seg(X0 + (i - 1) * DX, y0 * k + 0.02, z, X0 + i * DX, y1 * k + 0.02, z, w, w, pal.ink, a, pal.ink, a);
      }
    }
    if (hi >= 0) {
      const g = this.field.data;
      for (let j = 1; j < ROWS; j++) {
        const a = (j - 1) * COLS + hi;
        const b = j * COLS + hi;
        if (g[a * 4 + 2]! < 1 || g[b * 4 + 2]! < 1) continue;
        r.seg(X0 + hi * DX, g[a * 4]! * k + 0.03, Z0 - (j - 1) * DZ, X0 + hi * DX, g[b * 4]! * k + 0.03, Z0 - j * DZ, 1.6, 1.6, pal.ink, 0.8, pal.ink, 0.8);
      }
    }
    r.end();
  }

  status(): { text: string; blank: boolean } | null {
    const real = this.c.market.real;
    const need = volNeeds(VOL_WINDOWS[this.active] ?? 1) + 1;
    if (this.active === 0) {
      return { text: real ? 'Нужна пара десятков свечей, чтобы измерить размах. Они сейчас откроются.' : 'Нужно около 20 секунд рынка, чтобы измерить размах.', blank: true };
    }
    if (this.active < K) {
      const w = VOL_WINDOWS[this.active]!;
      const left = Math.max(1, need - this.bars);
      const what = real ? `${w} свечей` : w < 60 ? `${w} с` : `${w / 60} мин`;
      return { text: `Шаг ${what} появится через ${real ? `${num(left)} свечей` : `${clock(left * 1000)} рынка`}: истории пока мало.`, blank: false };
    }
    return null;
  }

  pick(r: Ray): string | null {
    if (this.active === 0 || !this.field.hit(r.o, r.d, this.cell)) return null;
    const k = Math.round(this.cell.y / SUB);
    return Number.isNaN(this.now[k * COLS + this.cell.x]!) ? null : `${this.cell.x}:${k}`;
  }

  highlight(key: string | null, pinned: string | null): void {
    const next = key ?? pinned ?? '';
    if (next === this.hover) return;
    this.hover = next;
    this.fresh = true;
  }

  tip(key: string): Info | null {
    const [i, k] = key.split(':').map(Number) as [number, number];
    const v = this.raw[k * COLS + i];
    const w = VOL_WINDOWS[k];
    if (v === undefined || w === undefined || Number.isNaN(v)) return null;
    const { real } = this.c.market;
    const ago = (COLS - 1 - i) * this.stride;
    return {
      key,
      title: real ? `Шаг ${w} св.` : `Шаг ${w < 60 ? `${w} с` : `${w / 60} мин`}`,
      rows: [
        ['Когда', ago === 0 ? 'сейчас' : real ? `${ago} свечей назад` : `${clock(ago * 1000)} назад`],
        [`Обычный ход за ${real ? w === 1 ? 'свечу' : `${w} св.` : w < 60 ? `${w} с` : `${w / 60} мин`}`, pct((v / Math.sqrt(this.unit)) * Math.sqrt(w), 2, false)],
        [real ? 'В пересчёте на свечу' : 'В пересчёте на минуту', pct(v, 2, false)],
      ],
    };
  }

  detail(): Info | null {
    return null;
  }
}
