import { cssOf, mixRgb, type Rgb } from '../../render/colors';
import { cash, num, pct, plural } from '../../ui/format';
import { look } from '../../ui/theme';
import { PLAYER_ID, type FrameMsg } from '../../worker/protocol';
import { Balls } from '../balls';
import type { Context, Diagram, Info, Ray } from '../diagram';
import { Curves, f32, Lines } from '../kit';
import type { Label } from '../labels';
import { People } from '../people';

const CAP = 640;
const LINKS = 220;
const R = 8.2;
const FLAT = 0.52;

/** Галактика сделок: созвездие — стратегия, звезда — бот, нить — деньги, прошедшие между двумя ботами. */
export class TradeGalaxy implements Diagram {
  readonly view = { azimuth: 0.5, elevation: 0.36, radius: 8.9, half: 4.4, at: [0, 0, 0] as const };
  private readonly people: People;
  private readonly balls: Balls;
  private readonly links: Curves;
  private readonly orbits: Lines;
  private readonly home = f32(CAP * 3);
  private readonly size = f32(CAP);
  private readonly sizeTo = f32(CAP);
  private readonly money = f32(CAP);
  /** Связи: пара номеров, толщина сейчас и цель, доллары. */
  private readonly from = new Int16Array(LINKS).fill(-1);
  private readonly to = new Int16Array(LINKS);
  private readonly width = f32(LINKS);
  private readonly widthTo = f32(LINKS);
  private readonly sum = f32(LINKS);
  private readonly slotOf = new Map<number, number>();
  private player = -1;
  private count = 0;
  private fresh = true;
  private mark = '';
  private readonly near = new Uint8Array(CAP);
  private names: Label[] = [];
  private readonly centers: (readonly [number, number, number])[] = [];

  constructor(private readonly c: Context) {
    this.people = new People(c.market);
    this.orbits = new Lines(c.bin, c.s, 300, 0);
    this.links = new Curves(c.bin, c.s, LINKS, 1);
    this.balls = new Balls(c.bin, c.s, CAP);
    for (const o of [this.orbits.mesh, this.links.mesh, this.balls.mesh]) c.add(o);
    this.plan();
    if (c.market.frame) this.data(c.market.frame, true);
  }

  private plan(): void {
    const { groups, ids } = this.people;
    const { labels, market } = this.c;
    labels.clear();
    this.names = [];
    this.centers.length = 0;
    this.slotOf.clear();
    this.from.fill(-1);
    this.width.fill(0);
    this.widthTo.fill(0);
    this.size.fill(0);
    const n = groups.length;
    // Созвездия на сплюснутой сфере: внутри остаётся место для связей. Крупные группы — у экватора.
    const spots = Array.from({ length: n }, (_, i) => {
      const y = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.399963;
      return [Math.cos(a) * r * R, y * R * FLAT, Math.sin(a) * r * R] as const;
    }).sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]));
    const big = groups.map((_, i) => i).sort((a, b) => groups[b]!.bots.length - groups[a]!.bots.length);
    const place: (readonly [number, number, number])[] = [];
    big.forEach((g, i) => (place[g] = spots[i]!));
    groups.forEach((g, k) => {
      const c = place[k]!;
      this.centers.push(c);
      const spin = k * 1.7;
      const tilt = 0.5 + 0.35 * Math.sin(k * 2.1);
      const order = [...g.bots].sort((a, b) => (market.frame?.bots[b * 3] ?? 0) - (market.frame?.bots[a * 3] ?? 0));
      let reach = 0;
      order.forEach((b, i) => {
        // Спираль подсолнуха: богатые в центре, бедные по краям.
        const r = 0.3 * Math.sqrt(i + 0.3);
        const a = i * 2.399963 + spin;
        reach = Math.max(reach, r);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        this.home[b * 3] = c[0] + x;
        this.home[b * 3 + 1] = c[1] + z * Math.sin(tilt) * 0.8;
        this.home[b * 3 + 2] = c[2] + z * Math.cos(tilt);
      });
      this.names.push(labels.add('name', g.name, { rank: 10 + g.bots.length, dy: -14 }).at(c[0], c[1] + reach * 0.62 + 0.25, c[2]));
    });
    this.count = ids.length;
    this.player = -1;
    if (market.frame?.player && this.count < CAP) {
      this.player = this.count++;
      this.home.set([0, 0, 0], this.player * 3);
      labels.add('mark', 'Ты', { rank: 900, dy: -18 }).at(0, 0, 0);
    }
    labels.resort();
    this.paintNames();
    this.fresh = true;
  }

  private paintNames(): void {
    const { pal } = this.c.s;
    this.names.forEach((l, k) => {
      const c = this.people.color(k);
      l.tint(cssOf(pal.light ? mixRgb(c, [0, 0, 0], 0.1) : mixRgb(c, [1, 1, 1], 0.3)));
    });
    const o = this.orbits;
    o.begin();
    for (const r of [R, R * 0.5]) {
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const b = ((i + 1) / 72) * Math.PI * 2;
        o.line(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(b) * r, 0, Math.sin(b) * r, pal.ink, 0.1);
      }
    }
    o.end();
  }

  themeChanged(): void {
    this.paintNames();
    this.fresh = true;
  }

  private indexOf(id: number): number {
    return id === PLAYER_ID ? this.player : (this.people.index.get(id) ?? -1);
  }

  data(f: FrameMsg, rich: boolean): void {
    if (this.people.refresh() || (f.player !== undefined) !== this.player >= 0) {
      this.plan();
      rich = true;
    }
    let top = 1;
    for (let i = 0; i < this.count; i++) {
      const v = i === this.player ? this.c.market.fmt.dollars(f.player?.equity ?? 0) : (f.bots[i * 3] ?? 0);
      this.money[i] = v;
      if (v > top) top = v;
    }
    for (let i = 0; i < this.count; i++) this.sizeTo[i] = 0.055 + 0.3 * Math.sqrt(Math.max(0, this.money[i]!) / top);
    if (this.player >= 0) this.sizeTo[this.player] = Math.max(0.2, this.sizeTo[this.player]!);
    if (rich) this.readPairs();
    this.fresh = true;
  }

  private readPairs(): void {
    this.widthTo.fill(0);
    let max = 1;
    for (const p of this.c.store.pairs) max = Math.max(max, p.money);
    for (const p of this.c.store.pairs) {
      const a = this.indexOf(p.a);
      const b = this.indexOf(p.b);
      if (a < 0 || b < 0 || a === b) continue;
      const key = Math.min(a, b) * CAP + Math.max(a, b);
      let s = this.slotOf.get(key) ?? -1;
      if (s < 0) {
        s = this.from.indexOf(-1);
        if (s < 0) continue;
        this.slotOf.set(key, s);
        this.from[s] = Math.min(a, b);
        this.to[s] = Math.max(a, b);
        this.width[s] = 0;
      }
      this.sum[s] = p.money;
      this.widthTo[s] = Math.max(0.5, 8.5 * (p.money / max));
    }
  }

  tick(dt: number): boolean {
    if (!this.fresh) return false;
    const e = this.c.calm ? 1 : 1 - Math.exp(-dt * 4);
    let gap = 0;
    for (let i = 0; i < this.count; i++) {
      const d = this.sizeTo[i]! - this.size[i]!;
      this.size[i] = this.size[i]! + d * e;
      gap = Math.max(gap, Math.abs(d) * 4);
    }
    for (let s = 0; s < LINKS; s++) {
      if (this.from[s]! < 0) continue;
      const d = this.widthTo[s]! - this.width[s]!;
      this.width[s] = this.width[s]! + d * e;
      gap = Math.max(gap, Math.abs(d));
      if (this.widthTo[s] === 0 && this.width[s]! < 0.04) {
        this.slotOf.delete(this.from[s]! * CAP + this.to[s]!);
        this.from[s] = -1;
      }
    }
    this.fresh = gap > 0.02;
    this.drawStars();
    this.drawLinks();
    return true;
  }

  private rgb(i: number): Rgb {
    return i === this.player ? this.c.s.pal.you : this.people.color(this.people.groupOf[i]!);
  }

  private groupAt(i: number): number {
    return i === this.player ? -1 : this.people.groupOf[i]!;
  }

  private drawStars(): void {
    const kind = this.mark.charAt(0);
    const id = Number(this.mark.slice(2));
    this.near.fill(this.mark ? 0 : 1);
    if (kind === 'b') {
      this.near[id] = 2;
      for (let s = 0; s < LINKS; s++) {
        if (this.from[s] === id) this.near[this.to[s]!] = 1;
        else if (this.to[s] === id && this.from[s]! >= 0) this.near[this.from[s]!] = 1;
      }
    } else if (kind === 's') for (const b of this.people.groups[id]?.bots ?? []) this.near[b] = 1;
    const b = this.balls;
    for (let i = 0; i < this.count; i++) {
      const c = this.rgb(i);
      b.pos[i * 4] = this.home[i * 3]!;
      b.pos[i * 4 + 1] = this.home[i * 3 + 1]!;
      b.pos[i * 4 + 2] = this.home[i * 3 + 2]!;
      b.pos[i * 4 + 3] = this.size[i]!;
      b.tint[i * 4] = c[0];
      b.tint[i * 4 + 1] = c[1];
      b.tint[i * 4 + 2] = c[2];
      b.tint[i * 4 + 3] = this.near[i]! > 0 ? 1 : 0.14;
      b.ring[i] = this.near[i] === 2 || i === this.player ? 1 : 0;
    }
    b.flush(this.count);
  }

  private drawLinks(): void {
    const kind = this.mark.charAt(0);
    const id = Number(this.mark.slice(2));
    const l = this.links;
    l.begin();
    for (let s = 0; s < LINKS; s++) {
      const a = this.from[s]!;
      if (a < 0) continue;
      const b = this.to[s]!;
      const w = this.width[s]!;
      const ga = this.groupAt(a);
      const gb = this.groupAt(b);
      const on = kind === 'b' ? a === id || b === id : kind === 's' ? ga === id || gb === id : true;
      const alpha = on ? (this.mark ? 0.95 : 0.3 + 0.5 * Math.min(1, w / 5)) : 0.05;
      const p = this.rgb(a);
      const q = this.rgb(b);
      const ax = this.home[a * 3]!;
      const ay = this.home[a * 3 + 1]!;
      const az = this.home[a * 3 + 2]!;
      const bx = this.home[b * 3]!;
      const by = this.home[b * 3 + 1]!;
      const bz = this.home[b * 3 + 2]!;
      // Нити тянутся к центру галактики и расходятся веером.
      const pull = ga === gb ? 0.8 : 0.3;
      l.curve(ax, ay, az, (ax + bx) * 0.5 * pull, (ay + by) * 0.5 * pull, (az + bz) * 0.5 * pull, bx, by, bz, w, alpha, p, q);
    }
    l.end();
  }

  status(): { text: string; blank: boolean } | null {
    if (this.people.ids.length === 0) return { text: 'Ждём первый кадр рынка.', blank: true };
    if (this.c.store.packets === 0) return { text: 'Собираем сделки за последнюю минуту.', blank: false };
    if (this.c.store.pairs.length === 0) return { text: 'За последнюю минуту рынка сделок между ботами не было.', blank: false };
    return null;
  }

  pick(r: Ray): string | null {
    const i = this.balls.hit(r);
    if (i >= 0) return `b:${i}`;
    // Мимо звезды, но рядом с центром созвездия: вся стратегия.
    let best = -1;
    let bestD = 26;
    const p = r.camera.projectionMatrix.elements;
    const v = r.camera.matrixWorldInverse.elements;
    this.centers.forEach(([x, y, z], k) => {
      const w = -(v[2]! * x + v[6]! * y + v[10]! * z + v[14]!);
      if (w < 0.1) return;
      const sx = ((p[0]! * (v[0]! * x + v[4]! * y + v[8]! * z + v[12]!)) / w + 1) * 0.5 * r.w;
      const sy = (1 - (p[5]! * (v[1]! * x + v[5]! * y + v[9]! * z + v[13]!)) / w) * 0.5 * r.h;
      const d = Math.hypot(sx - r.x, sy - r.y);
      if (d < bestD) [bestD, best] = [d, k];
    });
    return best >= 0 ? `s:${best}` : null;
  }

  highlight(key: string | null, pinned: string | null): void {
    const next = key ?? pinned ?? '';
    if (next === this.mark) return;
    this.mark = next;
    this.fresh = true;
  }

  private partners(i: number): { total: number; n: number; best: number; top: number } {
    let total = 0;
    let n = 0;
    let best = -1;
    let top = 0;
    for (let s = 0; s < LINKS; s++) {
      const a = this.from[s]!;
      if (a < 0 || this.widthTo[s] === 0 || (a !== i && this.to[s] !== i)) continue;
      n++;
      total += this.sum[s]!;
      if (this.sum[s]! > top) {
        top = this.sum[s]!;
        best = a === i ? this.to[s]! : a;
      }
    }
    return { total, n, best, top };
  }

  private nameOf(i: number): string {
    return i === this.player ? 'Ты' : this.c.market.nameOf(this.people.ids[i]!);
  }

  tip(key: string): Info | null {
    const i = Number(key.slice(2));
    if (key.startsWith('s')) return this.groupInfo(key, i);
    if (i >= this.count) return null;
    const p = this.partners(i);
    const rows: [string, string][] = [['Капитал', cash(this.money[i]!)]];
    if (p.n === 0) rows.push(['Крупных связей', 'нет за минуту']);
    else {
      rows.push(['Крупных партнёров', num(p.n)], ['Прошло денег', cash(p.total)]);
      rows.push(['Главный партнёр', this.nameOf(p.best)], ['С ним прошло', cash(p.top)]);
    }
    return { key, title: this.nameOf(i), color: cssOf(this.rgb(i)), rows };
  }

  private groupInfo(key: string, k: number): Info | null {
    const g = this.people.groups[k];
    if (!g) return null;
    let total = 0;
    let inside = 0;
    for (let s = 0; s < LINKS; s++) {
      const a = this.from[s]!;
      if (a < 0 || this.widthTo[s] === 0) continue;
      const ga = this.groupAt(a);
      const gb = this.groupAt(this.to[s]!);
      if (ga !== k && gb !== k) continue;
      total += this.sum[s]!;
      if (ga === gb) inside += this.sum[s]!;
    }
    const n = g.bots.length;
    return {
      key,
      title: g.name,
      color: cssOf(this.people.color(k)),
      rows: [
        ['Звёзды', `${n} ${plural(n, 'бот', 'бота', 'ботов')}`],
        ['В крупных связях', cash(total)],
        ['Из них между своими', total > 0 ? pct(inside / total, 0, false) : '0 %'],
      ],
    };
  }

  detail(key: string): Info | null {
    const t = this.tip(key);
    if (!t) return null;
    const i = Number(key.slice(2));
    const bot = key.startsWith('b');
    const id = bot ? (i === this.player ? 'player' : this.people.groups[this.people.groupOf[i]!]?.id) : this.people.groups[i]?.id;
    const own = bot && id && i !== this.player ? [['Стратегия', look(id).name] as const] : [];
    return { ...t, rows: [...own, ...t.rows], ...(id ? { text: look(id).description } : {}) };
  }
}
