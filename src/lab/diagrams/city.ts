import { cssOf, mixRgb, type Rgb } from '../../render/colors';
import { cash, num, pct, plural } from '../../ui/format';
import { look } from '../../ui/theme';
import type { FrameMsg } from '../../worker/protocol';
import { lots, squarify, squash, squashTicks } from '../compute';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { Boxes, clamp, f32, hitBoxes, Lines } from '../kit';
import type { Label } from '../labels';
import { People } from '../people';

const CAP = 640;
const W = 20;
const D = 15;
const H = 6;
const STREET = 0.34;
const PIECES = 260;
const PER_FALL = 22;
const BASE = 0.05;

/** Город капиталов: здание — бот, высота — капитал, район — стратегия, окна — доля акций. */
export class CapitalCity implements Diagram {
  readonly view = { azimuth: 0.62, elevation: 0.5, radius: 12.4, half: 2.6, at: [0, 1.1, 0] as const, pad: 96 };
  private readonly people: People;
  private readonly homes: Boxes;
  private readonly plates: Boxes;
  private readonly rubble: Boxes;
  private readonly lines: Lines;
  /** Здание → номер бота (−1 — игрок). */
  private readonly owner = new Int16Array(CAP);
  private readonly slot = new Int16Array(CAP).fill(-1);
  private readonly now = f32(CAP);
  private readonly cap = f32(CAP);
  private readonly ret = f32(CAP);
  private readonly share = f32(CAP);
  /** Падение: −1 — стоит, 0…1 — рушится, 2 — руины. */
  private readonly fall = f32(CAP).fill(-1);
  /** Бит 1 — спит сейчас, бит 2 — спал в прошлом кадре. */
  private readonly asleep = new Uint8Array(CAP);
  private readonly v = f32(PIECES * 3);
  private readonly life = f32(PIECES);
  private piece = 0;
  private pieces = 0;
  private count = 0;
  private plateGroup: number[] = [];
  private max = 0;
  private maxTo = 1;
  private fresh = true;
  private first = true;
  private mark = '';
  private hasPlayer = false;
  private readonly names: Label[] = [];
  private readonly ticks: Label[] = [];
  private you: Label | null = null;
  private axis: Label | null = null;

  constructor(private readonly c: Context) {
    this.people = new People(c.market);
    this.plates = new Boxes(c.bin, c.s, 48);
    this.homes = new Boxes(c.bin, c.s, CAP);
    this.rubble = new Boxes(c.bin, c.s, PIECES);
    this.lines = new Lines(c.bin, c.s, 60);
    for (const o of [this.plates.mesh, this.homes.mesh, this.rubble.mesh, this.lines.mesh]) c.add(o);
    this.plan();
    if (c.market.frame) this.data(c.market.frame);
  }

  /** Раскладка районов и участков. */
  private plan(): void {
    const { groups } = this.people;
    const { labels, market } = this.c;
    labels.clear();
    this.names.length = this.ticks.length = 0;
    this.you = null;
    this.hasPlayer = market.frame?.player !== undefined;
    const weights = groups.map((g) => g.bots.length + 2);
    if (this.hasPlayer) weights.push(Math.max(8, weights.reduce((a, b) => a + b, 0) * 0.035));
    // Крупные районы у зрителя, маленькие (там живут киты) встают небоскрёбами на горизонте.
    const rects = squarify(weights, -W / 2, -D / 2, W, D).map((r) => ({ ...r, z: -r.z - r.d }));
    const bots = market.frame?.bots;
    const money = (i: number): number => bots?.[i * 3] ?? 0;
    this.slot.fill(-1);
    this.fall.fill(-1);
    this.now.fill(0);
    this.life.fill(0);
    this.pieces = 0;
    this.rubble.flush(0);
    this.first = true;
    let n = 0;
    this.plateGroup = [];
    rects.forEach((r, k) => {
      const g = groups[k];
      const inner = { x: r.x + STREET / 2, z: r.z + STREET / 2, w: r.w - STREET, d: r.d - STREET };
      this.plates.set(k, r.x + r.w / 2, r.z + r.d / 2, inner.w, inner.d);
      this.plateGroup.push(g ? k : -1);
      // Богатые дальше от зрителя: небоскрёбы не закрывают соседей.
      const members = g ? [...g.bots].sort((a, b) => money(b) - money(a)) : [-1];
      const yard = { x: inner.x + 0.1, z: inner.z + 0.1, w: inner.w - 0.2, d: inner.d - 0.2 };
      const places = lots(yard, members.length);
      members.forEach((bot, i) => {
        if (n >= CAP) return;
        const p = places[i]!;
        const size = Math.min(0.92, Math.min(p.w, p.d) * 0.74);
        this.homes.set(n, p.x + p.w / 2, p.z + p.d / 2, size, size);
        this.owner[n] = bot;
        if (bot >= 0) this.slot[bot] = n;
        n++;
      });
      if (g) {
        this.names.push(labels.add('name', g.name, { rank: 10 + g.bots.length, dy: -10 }).at(r.x + r.w / 2, 0, r.z + r.d / 2));
      } else this.you = labels.add('mark', 'Ты', { rank: 900, dy: -15 });
    });
    this.count = n;
    for (let i = 0; i < 5; i++) this.ticks.push(labels.add('tick', '', { dx: -9, align: 1, rank: 300 }));
    this.axis = labels.add('axis', 'Капитал, шкала сжата', { dy: -15, rank: 400 });
    labels.resort();
    this.paint();
  }

  themeChanged(): void {
    this.paint();
  }

  turned(): void {
    this.fresh = true;
  }

  private paint(): void {
    const { pal } = this.c.s;
    const [kind, id] = this.mark.split(':') as [string, string | undefined];
    const focus = kind === 's' ? Number(id) : -1;
    const bot = kind === 'b' ? Number(id) : -2;
    const set = (a: Float32Array, i: number, c: Rgb, k: number): void => {
      a[i * 4] = c[0];
      a[i * 4 + 1] = c[1];
      a[i * 4 + 2] = c[2];
      a[i * 4 + 3] = k;
    };
    this.plateGroup.forEach((g, k) => {
      const c = g < 0 ? pal.you : this.people.color(g);
      set(this.plates.tint, k, mixRgb(pal.bg, c, pal.light ? 0.2 : 0.12), focus === g && g >= 0 ? 0.5 : 0);
      this.plates.form.set([BASE, 0, 0, -1], k * 4);
      const l = g >= 0 ? this.names[g] : undefined;
      l?.tint(cssOf(pal.light ? mixRgb(c, [0, 0, 0], 0.12) : mixRgb(c, [1, 1, 1], 0.28)));
    });
    for (let i = 0; i < this.count; i++) {
      const o = this.owner[i]!;
      const g = o < 0 ? -1 : this.people.groupOf[o]!;
      const base = o < 0 ? pal.you : this.people.color(g);
      const gone = this.fall[i]! >= 0;
      const c = gone ? mixRgb(base, [0.4, 0.38, 0.36], 0.7) : base;
      const k = o === bot ? 1 : focus >= 0 ? (g === focus ? 0.12 : -0.75) : this.asleep[i]! & 1 ? -0.85 : gone ? -0.4 : 0;
      set(this.homes.tint, i, c, k);
    }
    this.plates.flush(this.plateGroup.length);
    this.you?.tint(cssOf(pal.light ? mixRgb(pal.you, [0, 0, 0], 0.4) : pal.you));
    this.fresh = true;
  }

  data(f: FrameMsg): void {
    if (this.people.refresh() || (f.player !== undefined) !== this.hasPlayer) this.plan();
    let max = 0;
    for (let i = 0; i < this.count; i++) {
      const o = this.owner[i]!;
      if (o < 0) {
        const p = f.player;
        if (!p) continue;
        this.cap[i] = this.c.market.fmt.dollars(p.equity);
        this.ret[i] = p.startEquity > 0 ? p.equity / p.startEquity - 1 : 0;
        this.share[i] = p.equity > 0 ? (p.shares * f.last) / p.equity : 0;
      } else {
        this.cap[i] = f.bots[o * 3] ?? 0;
        this.ret[i] = f.bots[o * 3 + 1] ?? 0;
        this.share[i] = f.bots[o * 3 + 2] ?? 0;
      }
      if (this.cap[i]! > max) max = this.cap[i]!;
    }
    this.maxTo = Math.max(1, max);
    if (this.max === 0) this.max = this.maxTo;
    let repaint = false;
    for (let i = 0; i < this.count; i++) this.asleep[i] = this.asleep[i]! & 1 ? 2 : 0;
    for (const id of f.dormant) {
      const s = this.slot[this.people.index.get(id) ?? -1] ?? -1;
      if (s >= 0) this.asleep[s] = this.asleep[s]! | 1;
    }
    for (let i = 0; i < this.count; i++) if (this.asleep[i] === 1 || this.asleep[i] === 2) repaint = true;
    for (const id of f.bankrupt) {
      const s = this.slot[this.people.index.get(id) ?? -1] ?? -1;
      if (s < 0 || this.fall[s]! >= 0) continue;
      repaint = true;
      if (this.first || this.c.calm) this.fall[s] = 2;
      else this.collapse(s);
    }
    this.first = false;
    if (repaint) this.paint();
    this.fresh = true;
  }

  private collapse(i: number): void {
    this.fall[i] = 0;
    const x = this.homes.at[i * 4]!;
    const z = this.homes.at[i * 4 + 1]!;
    const size = this.homes.at[i * 4 + 2]!;
    const h = this.now[i]!;
    const g = this.owner[i]!;
    const c = g < 0 ? this.c.s.pal.you : this.people.color(this.people.groupOf[g]!);
    for (let k = 0; k < PER_FALL; k++) {
      const p = this.piece;
      this.piece = (this.piece + 1) % PIECES;
      this.pieces = Math.max(this.pieces, p + 1);
      const s = size * (0.1 + Math.random() * 0.2);
      this.rubble.set(p, x + (Math.random() - 0.5) * size, z + (Math.random() - 0.5) * size, s, s);
      this.rubble.form.set([s * (0.6 + Math.random()), BASE + Math.random() * h, 0, -1], p * 4);
      this.rubble.tint.set([c[0] * 0.8, c[1] * 0.8, c[2] * 0.8, 0], p * 4);
      this.v[p * 3] = (Math.random() - 0.5) * 2.6;
      this.v[p * 3 + 1] = Math.random() * 1.6;
      this.v[p * 3 + 2] = (Math.random() - 0.5) * 2.6;
      this.life[p] = 1;
    }
  }

  tick(dt: number): boolean {
    let busy = false;
    const e = this.c.calm ? 1 : 1 - Math.exp(-dt * 4);
    if (Math.abs(this.maxTo / this.max - 1) > 0.002) {
      this.max += (this.maxTo - this.max) * e * 0.5;
      busy = true;
    }
    for (let i = 0; i < this.count; i++) {
      const f = this.fall[i]!;
      if (f >= 0 && f < 1) {
        this.fall[i] = f + dt / 1.7;
        if (this.fall[i]! >= 1) this.fall[i] = 2;
        busy = true;
      }
      const goal = Math.max(0.05, squash(this.cap[i]!, this.max) * H);
      const d = goal - this.now[i]!;
      // Падающее здание уже не растёт и не сжимается вместе со счётом.
      if (Math.abs(d) > 0.002 && this.fall[i]! < 0) {
        this.now[i] = this.now[i]! + d * e;
        busy = true;
      }
    }
    for (let p = 0; p < this.pieces; p++) {
      if (this.life[p]! <= 0) continue;
      busy = true;
      const k = p * 4;
      this.v[p * 3 + 1] = this.v[p * 3 + 1]! - 9 * dt;
      this.rubble.at[k] = this.rubble.at[k]! + this.v[p * 3]! * dt;
      this.rubble.at[k + 1] = this.rubble.at[k + 1]! + this.v[p * 3 + 2]! * dt;
      this.rubble.form[k + 1] = this.rubble.form[k + 1]! + this.v[p * 3 + 1]! * dt;
      if (this.rubble.form[k + 1]! <= BASE) {
        this.rubble.form[k + 1] = BASE;
        this.life[p] = 0;
      }
    }
    if (!busy && !this.fresh) return false;
    this.fresh = false;
    for (let i = 0; i < this.count; i++) {
      const k = i * 4;
      const f = this.fall[i]!;
      const t = f < 0 ? 0 : Math.min(1, f);
      // Сначала кренится, потом проваливается сам в себя.
      const sink = t < 0.25 ? 1 : 1 - (t - 0.25) / 0.75;
      this.homes.form[k] = f >= 1 ? 0.07 : Math.max(0.07, this.now[i]! * sink);
      this.homes.form[k + 1] = BASE;
      this.homes.form[k + 2] = f >= 1 ? 0 : 0.5 * t * t;
      this.homes.form[k + 3] = f >= 0 || this.asleep[i]! & 1 ? -1 : clamp(this.share[i]!, 0, 1);
      if (this.owner[i]! < 0) this.you?.at(this.homes.at[k]!, BASE + this.now[i]!, this.homes.at[k + 1]!);
    }
    // Имя района держится над самой высокой крышей.
    this.people.groups.forEach((g, k) => {
      let top = 0;
      for (const b of g.bots) top = Math.max(top, this.homes.form[this.slot[b]! * 4]!);
      const lab = this.names[k];
      if (lab) lab.pos[1] = BASE + top + 0.12;
    });
    this.homes.flush(this.count);
    this.rubble.flush(this.pieces);
    this.scale();
    return true;
  }

  private scale(): void {
    const { ink } = this.c.s.pal;
    const { front, right } = this.c;
    const x = -front * (W / 2 + 0.4);
    const z = right * (D / 2 + 0.4);
    this.axis?.at(x, H * 1.06, z);
    const l = this.lines;
    l.begin();
    l.line(x, 0, z, x, H, z, ink, 0.5);
    const ts = squashTicks(this.max);
    const inside = this.c.narrow();
    this.ticks.forEach((lab, i) => {
      lab.align = inside ? 0 : 1;
      lab.dx = inside ? 6 : -9;
      const v = ts[i];
      lab.want = v !== undefined;
      if (v === undefined) return;
      const y = BASE + squash(v, this.max) * H;
      lab.set(cash(v)).at(x, y, z);
      l.line(x - front * 0.22, y, z, x, y, z, ink, 0.7);
      const bx = -right * (W / 2 + 0.4);
      const bz = -front * (D / 2 + 0.4);
      l.line(-W / 2 - 0.4, y, bz, W / 2 + 0.4, y, bz, ink, 0.09);
      l.line(bx, y, -D / 2 - 0.4, bx, y, D / 2 + 0.4, ink, 0.09);
    });
    l.end();
  }

  status(): { text: string; blank: boolean } | null {
    if (this.people.ids.length > 0 && this.c.market.frame) return null;
    return { text: 'Ждём первый кадр рынка.', blank: true };
  }

  pick(r: Ray): string | null {
    const i = hitBoxes(this.homes, this.count, r.o, r.d, 0.25, 0.04);
    if (i >= 0) return `b:${this.owner[i]}`;
    const k = hitBoxes(this.plates, this.plateGroup.length, r.o, r.d);
    return k >= 0 && this.plateGroup[k]! >= 0 ? `s:${this.plateGroup[k]}` : null;
  }

  highlight(key: string | null, pinned: string | null): void {
    // Район под курсором не гасит соседей: только закреплённый кликом.
    const next = key?.startsWith('b') ? key : (pinned ?? '');
    if (next === this.mark) return;
    this.mark = next;
    this.paint();
  }

  tip(key: string): Info | null {
    const [kind, raw] = key.split(':') as [string, string];
    return kind === 'b' ? this.botInfo(key, Number(raw)) : this.areaInfo(key, Number(raw));
  }

  detail(key: string): Info | null {
    const t = this.tip(key);
    if (!t) return null;
    const n = Number(key.slice(2));
    const id = key.startsWith('s') ? this.people.groups[n]?.id : n < 0 ? 'player' : this.people.groups[this.people.groupOf[n]!]?.id;
    return { ...t, ...(id ? { text: look(id).description } : {}) };
  }

  private botInfo(key: string, o: number): Info | null {
    const i = o < 0 ? this.owner.indexOf(-1) : (this.slot[o] ?? -1);
    if (i < 0) return null;
    const g = o < 0 ? null : this.people.groups[this.people.groupOf[o]!];
    const rows: [string, string][] = [];
    if (g) rows.push(['Стратегия', g.name]);
    rows.push(['Капитал', cash(this.cap[i]!)], ['Доход со старта', pct(this.ret[i]!)], ['В акциях', pct(clamp(this.share[i]!, 0, 1), 0, false)]);
    if (this.fall[i]! >= 0) rows.push(['Состояние', 'банкрот']);
    else if (this.asleep[i]! & 1) rows.push(['Состояние', 'ещё не торгует']);
    return {
      key,
      title: o < 0 ? 'Ты' : this.c.market.nameOf(this.people.ids[o]!),
      color: cssOf(o < 0 ? this.c.s.pal.you : this.people.color(this.people.groupOf[o]!)),
      rows,
    };
  }

  private areaInfo(key: string, k: number): Info | null {
    const g = this.people.groups[k];
    if (!g) return null;
    let sum = 0;
    let ret = 0;
    let dead = 0;
    for (const b of g.bots) {
      const i = this.slot[b]!;
      if (i < 0) continue;
      sum += this.cap[i]!;
      ret += this.ret[i]!;
      if (this.fall[i]! >= 0) dead++;
    }
    const n = g.bots.length;
    const rows: [string, string][] = [
      ['Здания', `${n} ${plural(n, 'бот', 'бота', 'ботов')}`],
      ['Весь капитал', cash(sum)],
      ['Средний доход', pct(ret / n)],
    ];
    if (dead > 0) rows.push(['Банкротов', num(dead)]);
    return { key, title: g.name, color: cssOf(this.people.color(k)), rows };
  }
}
