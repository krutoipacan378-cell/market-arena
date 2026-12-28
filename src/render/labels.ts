import {
  CanvasTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  Mesh,
  type BufferAttribute,
  type ShaderMaterial,
} from 'three';
import { cssOf, mixRgb, tone, type Palette } from './colors';
import { R_RIM, type Layout } from './layout';

const MAX = 48;
const LINE = 18;
const FONT_PX = 12.5;

interface Label {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  /** Чем больше, тем позже скрывается при тесноте. */
  readonly rank: number;
  readonly sector: number;
}

/** Подписи стратегий вокруг циферблата. Если тесно, менее важные скрываются, а не наползают. */
export class Labels {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly canvas = document.createElement('canvas');
  private readonly texture = new CanvasTexture(this.canvas);
  private readonly anchor = new InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  private readonly rect = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly box = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly alpha = new InstancedBufferAttribute(new Float32Array(MAX), 1);
  private readonly want = new Float32Array(MAX);
  private readonly sx = new Float32Array(MAX);
  private readonly sy = new Float32Array(MAX);
  private readonly order: number[] = [];
  private items: Label[] = [];
  private nextCull = 0;
  selectedSector = -1;
  private base = 0.82;

  constructor(quad: BufferAttribute, material: ShaderMaterial) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', quad);
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.box.setUsage(DynamicDrawUsage);
    this.alpha.setUsage(DynamicDrawUsage);
    g.setAttribute('aAnchor', this.anchor);
    g.setAttribute('aRect', this.rect);
    g.setAttribute('aBox', this.box);
    g.setAttribute('aAlpha', this.alpha);
    g.instanceCount = 0;
    this.texture.minFilter = this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.premultiplyAlpha = true;
    material.uniforms.uAtlas = { value: this.texture };
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
  }

  /** stands[i] — за сектором i стоит трибуна зрителей, подпись отодвигается за неё. */
  build(layout: Layout, withPlayer: boolean, dpr: number, pal: Palette, stands: Uint8Array): void {
    const c = this.canvas;
    const g = c.getContext('2d');
    if (!g) return;
    this.base = pal.light ? 1 : 0.86;
    const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
    const font = `500 ${FONT_PX}px ${family}`;
    const k = Math.max(1, Math.min(3, dpr));
    type Draft = Label & { text: string; color: string };
    const drafts: Draft[] = [];
    g.font = font;
    const add = (text: string, a: number, r: number, y: number, rank: number, sector: number, color: string): void => {
      if (drafts.length >= MAX) return;
      const w = Math.ceil(g.measureText(text).width) + 4;
      drafts.push({ text, color, x: Math.cos(a) * r, y, z: Math.sin(a) * r, w, rank, sector });
    };
    if (withPlayer) add('Ты', layout.playerAngle, R_RIM + 0.55, 0, 1000, -2, cssOf(pal.you));
    layout.sectors.forEach((s, i) => {
      const c = pal.light ? mixRgb(tone(s.rgb), [0.1, 0.09, 0.08], 0.25) : mixRgb(tone(s.rgb), [0.86, 0.85, 0.82], 0.42);
      const isBoss = s.strategyId.startsWith('boss-');
      add(isBoss ? `Босс: ${s.name}` : s.name, s.mid, R_RIM + (stands[i] ? 1.45 : 0.55), 0, isBoss ? 900 : s.count, i, cssOf(c));
    });
    c.width = Math.ceil(Math.max(64, ...drafts.map((d) => d.w)) * k);
    c.height = Math.ceil(Math.max(1, drafts.length) * LINE * k);
    g.scale(k, k);
    g.font = font;
    g.textBaseline = 'middle';
    drafts.forEach((d, i) => {
      g.fillStyle = d.color;
      g.fillText(d.text, 2, i * LINE + LINE / 2 + 0.5);
      this.anchor.setXYZ(i, d.x, d.y, d.z);
      this.rect.setXYZW(i, 0, 1 - (i * LINE * k) / c.height, (d.w * k) / c.width, 1 - ((i + 1) * LINE * k) / c.height);
      this.box.setXYZW(i, d.w, LINE, 0, 0);
      this.alpha.setX(i, 0);
      this.want[i] = 0;
    });
    this.items = drafts;
    this.order.length = 0;
    drafts.forEach((_, i) => this.order.push(i));
    this.mesh.geometry.instanceCount = drafts.length;
    // Размер холста сменился: старую текстуру надо выделить заново.
    this.texture.dispose();
    this.texture.needsUpdate = true;
    this.anchor.needsUpdate = this.rect.needsUpdate = true;
    this.nextCull = 0;
  }

  private readonly byRank = (a: number, b: number): number => this.score(b) - this.score(a);

  private score(i: number): number {
    const l = this.items[i] as Label;
    if (l.sector === this.selectedSector) return 2000;
    // Уже показанная подпись чуть важнее: иначе соседи мигали бы по очереди.
    return l.rank + ((this.want[i] as number) > 0 ? 6 : 0);
  }

  update(e: ArrayLike<number>, w: number, h: number, dt: number, dim: number, range: number, left: number, right: number): void {
    const n = this.items.length;
    if (n === 0) return;
    const cx = ((e[12] as number) / (e[15] as number) + 1) * 0.5 * w;
    for (let i = 0; i < n; i++) {
      const l = this.items[i] as Label;
      const cw = (e[3] as number) * l.x + (e[7] as number) * l.y + (e[11] as number) * l.z + (e[15] as number);
      const x = ((e[0] as number) * l.x + (e[4] as number) * l.y + (e[8] as number) * l.z + (e[12] as number)) / cw;
      const y = ((e[1] as number) * l.x + (e[5] as number) * l.y + (e[9] as number) * l.z + (e[13] as number)) / cw;
      const px = (x + 1) * 0.5 * w;
      // Подпись «отталкивается» от центра: слева выровнена по правому краю, справа — по левому.
      const side = Math.max(-1, Math.min(1, (px - cx) / (w * 0.09 + 40)));
      let ox = side * l.w * 0.5;
      const oy = cw < range ? -7 : 5;
      // У края свободной области подпись придвигается внутрь; имя игрока и выбранной стратегии — сколько нужно.
      const lo = left + 4 + l.w / 2 - (px + ox);
      const hi = right - 4 - l.w / 2 - (px + ox);
      const limit = l.sector === this.selectedSector || l.sector === -2 || l.rank === 900 ? 400 : 16;
      ox += lo > 0 ? Math.min(limit, lo) : hi < 0 ? Math.max(-limit, hi) : 0;
      this.box.setZ(i, ox);
      this.box.setW(i, oy);
      this.sx[i] = px + ox;
      this.sy[i] = (y + 1) * 0.5 * h + oy;
    }
    this.nextCull -= dt;
    if (this.nextCull <= 0) {
      this.nextCull = 0.15;
      this.order.sort(this.byRank);
      for (let a = 0; a < n; a++) {
        const i = this.order[a] as number;
        const li = this.items[i] as Label;
        const x = this.sx[i] as number;
        let ok = x - li.w / 2 > left + 3 && x + li.w / 2 < right - 3;
        for (let b = 0; b < a && ok; b++) {
          const j = this.order[b] as number;
          if (this.want[j] === 0) continue;
          const lj = this.items[j] as Label;
          if (
            Math.abs(x - (this.sx[j] as number)) < (li.w + lj.w) / 2 + 9 &&
            Math.abs((this.sy[i] as number) - (this.sy[j] as number)) < LINE - 1
          ) {
            ok = false;
          }
        }
        this.want[i] = ok ? 1 : 0;
      }
    }
    const k = 1 - Math.exp(-dt * 6);
    for (let i = 0; i < n; i++) {
      const l = this.items[i] as Label;
      const strong = l.sector === this.selectedSector || l.sector === -2 || l.rank === 900;
      const goal = (this.want[i] as number) * (strong ? 1 : this.base * dim);
      const a = this.alpha.getX(i);
      this.alpha.setX(i, a + (goal - a) * k);
    }
    this.box.needsUpdate = this.alpha.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.texture.dispose();
  }
}
