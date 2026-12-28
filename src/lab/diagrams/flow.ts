import { cssOf, mixRgb, rgbOf, tone, type Rgb } from '../../render/colors';
import { hueKey } from '../../render/layout';
import { cash } from '../../ui/format';
import { look } from '../../ui/theme';
import type { FrameMsg } from '../../worker/protocol';
import { flowOf } from '../compute';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { Boxes, f32, hitBoxes, Lines } from '../kit';
import type { Label } from '../labels';
import { paidSentence } from '../names';

const MAX = 24;
const SIZE = 15;
const H = 4.2;

/** Поток денег: строка платит, столбец получает. Высота и цвет столбика — сумма за минуту. */
export class MoneyFlow implements Diagram {
  readonly view = { azimuth: 0.72, elevation: 0.68, radius: 10.4, half: 1.8, at: [0, 0.4, 0] as const, pad: 150 };
  private readonly boxes: Boxes;
  private readonly lines: Lines;
  private n = 0;
  private sig = '';
  /** Порядок показа: место → номер стратегии в данных. */
  private order: number[] = [];
  private ids: string[] = [];
  private readonly now = f32(MAX * MAX);
  private readonly to = f32(MAX * MAX);
  private max = 0;
  private maxTo = 1;
  private fresh = true;
  private mark = '';
  private readonly rows: Label[] = [];
  private readonly cols: Label[] = [];
  private axes: readonly Label[] = [];

  constructor(private readonly c: Context) {
    this.boxes = new Boxes(c.bin, c.s, MAX * MAX);
    this.lines = new Lines(c.bin, c.s, 160, 0);
    c.add(this.boxes.mesh);
    c.add(this.lines.mesh);
    this.read();
  }

  private get cell(): number {
    return SIZE / Math.max(1, this.n);
  }
  private at(k: number): number {
    return -SIZE / 2 + (k + 0.5) * this.cell;
  }

  private plan(): void {
    const { ids } = this.c.store;
    const { labels } = this.c;
    const hue = ids.map((id) => (id === 'player' ? -1 : hueKey(rgbOf(look(id).color))));
    this.order = ids
      .map((_, i) => i)
      .sort((a, b) => hue[a]! - hue[b]! || (ids[a]! < ids[b]! ? -1 : 1))
      .slice(0, MAX);
    this.ids = this.order.map((i) => ids[i]!);
    this.n = this.ids.length;
    this.now.fill(0);
    labels.clear();
    this.rows.length = this.cols.length = 0;
    this.ids.forEach((id, k) => {
      const name = id === 'player' ? 'Ты' : look(id).name;
      const rank = id === 'player' ? 90 : 30 - (k % 2) * 10;
      this.rows.push(labels.add('name', name, { dy: 5, rank }));
      this.cols.push(labels.add('name', name, { dy: 5, rank }));
    });
    this.axes = [labels.add('axis', 'Платят', { rank: 100, dy: -20 }), labels.add('axis', 'Получают', { rank: 101, dy: -20 })];
    labels.resort();
    for (let i = 0; i < this.n; i++) for (let j = 0; j < this.n; j++) this.boxes.set(i * this.n + j, this.at(j), this.at(i), this.cell * 0.8, this.cell * 0.8);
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
    const { ids, flow } = this.c.store;
    const sig = ids.join();
    if (sig !== this.sig) {
      this.sig = sig;
      this.plan();
    }
    let max = 0;
    for (let i = 0; i < this.n; i++) {
      for (let j = 0; j < this.n; j++) {
        const v = flow[this.order[i]! * ids.length + this.order[j]!] ?? 0;
        this.to[i * this.n + j] = v;
        if (v > max) max = v;
      }
    }
    this.maxTo = Math.max(1, max);
    if (this.max === 0) this.max = this.maxTo;
    this.fresh = true;
  }

  tick(dt: number): boolean {
    if (!this.fresh) return false;
    const e = this.c.calm ? 1 : 1 - Math.exp(-dt * 4);
    this.max += (this.maxTo - this.max) * e;
    let gap = Math.abs(this.maxTo / this.max - 1);
    const total = this.n * this.n;
    for (let i = 0; i < total; i++) {
      const d = this.to[i]! - this.now[i]!;
      this.now[i] = this.now[i]! + d * e;
      gap = Math.max(gap, Math.abs(d) / this.max);
    }
    this.fresh = gap > 0.002;
    this.draw();
    return true;
  }

  private draw(): void {
    const { pal } = this.c.s;
    const { n, boxes } = this;
    const low: Rgb = pal.light ? mixRgb(pal.bg, [0.55, 0.62, 0.62], 0.35) : mixRgb(pal.bg, [0.3, 0.36, 0.38], 0.4);
    const mid: Rgb = pal.light ? [0.74, 0.55, 0.42] : [0.58, 0.42, 0.34];
    const high: Rgb = pal.light ? [0.45, 0.16, 0.1] : [0.96, 0.82, 0.66];
    const [hi, hj] = this.mark ? (this.mark.split(':').map(Number) as [number, number]) : [-1, -1];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const k = i * n + j;
        const t = Math.sqrt(Math.max(0, this.now[k]!) / this.max);
        const o = k * 4;
        boxes.form[o] = 0.05 + t * H;
        boxes.form[o + 1] = 0;
        boxes.form[o + 2] = 0;
        boxes.form[o + 3] = -1;
        const a = t < 0.45 ? low : mid;
        const b = t < 0.45 ? mid : high;
        const q = t < 0.45 ? t / 0.45 : (t - 0.45) / 0.55;
        boxes.tint[o] = a[0] + (b[0] - a[0]) * q;
        boxes.tint[o + 1] = a[1] + (b[1] - a[1]) * q;
        boxes.tint[o + 2] = a[2] + (b[2] - a[2]) * q;
        const on = hi < 0 && hj < 0 ? 0 : i === hi && j === hj ? 1 : (i === hi && hj < 0) || (hi >= 0 && hj >= 0 && (i === hi || j === hj)) ? 0 : -0.7;
        boxes.tint[o + 3] = on;
      }
    }
    boxes.flush(n * n);
    const e = SIZE / 2;
    const l = this.lines;
    l.begin();
    for (const s of [-1, 1]) {
      l.line(-e, 0, s * e, e, 0, s * e, pal.ink, 0.3);
      l.line(s * e, 0, -e, s * e, 0, e, pal.ink, 0.3);
    }
    // Имена стоят на двух ближних к зрителю гранях и расходятся от ближнего угла в стороны.
    const { front, right } = this.c;
    const out = front * right;
    const xr = right * e;
    const zf = front * e;
    const put = (lab: Label, side: number, x: number, z: number): void => {
      lab.align = side > 0 ? 0 : 1;
      lab.dx = side * 6;
      lab.at(x, 0, z);
    };
    this.axes.forEach((lab, i) => (i === 0 ? put(lab, out, xr + right * 0.5, -zf) : put(lab, -out, -xr, zf + front * 0.5)));
    this.ids.forEach((id, k) => {
      put(this.rows[k]!, out, xr + right * 0.4, this.at(k));
      put(this.cols[k]!, -out, this.at(k), zf + front * 0.4);
      const c = id === 'player' ? pal.you : tone(rgbOf(look(id).color));
      l.line(xr, 0, this.at(k), xr + right * 0.35, 0, this.at(k), c, 0.9);
      l.line(this.at(k), 0, zf, this.at(k), 0, zf + front * 0.35, c, 0.9);
      const css = cssOf(pal.light ? mixRgb(c, [0, 0, 0], 0.1) : mixRgb(c, [1, 1, 1], 0.3));
      this.rows[k]!.tint(css).el.classList.toggle('lab-label--off', hi >= 0 && hi !== k);
      this.cols[k]!.tint(css).el.classList.toggle('lab-label--off', hj >= 0 && hj !== k);
    });
    l.end();
  }

  status(): { text: string; blank: boolean } | null {
    if (this.n === 0) return { text: 'Собираем сделки за последнюю минуту.', blank: true };
    if (this.maxTo <= 1) return { text: 'За последнюю минуту рынка деньги между стратегиями не ходили.', blank: false };
    return null;
  }

  pick(r: Ray): string | null {
    const k = hitBoxes(this.boxes, this.n * this.n, r.o, r.d, 0.05, this.cell * 0.1);
    return k < 0 ? null : `${Math.floor(k / this.n)}:${k % this.n}`;
  }

  highlight(key: string | null, pinned: string | null): void {
    const next = key ?? pinned ?? '';
    if (next === this.mark) return;
    this.mark = next;
    this.lift();
    this.fresh = true;
  }

  /** Подписи выбранной строки и столбца не прячутся за соседями. */
  private lift(): void {
    const [hi, hj] = this.mark ? (this.mark.split(':').map(Number) as [number, number]) : [-1, -1];
    this.ids.forEach((id, k) => {
      const rank = id === 'player' ? 90 : 30 - (k % 2) * 10;
      this.rows[k]!.rank = k === hi ? 500 : rank;
      this.cols[k]!.rank = k === hj ? 501 : rank;
    });
    this.c.labels.resort();
  }

  tip(key: string): Info | null {
    const [i, j] = key.split(':').map(Number) as [number, number];
    const a = this.ids[i];
    const b = this.ids[j];
    if (!a || !b) return null;
    const n = this.n;
    const there = this.to[i * n + j]!;
    const back = this.to[j * n + i]!;
    const rows: [string, string][] = i === j ? [] : [['Обратно вернулось', cash(back)], ['Разница', cash(there - back, true)]];
    return { key, title: paidSentence(a, b, cash(there)), rows };
  }

  detail(key: string): Info | null {
    const i = Number(key.split(':')[0]);
    const id = this.ids[i];
    const { flow, ids } = this.c.store;
    if (!id) return null;
    const f = flowOf(flow, ids.length, this.order[i]!);
    const best = f.best >= 0 ? ids[f.best] : undefined;
    return {
      key,
      title: id === 'player' ? 'Ты' : look(id).name,
      color: cssOf(id === 'player' ? this.c.s.pal.you : tone(rgbOf(look(id).color))),
      text: 'Деньги за последнюю минуту рынка. Заплатить значит купить акции, получить значит продать.',
      rows: [
        ['Заплатили за акции', cash(f.paid)],
        ['Получили за акции', cash(f.got)],
        ['Денег стало', cash(f.got - f.paid, true)],
        ...(best ? [['Больше всего заплатили', best === 'player' ? 'тебе' : look(best).name] as const] : []),
      ],
    };
  }
}
