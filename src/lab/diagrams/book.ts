import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, Vector2, Vector3 } from 'three';
import { mixRgb } from '../../render/colors';
import { num, plural } from '../../ui/format';
import type { FrameMsg } from '../../worker/protocol';
import { BOOK_ROWS, niceStep } from '../compute';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { f32, HeightField, Lines, material, Ribbons, still } from '../kit';
import type { Label } from '../labels';

const COLS = 84;
const W = 18;
const D = 13;
const H = 4.6;
const DX = W / (COLS - 1);
const DZ = D / (BOOK_ROWS - 1);
const X0 = -W / 2;
/** Самая новая строка — у зрителя, старые уходят вдаль. */
const FRONT = D / 2;

/** Ландшафт стакана: рельефная карта заявок с разрезом «сейчас» на переднем крае. */
export class BookLandscape implements Diagram {
  readonly view = { azimuth: 0.52, elevation: 0.64, radius: 10.2, half: 2.6, at: [0, 0.7, 0] as const, pad: 118 };
  private readonly field: HeightField;
  private readonly lines: Lines;
  private readonly price: Ribbons;
  /** Тёмная кайма под линией цены: без неё линия терялась бы на светлых склонах. */
  private readonly ghost: Ribbons;
  private readonly cross: Ribbons;
  private readonly cut: Mesh;
  private readonly cutPos: BufferAttribute;
  private readonly cutCol: BufferAttribute;
  private readonly prices: Label[] = [];
  private readonly volumes: Label[] = [];
  private readonly times: Label[] = [];
  private readonly priceAxis: Label;
  private readonly volumeAxis: Label;
  private readonly walls: [Label, Label];
  private start = 0;
  private max = 0;
  private maxTo = 1;
  private hover = -1;
  private readonly road = f32(BOOK_ROWS);
  private fresh = true;
  private readonly cell = new Vector2();
  private readonly uBid = { value: new Vector3() };
  private readonly uAsk = { value: new Vector3() };

  constructor(private readonly c: Context) {
    const { bin, s, labels } = c;
    this.field = new HeightField(
      bin,
      s,
      COLS,
      BOOK_ROWS,
      /* glsl */ `
      uniform vec2 uDim;
      uniform vec3 uBid;
      uniform vec3 uAsk;
      vec3 paint(float raw, float p, float h, vec3 n, vec2 cell) {
        vec3 side = mix(uBid, uAsk, smoothstep(0.35, 0.65, p));
        // Равнина цвета стола, склоны набирают цвет с высотой, как на рельефной карте.
        float up = smoothstep(0.02, 1.5, h);
        vec3 ground = mix(uBg, side, 0.16);
        vec3 c = shade(mix(ground, side, up), n);
        c = mix(c, side * mix(1.25, 0.8, uLit), 0.30 * smoothstep(1.5, 4.5, h));
        vec3 line = mix(mix(side, uInk, 0.5), side * 0.55, uLit);
        c = mix(c, line, iso(raw / uStep, 1.0) * 0.55 * up);
        // Прошлое чуть тускнеет.
        return mix(c, uBg, 0.45 * smoothstep(0.35, 1.0, cell.y / uDim.y));
      }
      `,
      { uBid: this.uBid, uAsk: this.uAsk },
    );
    this.field.u.uOrigin.value.set(X0, FRONT);
    this.field.u.uCell.value.set(DX, -DZ);
    c.add(this.field.mesh);

    const g = bin.add(new BufferGeometry());
    this.cutPos = new BufferAttribute(f32(COLS * 6), 3).setUsage(DynamicDrawUsage);
    this.cutCol = new BufferAttribute(f32(COLS * 8), 4).setUsage(DynamicDrawUsage);
    const idx: number[] = [];
    for (let i = 0; i < COLS - 1; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    g.setAttribute('position', this.cutPos);
    g.setAttribute('aCol', this.cutCol);
    g.setIndex(idx);
    this.cut = new Mesh(
      g,
      material(
        bin,
        s,
        `attribute vec4 aCol; uniform float uGrow; varying vec4 vCol; void main() { vCol = aCol; gl_Position = projectionMatrix * viewMatrix * vec4(position.x, position.y * uGrow, position.z, 1.0); }`,
        `varying vec4 vCol; void main() { gl_FragColor = vec4(vCol.rgb, 1.0); }`,
      ),
    );
    still(this.cut);
    c.add(this.cut);

    this.lines = new Lines(bin, s, 400);
    this.price = new Ribbons(bin, s, BOOK_ROWS + COLS + 8, 3);
    this.ghost = new Ribbons(bin, s, BOOK_ROWS, 2);
    this.cross = new Ribbons(bin, s, COLS + BOOK_ROWS, 4);
    c.add(this.lines.mesh);
    c.add(this.ghost.mesh);
    c.add(this.price.mesh);
    c.add(this.cross.mesh);

    for (let i = 0; i < 9; i++) this.prices.push(labels.add('tick', '', { dy: 13, rank: 20 - i * 0.01 }));
    for (let i = 0; i < 5; i++) this.volumes.push(labels.add('tick', '', { dx: -8, align: 1, rank: 15 }));
    this.walls = [labels.add('mark', '', { dy: -16, rank: 60 }), labels.add('mark', '', { dy: -16, rank: 59 })];
    this.priceAxis = labels.add('axis', 'Цена, $', { dy: 32, rank: 40 });
    this.volumeAxis = labels.add('axis', 'Объём заявок', { dy: -15, rank: 39 });
    for (const t of [0, 30, 60, 90]) this.times.push(labels.add('tick', t === 0 ? 'сейчас' : `${t} с назад`, { rank: 30 - t / 30 }));
    labels.resort();
    this.themeChanged();
    this.rebuild();
  }

  themeChanged(): void {
    const { bid, ask } = this.c.s.pal;
    this.uBid.value.set(...bid);
    this.uAsk.value.set(...ask);
    this.fresh = true;
  }

  turned(): void {
    this.fresh = true;
  }

  data(_: FrameMsg, rich: boolean): void {
    if (rich) this.rebuild();
  }

  private rebuild(): void {
    const { book } = this.c.store;
    if (book.rows.length === 0) return;
    this.start = book.windowStart(COLS);
    this.maxTo = Math.max(1, book.fill(this.field.data, COLS, this.start));
    if (this.max === 0) this.max = this.maxTo;
    this.field.upload();
    this.fresh = true;
  }

  /** Высота рельефа в мире. */
  private top(i: number, j: number): number {
    const a = Math.min(COLS - 1, Math.max(0, i));
    return this.field.data[(j * COLS + a) * 4]! * this.field.u.uYScale.value;
  }

  private smoothTop(x: number, j: number): number {
    const i = Math.floor(x);
    const k = x - i;
    return this.top(i, j) * (1 - k) + this.top(i + 1, j) * k;
  }

  tick(dt: number): boolean {
    const gap = this.maxTo / (this.max || 1);
    const busy = Math.abs(gap - 1) > 0.002;
    if (busy) this.max += (this.maxTo - this.max) * (this.c.calm ? 1 : 1 - Math.exp(-dt * 3));
    if (!busy && !this.fresh) return false;
    this.fresh = false;
    const u = this.field.u;
    u.uYScale.value = H / (this.max || 1);
    const step = niceStep(this.max, 4);
    u.uStep.value = step / 2;
    this.draw(step);
    return true;
  }

  private draw(step: number): void {
    const { store, s, market } = this.c;
    const { book } = store;
    const { pal } = s;
    const n = book.rows.length;
    const newest = book.rows[0];
    if (!newest) return;

    // Разрез: стакан прямо сейчас.
    const p = this.cutPos.array as Float32Array;
    const q = this.cutCol.array as Float32Array;
    const bidLow = mixRgb(pal.bg, pal.bid, pal.light ? 0.5 : 0.3);
    const askLow = mixRgb(pal.bg, pal.ask, pal.light ? 0.5 : 0.3);
    const bidHi = mixRgb(pal.bid, pal.ink, pal.light ? 0.25 : 0.3);
    const askHi = mixRgb(pal.ask, pal.ink, pal.light ? 0.25 : 0.3);
    this.price.begin();
    this.ghost.begin();
    for (let i = 0; i < COLS; i++) {
      const y = this.top(i, 0);
      const side = this.field.data[i * 4 + 1]! > 0.5;
      p.set([X0 + i * DX, 0, FRONT, X0 + i * DX, y, FRONT], i * 6);
      const lo = side ? askLow : bidLow;
      q.set([lo[0], lo[1], lo[2], 1, lo[0], lo[1], lo[2], 1], i * 8);
      if (i > 0) {
        const hi = side ? askHi : bidHi;
        this.price.seg(X0 + (i - 1) * DX, this.top(i - 1, 0), FRONT, X0 + i * DX, y, FRONT, 1.6, 1.6, hi, 1, hi, 1);
      }
    }
    this.cutPos.needsUpdate = this.cutCol.needsUpdate = true;

    // Дорога цены натянута над рельефом ровно, а не прыгает по каждому зубцу.
    for (let j = 0; j < n; j++) {
      let top = 0;
      for (let k = Math.max(0, j - 5); k <= Math.min(n - 1, j + 5); k++) {
        const r = book.rows[k]!;
        top = Math.max(top, this.smoothTop(r.mid / book.step - this.start - 0.5, k));
      }
      this.road[j] = top;
    }
    for (let j = n - 2; j >= 0; j--) this.road[j] = this.road[j + 1]! * 0.75 + this.road[j]! * 0.25;
    for (let j = 1; j < n; j++) {
      const a = book.rows[j - 1]!;
      const b = book.rows[j]!;
      const xa = a.mid / book.step - this.start - 0.5;
      const xb = b.mid / book.step - this.start - 0.5;
      if (xa < 0 || xb < 0 || xa > COLS - 1 || xb > COLS - 1) continue;
      const fa = 1 - 0.55 * (j / BOOK_ROWS);
      this.price.seg(
        X0 + xa * DX, this.road[j - 1]! + 0.1, FRONT - (j - 1) * DZ,
        X0 + xb * DX, this.road[j]! + 0.1, FRONT - j * DZ,
        3, 3, pal.ink, fa, pal.ink, fa,
      );
      this.ghost.seg(
        X0 + xa * DX, this.road[j - 1]! + 0.1, FRONT - (j - 1) * DZ,
        X0 + xb * DX, this.road[j]! + 0.1, FRONT - j * DZ,
        7, 7, pal.bg, fa * 0.55, pal.bg, fa * 0.55,
      );
    }
    this.price.end();
    this.ghost.end();

    // Стол, риски цены и шкала объёма.
    const l = this.lines;
    l.begin();
    const back = FRONT - D;
    const R = W / 2;
    const { front, right } = this.c;
    const zf = front * FRONT;
    const xr = right * R;
    l.line(X0, 0, FRONT, R, 0, FRONT, pal.ink, 0.55);
    l.line(R, 0, FRONT, R, 0, back, pal.ink, 0.3);
    l.line(X0, 0, FRONT, X0, 0, back, pal.ink, 0.3);
    l.line(X0, 0, back, R, 0, back, pal.ink, 0.3);
    for (let t = 0; t < 120; t += 10) l.line(xr, 0, FRONT - t * DZ, xr + right * (t % 30 === 0 ? 0.35 : 0.16), 0, FRONT - t * DZ, pal.ink, 0.5);
    const out = front * right;
    this.times.forEach((lab, i) => {
      lab.align = out > 0 ? 0 : 1;
      lab.dx = out * 10;
      lab.at(xr, 0, FRONT - i * 30 * DZ);
    });
    this.priceAxis.at(0, 0, zf);
    const { price } = market.fmt.scale;
    const perBin = book.step / price;
    const ps = Math.max(perBin, niceStep(COLS * perBin, this.c.narrow() ? 4 : 7));
    const first = Math.ceil((this.start * perBin) / ps);
    this.prices.forEach((lab, k) => {
      const v = (first + k) * ps;
      const x = X0 + (v / perBin - this.start - 0.5) * DX;
      lab.want = x >= X0 && x <= R;
      if (!lab.want) return;
      lab.set(num(v, ps < 0.1 ? 2 : ps < 1 ? 1 : 0)).at(x, 0, zf);
      l.line(x, 0, zf, x, 0, zf + front * 0.3, pal.ink, 0.6);
    });
    const k = this.field.u.uYScale.value;
    // Шкала объёма стоит у самого левого для зрителя угла.
    const vx = -front * R;
    const vz = right * FRONT;
    this.volumeAxis.at(vx, H * 1.04, vz);
    l.line(vx, 0, vz, vx, H, vz, pal.ink, 0.4);
    const inside = this.c.narrow();
    this.volumes.forEach((lab, i) => {
      lab.align = inside ? 0 : 1;
      lab.dx = inside ? 6 : -8;
      const v = (i + 1) * step;
      lab.want = v * k <= H * 1.02;
      if (!lab.want) return;
      lab.set(market.fmt.qty(v)).at(vx, v * k, vz);
      l.line(X0, v * k, -zf, R, v * k, -zf, pal.ink, 0.1);
      l.line(-xr, v * k, FRONT, -xr, v * k, back, pal.ink, 0.1);
      l.line(vx - front * 0.2, v * k, vz, vx, v * k, vz, pal.ink, 0.6);
    });
    l.end();
    this.markWalls(newest.mid);
    this.drawCross();
  }

  /** Подписывает самую большую стену с каждой стороны, если она правда выделяется. */
  private markWalls(mid: number): void {
    const { book } = this.c.store;
    const { market, s } = this.c;
    const split = mid / book.step - this.start;
    for (const side of [0, 1] as const) {
      let best = -1;
      let top = 0;
      let sum = 0;
      let n = 0;
      for (let i = side === 0 ? 0 : Math.ceil(split); i < (side === 0 ? split : COLS); i++) {
        const v = this.field.data[i * 4]!;
        if (v <= 0) continue;
        sum += v;
        n++;
        if (v > top) [top, best] = [v, i];
      }
      const lab = this.walls[side];
      lab.want = best >= 0 && n > 3 && top > (sum / n) * 2.2;
      if (!lab.want) continue;
      const at = ((this.start + best + 0.5) * book.step) / market.fmt.scale.price;
      lab.set(`Стена: ${market.fmt.qty(top)} по ${num(at, 2)} $`);
      lab.tint(`rgb(${(side === 0 ? s.pal.bid : s.pal.ask).map((v) => Math.round((s.pal.light ? v * 0.85 : v * 0.75 + 0.25) * 255)).join(',')})`);
      lab.at(X0 + best * DX, this.top(best, 0), FRONT);
    }
  }

  private drawCross(): void {
    const { pal } = this.c.s;
    this.cross.begin();
    if (this.hover >= 0) {
      const ci = this.hover % COLS;
      const cj = Math.floor(this.hover / COLS);
      const n = this.c.store.book.rows.length;
      for (let i = 1; i < COLS; i++) {
        const z = FRONT - cj * DZ;
        this.cross.seg(X0 + (i - 1) * DX, this.top(i - 1, cj) + 0.04, z, X0 + i * DX, this.top(i, cj) + 0.04, z, 1.4, 1.4, pal.ink, 0.85, pal.ink, 0.85);
      }
      for (let j = 1; j < n; j++) {
        const x = X0 + ci * DX;
        this.cross.seg(x, this.top(ci, j - 1) + 0.04, FRONT - (j - 1) * DZ, x, this.top(ci, j) + 0.04, FRONT - j * DZ, 1.4, 1.4, pal.ink, 0.5, pal.ink, 0.5);
      }
    }
    this.cross.end();
  }

  status(): { text: string; blank: boolean } | null {
    const n = this.c.store.book.rows.length;
    if (n === 0) return { text: 'Собираем первые снимки стакана.', blank: true };
    if (n < 30) return { text: `История стакана копится: ${n} из ${BOOK_ROWS} секунд рынка.`, blank: false };
    return null;
  }

  pick(r: Ray): string | null {
    if (this.c.store.book.rows.length === 0 || !this.field.hit(r.o, r.d, this.cell)) return null;
    return this.cell.y < this.c.store.book.rows.length ? `${this.cell.x}:${this.cell.y}` : null;
  }

  highlight(key: string | null, pinned: string | null): void {
    const k = key ?? pinned;
    const [x, y] = (k ?? '-1:0').split(':').map(Number) as [number, number];
    const next = x < 0 ? -1 : y * COLS + x;
    if (next === this.hover) return;
    this.hover = next;
    this.fresh = true;
  }

  tip(key: string): Info | null {
    const [i, j] = key.split(':').map(Number) as [number, number];
    const { book } = this.c.store;
    const row = book.rows[j];
    const newest = book.rows[0];
    if (!row || !newest) return null;
    const { fmt } = this.c.market;
    const lo = (this.start + i) * book.step;
    const { bid, ask } = book.at(j, this.start + i);
    const ago = Math.round((newest.time - row.time) / 1000);
    const range = book.step > 1 ? `${fmt.price(lo)}\u2013${fmt.price(lo + book.step - 1)} $` : `${fmt.price(lo)} $`;
    const rows: [string, string][] = [['Когда', ago === 0 ? 'сейчас' : `${ago} с назад`]];
    if (bid > 0 || ask === 0) rows.push(['Хотят купить', `${fmt.qty(bid)} ${plural(Math.round(bid / fmt.scale.qty), 'акция', 'акции', 'акций')}`]);
    if (ask > 0 || bid === 0) rows.push(['Хотят продать', `${fmt.qty(ask)} ${plural(Math.round(ask / fmt.scale.qty), 'акция', 'акции', 'акций')}`]);
    rows.push(['Цена рынка тогда', `${fmt.price(row.mid)} $`]);
    return { key, title: range, rows };
  }

  detail(): Info | null {
    return null;
  }
}
