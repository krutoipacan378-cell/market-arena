import type { Matrix4 } from 'three';

type Kind = 'axis' | 'tick' | 'name' | 'mark';

/** Подпись, закреплённая в точке пространства. */
export class Label {
  readonly el = document.createElement('span');
  readonly pos = new Float32Array(3);
  /** Сдвиг в px относительно точки. */
  dx = 0;
  dy = 0;
  /** Прижать к точке левым (0), центром (0.5) или правым (1) краем. */
  align = 0.5;
  rank = 0;
  want = true;
  w = 0;
  h = 0;
  px = 0;
  py = 0;
  shown = false;
  /** Подпись ушла в сторону от точки: к ней тянется выноска. */
  leader: HTMLElement | null = null;
  /** Последняя записанная в DOM позиция. */
  ox = NaN;
  oy = NaN;
  sx = 0;
  sy = 0;
  private text = '';
  sized = false;

  constructor(kind: Kind) {
    this.el.className = `lab-label lab-label--${kind}`;
    this.el.style.visibility = 'hidden';
  }

  set(text: string): this {
    if (text !== this.text) {
      this.text = text;
      this.el.textContent = text;
      if (this.leader) this.el.append(this.leader);
      this.sized = false;
    }
    return this;
  }

  at(x: number, y: number, z: number): this {
    this.pos[0] = x;
    this.pos[1] = y;
    this.pos[2] = z;
    return this;
  }

  tint(color: string): this {
    if (this.el.style.color !== color) this.el.style.color = color;
    return this;
  }
}

export interface LabelOptions {
  readonly rank?: number;
  readonly dx?: number;
  readonly dy?: number;
  readonly align?: number;
}

/**
 * Подписи поверх холста: обычный текст страницы, поэтому он чёткий в любом масштабе.
 * Пишем в DOM, только когда подпись сдвинулась хотя бы на пиксель. Тесно — менее важные прячутся.
 */
export class LabelLayer {
  readonly el = document.createElement('div');
  readonly all: Label[] = [];
  private order: Label[] = [];
  private wait = 0;
  dirty = true;
  /** Раздвигать подписи по вертикали вместо того, чтобы прятать. */
  spread = false;

  constructor() {
    this.el.className = 'lab-labels';
    this.el.setAttribute('aria-hidden', 'true');
  }

  add(kind: Kind, text: string, o: LabelOptions = {}): Label {
    const l = new Label(kind);
    l.rank = o.rank ?? 0;
    l.dx = o.dx ?? 0;
    l.dy = o.dy ?? 0;
    l.align = o.align ?? 0.5;
    if (this.spread && kind === 'name') {
      l.leader = document.createElement('i');
      l.leader.className = 'lab-label__leader';
    }
    l.set(text);
    this.all.push(l);
    this.order.push(l);
    this.el.append(l.el);
    this.dirty = true;
    return l;
  }

  clear(): void {
    this.all.length = 0;
    this.order = [];
    this.el.replaceChildren();
    this.spread = false;
  }

  resort(): void {
    this.order.sort((a, b) => b.rank - a.rank);
  }

  update(vp: Matrix4, w: number, h: number, dt: number): void {
    const e = vp.elements;
    let resized = false;
    for (const l of this.all) {
      if (!l.sized) {
        l.w = l.el.offsetWidth;
        l.h = l.el.offsetHeight;
        l.sized = l.w > 0;
        resized = true;
      }
      const x = l.pos[0]!;
      const y = l.pos[1]!;
      const z = l.pos[2]!;
      const q = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
      l.sx = ((e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / q + 1) * 0.5 * w;
      l.sy = (1 - (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / q) * 0.5 * h;
      l.px = l.sx + l.dx - l.w * l.align;
      l.py = l.sy + l.dy - l.h / 2;
      // У самого края подпись придвигается внутрь, а не обрезается.
      if (l.px < 3 && l.px > 3 - l.w * 0.7) l.px = 3;
      else if (l.px + l.w > w - 3 && l.px + l.w < w - 3 + l.w * 0.7) l.px = w - 3 - l.w;
      if (q <= 0.05) l.px = -9999;
    }
    if (this.spread) this.pushApart(w, h);
    this.wait -= dt;
    if (this.wait <= 0 || resized) {
      this.wait = 0.12;
      this.cull(w, h);
    }
    for (const l of this.all) {
      const x = Math.round(l.px);
      const y = Math.round(l.py);
      if (l.shown && (x !== l.ox || y !== l.oy)) {
        l.ox = x;
        l.oy = y;
        l.el.style.transform = `translate(${x}px,${y}px)`;
      }
      if (l.leader && l.shown) this.lead(l);
    }
    this.dirty = false;
  }

  /** Подписи одной группы расходятся по вертикали и остаются рядом со своей точкой. */
  private pushApart(w: number, h: number): void {
    const list = this.names;
    list.length = 0;
    for (const l of this.all) if (l.leader && l.want && l.px > -999) list.push(l);
    // Подпись встаёт с той стороны, где больше места.
    for (const l of list) {
      const gap = w < 520 ? 14 : 23;
      const right = l.sx + gap + l.w < w - 6;
      l.px = right ? l.sx + gap : l.sx - gap - l.w;
    }
    list.sort((a, b) => a.py - b.py);
    for (let pass = 0; pass < 40; pass++) {
      let moved = false;
      for (let i = 0; i < list.length; i++) {
        const a = list[i]!;
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j]!;
          if (a.px > b.px + b.w + 6 || b.px > a.px + a.w + 6) continue;
          const over = a.py + a.h - 1 - b.py;
          if (over <= 0 || b.py + b.h - a.py <= 0) continue;
          a.py -= over / 2 + 0.2;
          b.py += over / 2 + 0.2;
          moved = true;
        }
      }
      if (!moved) break;
    }
    for (const l of list) l.py = Math.max(2, Math.min(h - l.h - 2, l.py));
  }
  private readonly names: Label[] = [];

  private lead(l: Label): void {
    const left = l.px > l.sx;
    const ax = left ? -3 : l.w + 3;
    const ay = l.h / 2;
    const dx = l.sx - l.px - ax;
    const dy = l.sy - l.py - ay;
    const len = Math.hypot(dx, dy);
    const s = l.leader!.style;
    const t = `translate(${ax}px,${ay.toFixed(1)}px) rotate(${Math.atan2(dy, dx).toFixed(3)}rad) scaleX(${Math.max(0, len - 7).toFixed(1)})`;
    if (s.transform !== t) s.transform = t;
  }

  private cull(w: number, h: number): void {
    const o = this.order;
    for (let a = 0; a < o.length; a++) {
      const l = o[a]!;
      let ok = l.want && l.w > 0 && l.px > -l.w * 0.25 && l.px + l.w < w + l.w * 0.25 && l.py > -4 && l.py + l.h < h + 4;
      // Уже показанная держится за место чуть крепче: соседи не мигают по очереди.
      const pad = this.spread && l.leader ? -3 : l.shown ? 2 : 6;
      for (let b = 0; b < a && ok; b++) {
        const q = o[b]!;
        if (!q.shown) continue;
        if (l.px < q.px + q.w + pad && q.px < l.px + l.w + pad && l.py < q.py + q.h - 2 && q.py < l.py + l.h - 2) ok = false;
      }
      if (ok !== l.shown) {
        l.shown = ok;
        l.ox = NaN;
        l.el.style.visibility = ok ? 'visible' : 'hidden';
      }
    }
  }
}
