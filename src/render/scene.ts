import {
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DataTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LineSegments,
  Mesh,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  Matrix4,
  WebGLRenderer,
  type IUniform,
  type ShaderMaterialParameters,
} from 'three';
import { PLAYER_ID, type FrameMsg, type RosterItem, type Scale, type TradeMsg } from '../worker/protocol';
import type { ActiveEvent } from '../worker/protocol';
import { CameraRig } from './camera-rig';
import { mixRgb, palette, tone, type Palette, type Rgb } from './colors';
import { FLIGHTS, Fx, isMajor, WAVES } from './fx';
import { Labels } from './labels';
import { buildLayout, R_IN, R_OUT, R_RIM, returnToHeight, shareToRadius, TAU, type Layout } from './layout';
import { MAX_ARCS, MAX_MOTES, QualityGovernor, TIERS } from './quality';
import * as glsl from './shaders';

export type Quality = 'high' | 'medium' | 'low';
export interface SceneStats {
  fps: number;
  quality: Quality;
  drawCalls: number;
}

const CAP = 600;
/** Ячейка игрока: сразу после ботов. */
const PLAYER = CAP;
const SLOTS = CAP + 1;
/** Вместо участника: сделка с самим рынком (реплей). */
const MARKET = -1;
const BOOK = 14;
const ARC_STEPS = 26;
const SECTOR_TEXELS = 2048;
const AXIS_MARKS = [-0.25, -0.1, -0.05, -0.01, 0.01, 0.05, 0.1, 0.25] as const;
/** Вершин под линии событий: ограда, коридор, связи, нити. */
const EXTRA_LINES = 900;
/** Между облётами камеры не меньше стольких секунд. */
const FLIGHT_GAP = 12;
/** Места на трибуне: два ряда за ободом. */
const STAND = [R_RIM + 0.52, R_RIM + 0.86] as const;
/** Почему участник не на рынке. */
const enum Out { No, Dormant, Bankrupt }
const isBoss = (strategyId: string): boolean => strategyId.startsWith('boss-');

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const f32 = (n: number): Float32Array => new Float32Array(n);
const dynamic = (n: number, size: number): InstancedBufferAttribute => {
  const a = new InstancedBufferAttribute(f32(n * size), size);
  a.setUsage(DynamicDrawUsage);
  return a;
};

/** Параллельные массивы: в кадре нет ни одного выделения памяти. */
class Beads {
  readonly angle = f32(SLOTS);
  readonly angleTo = f32(SLOTS);
  /** Сдвиги, которыми соседи по сектору расталкивают друг друга. */
  readonly pushA = f32(SLOTS);
  readonly pushR = f32(SLOTS);
  readonly r = f32(SLOTS);
  readonly rV = f32(SLOTS);
  readonly rTo = f32(SLOTS);
  readonly h = f32(SLOTS);
  readonly hV = f32(SLOTS);
  readonly hTo = f32(SLOTS);
  readonly size = f32(SLOTS);
  readonly sizeTo = f32(SLOTS);
  readonly rgb = f32(SLOTS * 3);
  readonly rgbTo = f32(SLOTS * 3);
  readonly glow = f32(SLOTS);
  readonly alarm = f32(SLOTS);
  readonly alarmTo = f32(SLOTS);
  /** Проявление при рождении; отрицательное — ещё ждёт очереди. */
  readonly alpha = f32(SLOTS);
  /** Приглушение, когда выбран кто-то другой. */
  readonly light = f32(SLOTS).fill(1);
  readonly x = f32(SLOTS);
  readonly y = f32(SLOTS);
  readonly z = f32(SLOTS);
  readonly depth = f32(SLOTS);
  /** Насколько событие приподняло участника над его доходностью. */
  readonly lift = f32(SLOTS);
  readonly out = new Uint8Array(SLOTS);
  /** Погасший или спящий: 0 — обычный, 1 — тусклый и серый. */
  readonly grey = f32(SLOTS);
  /** Был под событием в прошлом кадре рынка. */
  readonly was = new Uint8Array(SLOTS);
  readonly boss = new Uint8Array(SLOTS);
}

class Arcs {
  readonly from = new Int16Array(MAX_ARCS);
  readonly to = new Int16Array(MAX_ARCS);
  /** Секунды сцены; duration 0 — ячейка свободна. */
  readonly start = f32(MAX_ARCS);
  readonly duration = f32(MAX_ARCS);
  readonly weight = f32(MAX_ARCS);
  /** +1 — инициатор покупатель, −1 — продавец. */
  readonly side = f32(MAX_ARCS);
  readonly own = new Uint8Array(MAX_ARCS);
  readonly arrived = new Uint8Array(MAX_ARCS);
}

/**
 * «Циферблат»: доля акций — расстояние от оси, доходность — высота, стратегия — сектор.
 * Мембрана под частицами повторяет цену: рынок падает — она проваливается воронкой.
 */
export class ArenaScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly rig: CameraRig;
  private readonly governor: QualityGovernor;
  private readonly calm: boolean;
  private readonly resizer: ResizeObserver;
  private readonly labels: Labels;
  private readonly b = new Beads();
  private readonly arcs = new Arcs();
  private readonly order = new Int16Array(SLOTS);
  private orderTotal = -1;
  private readonly vp = new Matrix4();

  private readonly u: Record<string, IUniform> = {
    uVP: { value: new Matrix4() },
    uView: { value: new Vector2(1, 1) },
    uStress: { value: 0 },
    uTime: { value: 0 },
    uRange: { value: 50 },
    uFocal: { value: 1 },
    uPriceRet: { value: 0 },
    uRipple: { value: 0 },
    uEye: { value: new Vector3() },
    uBg: { value: new Vector3() },
    uCenter: { value: new Vector2() },
    uPool: { value: new Vector2(1, 1) },
    uSectors: { value: null },
    uInk: { value: new Vector3() },
    uEmber: { value: new Vector3() },
    uBid: { value: new Vector3() },
    uAsk: { value: new Vector3() },
    uLit: { value: 0 },
    uBreak: { value: 0 },
    uCold: { value: 0 },
    uDry: { value: 0 },
    uHack: { value: 0 },
    uGlow: { value: new Vector3() },
    uAir: { value: new Vector4() },
    uWave: { value: Array.from({ length: WAVES }, () => new Vector4()) },
    uBulge: { value: new Vector4() },
    uSweep: { value: new Vector4(0, 0, 1, 0) },
    uSweepCol: { value: new Vector3() },
    uSpiral: { value: new Vector2() },
    uMinor: { value: 0.05 },
    uPhase: { value: new Vector3() },
    uFlowV: { value: new Vector3() },
    uMote: { value: new Vector2() },
    uDust: { value: new Vector3() },
    uBeam: { value: new Vector4() },
  };
  private pal: Palette = palette();
  private readonly fx: Fx;
  private readonly moteGeo = new InstancedBufferGeometry();
  private beam: Mesh | null = null;
  /** Настоящее время сцены: не замирает вместе с торгами. */
  private clock = 0;
  private lastFlight = -99;
  private lastNow = 0;
  /** Кто главный в событии: ячейка кита, кота, пророка, банкрота. */
  private readonly star = { whale: -1, cat: -1, prophet: -1, fund: -1 };
  private stands = new Uint8Array(0);

  private readonly beadPos = dynamic(SLOTS, 4);
  private readonly beadTint = dynamic(SLOTS, 4);
  private readonly beadState = dynamic(SLOTS, 4);
  private readonly beadGeo = new InstancedBufferGeometry();
  private readonly linePos = new BufferAttribute(f32((SLOTS * 4 + 64 + EXTRA_LINES) * 3), 3).setUsage(DynamicDrawUsage);
  private readonly lineCol = new BufferAttribute(f32((SLOTS * 4 + 64 + EXTRA_LINES) * 4), 4).setUsage(DynamicDrawUsage);
  private readonly lineGeo = new BufferGeometry();
  private lineCount = 0;
  private readonly arcFrom = dynamic(MAX_ARCS, 3);
  private readonly arcCtrl = dynamic(MAX_ARCS, 3);
  private readonly arcTo = dynamic(MAX_ARCS, 3);
  private readonly arcColFrom = dynamic(MAX_ARCS, 3);
  private readonly arcColTo = dynamic(MAX_ARCS, 3);
  private readonly arcFx = dynamic(MAX_ARCS, 4);
  private readonly arcGeo = new InstancedBufferGeometry();
  private readonly bookLevel = dynamic(BOOK * 2, 4);
  private readonly bookTo = f32(BOOK * 2);
  private readonly bookNow = f32(BOOK * 2);
  private bookMax = 1;
  private gap = 0.2;
  private gapTo = 0.2;
  private readonly bookFlash = f32(2);
  private readonly sectorData = new Uint8Array(SECTOR_TEXELS * 4);
  private readonly sectorTex = new DataTexture(this.sectorData, SECTOR_TEXELS, 1);
  private readonly disposables: { dispose(): void }[] = [];

  private roster: readonly RosterItem[] = [];
  private readonly indexOf = new Map<number, number>();
  private layout: Layout = buildLayout([], false);
  private count = 0;
  private hasPlayer = false;
  private born = false;
  private scale: Scale = { price: 100, qty: 1 };
  private refPrice = 0;
  private refCapital = 0;
  private priceRet = 0;
  private priceRetV = 0;
  private priceRetTo = 0;
  private stress = 0;
  private stressTo = 0;
  private running = true;
  private speed = 1;
  private avgQty = 0;
  private arcTokens = 6;
  private lastUpdate = 0;
  private readonly picked = new Uint8Array(256);
  private selected: number | null = null;
  private selectedSlot = -2;
  private dim = 1;
  private readonly pickers: ((id: number | null) => void)[] = [];

  private time = 0;
  private raf = 0;
  private lastFrame = 0;
  private lost = false;
  private dpr = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    opts: { quality?: Quality | 'auto'; reducedMotion?: boolean } = {},
  ) {
    this.calm = opts.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.fx = new Fx(this.calm);
    const weak = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;
    this.governor = new QualityGovernor(opts.quality ?? 'auto', weak ? 2 : 1);
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: opts.quality !== 'low',
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = true;
    this.paint();

    this.rig = new CameraRig(
      canvas,
      this.calm,
      (x, y, touch) => this.tap(x, y, touch),
      (x, y) => {
        canvas.style.cursor = this.pick(x, y, 10) === null ? 'grab' : 'pointer';
      },
    );
    canvas.style.cursor = 'grab';

    const quad = new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3);
    this.buildBackdrop(quad);
    this.buildBook();
    this.buildDial();
    this.buildLines();
    this.buildArcs();
    this.buildBeads(quad);
    this.buildMotes(quad);
    this.buildBeam();
    this.labels = new Labels(quad, this.material(glsl.LABEL_VERT, glsl.LABEL_FRAG, { depthTest: false }));
    this.add(this.labels.mesh, 7);

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(canvas);
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    document.fonts?.ready.then(() => this.refreshLabels(), () => undefined);
    this.resize();
  }

  // ---------- построение ----------

  private material(vert: string, frag: string, over: ShaderMaterialParameters = {}): ShaderMaterial {
    const m = new ShaderMaterial({
      uniforms: { ...this.u },
      vertexShader: vert,
      fragmentShader: frag,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      ...over,
    });
    this.disposables.push(m);
    return m;
  }

  private add(o: Mesh | LineSegments, order: number): void {
    o.frustumCulled = false;
    o.matrixAutoUpdate = false;
    o.renderOrder = order;
    this.scene.add(o);
    this.disposables.push(o.geometry);
  }

  private buildBackdrop(quad: BufferAttribute): void {
    const g = new BufferGeometry();
    g.setAttribute('position', quad);
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.add(new Mesh(g, this.material(glsl.BACK_VERT, glsl.BACK_FRAG, { transparent: false, depthTest: false })), -1);
  }

  private buildBook(): void {
    const src = new CylinderGeometry(1, 1, 1, 48, 1);
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    g.setAttribute('normal', src.getAttribute('normal'));
    g.setIndex(src.getIndex());
    g.setAttribute('aLevel', this.bookLevel);
    g.instanceCount = BOOK * 2;
    this.add(new Mesh(g, this.material(glsl.BOOK_VERT, glsl.BOOK_FRAG, { transparent: false, depthWrite: true })), 0);
  }

  private buildDial(): void {
    const rings = 44;
    const segs = 144;
    const pos = f32((rings + 1) * (segs + 1) * 3);
    const idx: number[] = [];
    let p = 0;
    for (let i = 0; i <= rings; i++) {
      const r = R_IN + ((R_RIM - R_IN) * i) / rings;
      for (let j = 0; j <= segs; j++) {
        pos[p++] = r;
        pos[p++] = 0;
        pos[p++] = (j / segs) * TAU;
        if (i < rings && j < segs) {
          const a = i * (segs + 1) + j;
          const c = a + segs + 1;
          idx.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.sectorTex.wrapS = RepeatWrapping;
    this.sectorTex.magFilter = this.sectorTex.minFilter = LinearFilter;
    (this.u.uSectors as IUniform).value = this.sectorTex;
    this.disposables.push(this.sectorTex);
    const m = this.material(glsl.DIAL_VERT, glsl.DIAL_FRAG);
    m.side = 2;
    m.forceSinglePass = true;
    this.add(new Mesh(g, m), 1);
  }

  private buildLines(): void {
    this.lineGeo.setAttribute('position', this.linePos);
    this.lineGeo.setAttribute('aColor', this.lineCol);
    this.add(new LineSegments(this.lineGeo, this.material(glsl.LINE_VERT, glsl.LINE_FRAG)), 2);
  }

  private buildArcs(): void {
    const pos = f32((ARC_STEPS + 1) * 2 * 3);
    const idx: number[] = [];
    for (let i = 0; i <= ARC_STEPS; i++) {
      pos.set([i / ARC_STEPS, -1, 0, i / ARC_STEPS, 1, 0], i * 6);
      if (i < ARC_STEPS) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const g = this.arcGeo;
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.setAttribute('aFrom', this.arcFrom);
    g.setAttribute('aCtrl', this.arcCtrl);
    g.setAttribute('aTo', this.arcTo);
    g.setAttribute('aColFrom', this.arcColFrom);
    g.setAttribute('aColTo', this.arcColTo);
    g.setAttribute('aFx', this.arcFx);
    g.instanceCount = 0;
    const m = this.material(glsl.ARC_VERT, glsl.ARC_FRAG);
    m.side = 2;
    m.forceSinglePass = true;
    this.add(new Mesh(g, m), 3);
  }

  private buildBeads(quad: BufferAttribute): void {
    const g = this.beadGeo;
    g.setAttribute('position', quad);
    g.setIndex([0, 1, 2, 2, 1, 3]);
    g.setAttribute('aPos', this.beadPos);
    g.setAttribute('aTint', this.beadTint);
    g.setAttribute('aState', this.beadState);
    g.instanceCount = 0;
    this.add(new Mesh(g, this.material(glsl.BEAD_VERT, glsl.BEAD_FRAG)), 4);
  }

  private buildMotes(quad: BufferAttribute): void {
    const g = this.moteGeo;
    g.setAttribute('position', quad);
    g.setIndex([0, 1, 2, 2, 1, 3]);
    const seed = f32(MAX_MOTES * 4);
    // Последовательность с низким расхождением: пылинки не сбиваются в комки.
    for (let i = 0; i < MAX_MOTES; i++) seed.set([(i * 0.754878) % 1, (i * 0.569841) % 1, (i * 0.438579) % 1, (i * 0.324718 + 0.5) % 1], i * 4);
    g.setAttribute('aSeed', new InstancedBufferAttribute(seed, 4));
    g.instanceCount = 0;
    this.add(new Mesh(g, this.material(glsl.MOTE_VERT, glsl.MOTE_FRAG)), 5);
  }

  /** Конус луча и диск над ним: одна сетка, часть помечена в uv.x. */
  private buildBeam(): void {
    const parts: readonly [CylinderGeometry, number][] = [
      [new CylinderGeometry(0.9, 2.7, 1, 40, 1, true), 0],
      [new CylinderGeometry(0.75, 1.75, 0.22, 40, 1), 1],
      [new CylinderGeometry(0.35, 0.75, 0.24, 28, 1), 1],
    ];
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    parts.forEach(([c, part], k) => {
      const from = pos.length / 3;
      const p = c.getAttribute('position');
      const n = c.getAttribute('normal');
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i) + (part === 0 ? 0.5 : k === 2 ? 0.23 : 0), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        uv.push(part, 0);
      }
      const ix = c.getIndex();
      if (ix) for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + from);
      c.dispose();
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    g.setIndex(idx);
    const m = this.material(glsl.BEAM_VERT, glsl.BEAM_FRAG);
    this.beam = new Mesh(g, m);
    this.beam.visible = false;
    this.add(this.beam, 6);
  }

  // ---------- тема ----------

  private set3(name: string, c: Rgb): void {
    (this.u[name] as IUniform<Vector3>).value.set(c[0], c[1], c[2]);
  }

  private paint(): void {
    const p = (this.pal = palette());
    this.set3('uBg', p.bg);
    this.set3('uInk', p.ink);
    this.set3('uEmber', p.ember);
    this.set3('uBid', p.bid);
    this.set3('uAsk', p.ask);
    this.u.uLit!.value = p.light ? 1 : 0;
  }

  /** Тема интерфейса сменилась: цвета берутся из ui/theme.ts. */
  setTheme(): void {
    this.paint();
    this.relayout();
    this.b.rgb.set(this.b.rgbTo);
    if (this.raf === 0 && this.born && !this.lost) this.renderFrame(0);
  }

  // ---------- данные ----------

  setScale(scale: Scale): void {
    this.scale = scale;
  }

  /**
   * Новый рынок, новое поколение или новые доли стратегий. Частицы не исчезают, а перелетают на новые места.
   * Если участники те же, а поменялись только стратегии, рынок продолжается: точка отсчёта цены остаётся.
   */
  setRoster(roster: readonly RosterItem[]): void {
    const same = roster.length === this.roster.length && roster.every((r, i) => r.id === this.roster[i]?.id);
    const moved = same && roster.some((r, i) => r.strategyId !== this.roster[i]?.strategyId);
    this.roster = roster.length > CAP ? roster.slice(0, CAP) : roster;
    this.count = this.roster.length;
    this.indexOf.clear();
    this.roster.forEach((r, i) => {
      this.indexOf.set(r.id, i);
      this.b.boss[i] = isBoss(r.strategyId) ? 1 : 0;
    });
    if (moved) {
      this.relayout();
      this.setSelected(this.selected);
      return;
    }
    this.hasPlayer = false;
    this.forget();
    this.relayout();
    this.setSelected(this.selected);
  }

  /** Начался другой рынок: всё, что накоплено по старому, больше не годится. */
  private forget(): void {
    this.lastNow = 0;
    this.stands = new Uint8Array(this.layout.sectors.length);
    this.fx.reset();
    this.b.out.fill(0);
    this.b.was.fill(0);
    this.star.whale = this.star.cat = this.star.prophet = this.star.fund = -1;
    this.refPrice = this.refCapital = 0;
    this.priceRetTo = 0;
    this.stressTo = 0;
    this.avgQty = 0;
    this.lastUpdate = 0;
    this.arcs.duration.fill(0);
    this.b.alarmTo.fill(0);
    this.b.hTo.fill(0);
    this.b.pushA.fill(0);
    this.b.pushR.fill(0);
    this.bookMax = 1;
  }

  private relayout(): void {
    const b = this.b;
    this.layout = buildLayout(this.roster, this.hasPlayer);
    const l = this.layout;
    if (this.stands.length !== l.sectors.length) this.stands = new Uint8Array(l.sectors.length);
    this.stands.fill(0);
    for (let i = 0; i < this.count; i++) if (this.b.out[i] === Out.Dormant) this.stands[l.sectorOf[i] as number] = 1;
    for (let i = 0; i < this.count; i++) {
      const s = l.sectors[l.sectorOf[i] as number];
      if (!s) continue;
      const to = l.angle[i] as number;
      // Кратчайший путь по кругу.
      const from = b.angle[i] as number;
      b.angleTo[i] = from + ((((to - from + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
      const rgb = tone(s.rgb);
      b.rgbTo.set(rgb, i * 3);
      if (!this.born) {
        b.angle[i] = this.calm ? to : to - 0.5;
        b.angleTo[i] = to;
        b.r[i] = this.calm ? R_OUT : R_OUT + 2.5;
        b.rTo[i] = R_OUT;
        b.rgb.set(rgb, i * 3);
        b.size[i] = b.sizeTo[i] = 0.15;
        b.alpha[i] = this.calm ? 1 : -(i % 17) * 0.03;
      }
    }
    if (this.count > 0) this.born = true;
    b.angle[PLAYER] = b.angleTo[PLAYER] = l.playerAngle;
    b.rgb.set(this.pal.you, PLAYER * 3);
    b.rgbTo.set(this.pal.you, PLAYER * 3);

    const d = this.sectorData;
    d.fill(0);
    for (const s of l.sectors) {
      const c = tone(s.rgb);
      const a = Math.ceil((s.from / TAU) * SECTOR_TEXELS);
      const z = Math.floor((s.to / TAU) * SECTOR_TEXELS);
      for (let t = a; t <= z; t++) {
        const o = (((t % SECTOR_TEXELS) + SECTOR_TEXELS) % SECTOR_TEXELS) * 4;
        d[o] = c[0] * 255;
        d[o + 1] = c[1] * 255;
        d[o + 2] = c[2] * 255;
        d[o + 3] = 255;
      }
    }
    this.sectorTex.needsUpdate = true;
    this.refreshLabels();
  }

  private refreshLabels(): void {
    this.labels.build(this.layout, this.hasPlayer, Math.min(3, window.devicePixelRatio || 1), this.pal, this.stands);
  }

  private slotOf(id: number): number {
    return id === PLAYER_ID ? (this.hasPlayer ? PLAYER : MARKET) : (this.indexOf.get(id) ?? MARKET);
  }

  update(frame: FrameMsg): void {
    const b = this.b;
    const n = Math.min(this.count, Math.floor(frame.bots.length / 3));
    // Часы пошли назад: рынок запустили заново с теми же участниками.
    if (frame.now < this.lastNow) this.forget();
    this.lastNow = frame.now;
    this.readOut(frame);
    const hasPlayer = frame.player !== undefined;
    if (hasPlayer !== this.hasPlayer) {
      this.hasPlayer = hasPlayer;
      if (hasPlayer) {
        b.r[PLAYER] = R_OUT + 2;
        b.alpha[PLAYER] = 0;
        b.h[PLAYER] = 0;
      }
      this.relayout();
      this.setSelected(this.selected);
    }
    if (this.refPrice === 0 && frame.last > 0) this.refPrice = frame.last;
    if (this.refCapital === 0 && n > 0) {
      const caps = Array.from({ length: n }, (_, i) => frame.bots[i * 3] as number).sort((x, y) => x - y);
      this.refCapital = Math.max(1e-6, caps[n >> 1] as number);
    }
    this.priceRetTo = this.refPrice > 0 ? frame.last / this.refPrice - 1 : 0;
    this.stressTo = clamp01(frame.stress);
    this.running = frame.speed > 0;
    this.speed = frame.speed;

    for (let i = 0; i < n; i++) this.aim(i, frame.bots[i * 3], frame.bots[i * 3 + 1], frame.bots[i * 3 + 2]);
    const p = frame.player;
    if (p) {
      const eq = p.equity;
      this.aim(
        PLAYER,
        eq / (this.scale.price * this.scale.qty),
        p.startEquity > 0 ? eq / p.startEquity - 1 : 0,
        eq > 0 ? (p.shares * frame.last) / eq : 0,
      );
      b.sizeTo[PLAYER] = Math.max(0.26, b.sizeTo[PLAYER] as number);
    }

    this.separate();
    b.alarmTo.fill(0);
    for (const id of frame.alarmed) {
      const s = this.slotOf(id);
      if (s >= 0) b.alarmTo[s] = 1;
    }
    this.fx.frame(frame);
    this.readStarted(frame.started ?? []);
    for (let i = 0; i < SLOTS; i++) b.was[i] = b.alarmTo[i]!;
    this.readBook(frame);
    this.readTrades(frame.trades);
  }

  /** Зрители садятся на трибуну за ободом, банкроты падают под мембрану. */
  private readOut(frame: FrameMsg): void {
    const { out } = this.b;
    this.nextOut.fill(0);
    for (const id of frame.bankrupt ?? []) {
      const s = this.slotOf(id);
      if (s >= 0) this.nextOut[s] = Out.Bankrupt;
    }
    for (const id of frame.dormant ?? []) {
      const s = this.slotOf(id);
      if (s >= 0) this.nextOut[s] = Out.Dormant;
    }
    let seats = false;
    for (let i = 0; i < this.count; i++) {
      if (out[i] === this.nextOut[i]) continue;
      out[i] = this.nextOut[i]!;
      // Трибуна у сектора появилась впервые: подпись уступает ей место и там остаётся.
      if (out[i] === Out.Dormant && this.stands[this.layout.sectorOf[i] as number] === 0) {
        this.stands[this.layout.sectorOf[i] as number] = 1;
        seats = true;
      }
    }
    if (seats) this.refreshLabels();
  }
  private readonly nextOut = new Uint8Array(SLOTS);

  /** Новые события: находим их героев, пускаем волну, просим камеру облететь. */
  private readStarted(started: readonly ActiveEvent[]): void {
    const b = this.b;
    for (const e of started) {
      const k = 0.4 + 0.6 * clamp01(e.power);
      if (e.id === 'whale-buy' || e.id === 'whale-sell') this.star.whale = this.newcomer('whale');
      else if (e.id === 'cat') this.star.cat = this.newcomer('');
      else if (e.id === 'bankruptcy') {
        const s = (this.star.fund = this.newcomer(''));
        if (s >= 0) this.fx.wave(b.x[s]!, b.z[s]!, -0.9 * k, 5);
      } else if (e.id === 'prophet') {
        this.star.prophet = -1;
        for (let i = 0; i < this.count && this.star.prophet < 0; i++) {
          if (this.roster[i]?.strategyId === 'noise' && b.out[i] === Out.No && b.was[i] === 0) this.star.prophet = i;
        }
      } else if (e.id === 'crash' || e.id === 'flash-crash') this.fx.wave(0, 0, -1.25 * k, e.id === 'crash' ? 5.5 : 9, 1);
      else if (e.id === 'panic') this.fx.wave(0, 0, 0.5 * k, 8, 1);
      const flight = isMajor(e.id) ? FLIGHTS[e.id] : undefined;
      if (flight && this.clock - this.lastFlight > FLIGHT_GAP && this.raf !== 0) {
        this.lastFlight = this.clock;
        this.rig.fly(flight, this.speed >= 20 ? 2.8 : this.speed >= 5 ? 4.2 : 5.6);
      }
    }
  }

  /** Самый крупный из тех, кого событие только что затронуло. */
  private newcomer(prefer: string): number {
    const b = this.b;
    let best = -1;
    let score = 0;
    for (let i = 0; i < this.count; i++) {
      if (b.alarmTo[i] === 0 || b.was[i] === 1) continue;
      const v = b.sizeTo[i]! + (this.roster[i]?.strategyId === prefer ? 10 : 0);
      if (v > score) {
        score = v;
        best = i;
      }
    }
    return best;
  }

  private aim(i: number, capital = 0, ret = 0, share = 0): void {
    const b = this.b;
    b.hTo[i] = returnToHeight(Number.isFinite(ret) ? ret : 0);
    // Поля по 0,4 у кромок: сдвиги не выносят частицу за шкалу.
    const r = shareToRadius(clamp01(share));
    const kept = Math.min(R_OUT - 0.4, Math.max(R_IN + 0.4, r));
    b.rTo[i] = kept + (i < CAP ? (this.layout.spread[i] as number) * 0.5 : 0);
    // Площадь кружка пропорциональна капиталу.
    const rel = capital / (this.refCapital || 1);
    b.sizeTo[i] = Math.min(0.46, Math.max(0.065, 0.135 * Math.sqrt(Math.max(0, rel))));
    if (b.out[i] === Out.Dormant) {
      b.rTo[i] = STAND[i & 1]!;
      b.hTo[i] = 0;
      b.sizeTo[i] = 0.075;
      b.pushA[i] = b.pushR[i] = 0;
    } else if (b.out[i] === Out.Bankrupt) {
      b.hTo[i] = -2.7;
      b.sizeTo[i] = Math.max(0.12, b.sizeTo[i]! * 0.6);
    } else if (b.boss[i] === 1 && this.lone(i)) b.sizeTo[i] = Math.max(0.5, b.sizeTo[i]!);
  }

  /** Одиночный босс, а не толпа из тридцати. */
  private lone(i: number): boolean {
    return this.layout.sectors[this.layout.sectorOf[i] as number]?.count === 1;
  }

  /** Мягко раздвигает частицы одного сектора. Раз в кадр рынка (~12 Гц), поэтому дёшево. */
  private separate(): void {
    const b = this.b;
    const { members, angle, sectors } = this.layout;
    for (let s = 0; s < members.length; s++) {
      const list = members[s] as readonly number[];
      const sec = sectors[s];
      if (!sec) continue;
      for (let p = 0; p < list.length; p++) {
        const i = list[p]!;
        if (b.out[i] !== Out.No) continue;
        for (let q = p + 1; q < list.length; q++) {
          const j = list[q]!;
          if (b.out[j] !== Out.No) continue;
          const ri = b.rTo[i]! + b.pushR[i]!;
          const rj = b.rTo[j]! + b.pushR[j]!;
          const dr = rj - ri;
          const need = (b.sizeTo[i]! + b.sizeTo[j]!) * 1.12;
          if (dr > need || dr < -need) continue;
          const dy = b.hTo[j]! - b.hTo[i]!;
          const mid = (ri + rj) * 0.5;
          const da = (angle[j]! + b.pushA[j]! - angle[i]! - b.pushA[i]!) * mid;
          const d = Math.sqrt(dr * dr + dy * dy + da * da);
          if (d >= need) continue;
          const k = ((need - d) / (d + 0.02)) * 0.22;
          // Легче сдвинуть маленького.
          const wi = b.sizeTo[j]! / (b.sizeTo[i]! + b.sizeTo[j]!);
          b.pushR[i] = b.pushR[i]! - dr * k * wi;
          b.pushR[j] = b.pushR[j]! + dr * k * (1 - wi);
          b.pushA[i] = b.pushA[i]! - ((da * k) / mid) * wi;
          b.pushA[j] = b.pushA[j]! + ((da * k) / mid) * (1 - wi);
        }
      }
      for (let p = 0; p < list.length; p++) {
        const i = list[p]!;
        if (b.out[i] !== Out.No) continue;
        const lim = Math.min(0.9, R_OUT - 0.1 - b.rTo[i]!);
        b.pushR[i] = Math.max(-0.9, Math.min(lim, b.pushR[i]! * 0.985));
        const a = angle[i]!;
        b.pushA[i] = Math.max(sec.from - a, Math.min(sec.to - a, b.pushA[i]! * 0.985));
      }
    }
  }

  private readBook(frame: FrameMsg): void {
    let max = 0;
    for (let i = 0; i < BOOK; i++) {
      max = Math.max(max, frame.bids[i]?.qty ?? 0, frame.asks[i]?.qty ?? 0);
    }
    // Масштаб сам подстраивается, но медленно: толщина стакана остаётся сравнимой во времени.
    if (max > 0) this.bookMax = this.bookMax <= 1 ? max : this.bookMax + (max - this.bookMax) * 0.06;
    for (let i = 0; i < BOOK; i++) {
      for (let s = 0; s < 2; s++) {
        const q = (s === 0 ? frame.bids[i] : frame.asks[i])?.qty ?? 0;
        this.bookTo[s * BOOK + i] = q > 0 ? 0.2 + 1.1 * Math.min(1.1, Math.sqrt(q / this.bookMax)) : 0;
      }
    }
    if (frame.bid !== null && frame.ask !== null && frame.last > 0) {
      const spread = (frame.ask - frame.bid) / frame.last;
      this.gapTo = 0.12 + Math.min(1.5, spread * 160);
    } else {
      this.gapTo = 1.6;
    }
  }

  private readTrades(trades: readonly TradeMsg[]): void {
    const now = this.time;
    const tier = TIERS[this.governor.tier] ?? TIERS[0]!;
    const passed = this.lastUpdate === 0 ? 0.08 : Math.min(0.5, now - this.lastUpdate);
    this.lastUpdate = now;
    this.arcTokens = Math.min(9, this.arcTokens + tier.arcRate * passed);
    const n = Math.min(trades.length, this.picked.length);
    if (n === 0) return;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += (trades[i] as TradeMsg).qty;
    const mean = sum / n;
    this.avgQty = this.avgQty === 0 ? mean : this.avgQty + (mean - this.avgQty) * 0.05;

    // Искры на участниках: чем больше сделок сразу, тем слабее каждая.
    const spark = 0.5 / (1 + n / 14);
    for (let i = 0; i < n; i++) {
      const t = trades[i] as TradeMsg;
      this.picked[i] = 0;
      this.spark(this.slotOf(t.buyer), spark);
      this.spark(this.slotOf(t.seller), spark);
      const s = t.taker === 'buy' ? 1 : 0;
      this.bookFlash[s] = Math.min(1, (this.bookFlash[s] as number) + 0.35);
    }
    // Дуги получают только самые крупные сделки, а сделки игрока и выбранного бота идут без очереди.
    let ownLeft = 7;
    for (;;) {
      let best = -1;
      let bestScore = -1;
      for (let i = 0; i < n; i++) {
        if (this.picked[i] === 1) continue;
        const t = trades[i] as TradeMsg;
        const score = t.qty + (this.isOwn(t) ? 1e12 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = i;
        }
      }
      if (best < 0) break;
      const own = bestScore >= 1e12;
      if (own ? ownLeft-- <= 0 : this.arcTokens < 1) break;
      this.picked[best] = 1;
      this.arcTokens = Math.max(own ? -6 : 0, this.arcTokens - 1);
      this.launch(trades[best] as TradeMsg, own, tier.arcs, passed);
    }
  }

  private isOwn(t: TradeMsg): boolean {
    return (
      t.buyer === PLAYER_ID || t.seller === PLAYER_ID ||
      (this.selected !== null && (t.buyer === this.selected || t.seller === this.selected))
    );
  }

  private spark(slot: number, v: number): void {
    if (slot >= 0) this.b.glow[slot] = Math.min(1, (this.b.glow[slot] as number) + v);
  }

  private launch(t: TradeMsg, own: boolean, limit: number, spreadOver: number): void {
    const a = this.arcs;
    let slot = -1;
    let weakest = Infinity;
    for (let i = 0; i < limit; i++) {
      if (a.duration[i] === 0) {
        slot = i;
        break;
      }
      const left = 1 - (this.time - (a.start[i] as number)) / (a.duration[i] as number);
      const v = (a.weight[i] as number) * left + (a.own[i] as number) * 2;
      if (v < weakest) {
        weakest = v;
        slot = i;
      }
    }
    if (slot < 0) return;
    const w = clamp01(Math.sqrt(t.qty / (this.avgQty || 1)) / 2.4);
    a.from[slot] = this.slotOf(t.seller);
    a.to[slot] = this.slotOf(t.buyer);
    // Кадры приходят пачками: разносим старты, чтобы дуги не мигали в такт.
    a.start[slot] = this.time + Math.random() * spreadOver;
    a.duration[slot] = (this.speed >= 20 ? 0.75 : this.speed >= 5 ? 1.0 : 1.35) * (own ? 1.25 : 1) * (1 + 2.6 * this.fx.on('latency'));
    a.weight[slot] = own ? Math.max(0.7, w) : w;
    a.side[slot] = t.taker === 'buy' ? 1 : -1;
    a.own[slot] = own ? 1 : 0;
    a.arrived[slot] = 0;
  }

  // ---------- выбор ----------

  setSelected(id: number | null): void {
    this.selected = id;
    this.selectedSlot = id === null ? -2 : this.slotOf(id);
    const s = this.selectedSlot;
    this.labels.selectedSector = s >= 0 && s < CAP ? (this.layout.sectorOf[s] as number) : -1;
  }

  onPick(cb: (id: number | null) => void): void {
    this.pickers.push(cb);
  }

  private tap(x: number, y: number, touch: boolean): void {
    const id = this.pick(x, y, touch ? 20 : 14);
    for (const cb of this.pickers) cb(id);
  }

  private pick(clientX: number, clientY: number, tolerance: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    let best = -1;
    let bestD = tolerance;
    const v = this.scratch;
    for (let k = 0; k < this.count + (this.hasPlayer ? 1 : 0); k++) {
      const i = k < this.count ? k : PLAYER;
      if (!this.toScreen(i, v)) continue;
      // Расстояние до края кружка; при равенстве выигрывает ближний к центру.
      const c = Math.hypot(v.x - px, v.y - py);
      const d = Math.max(0, c - v.z) + c * 0.05;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0) return null;
    return best === PLAYER ? PLAYER_ID : ((this.roster[best] as RosterItem).id);
  }

  private readonly scratch = new Vector3();

  /** Экранные px внутри холста; z — радиус кружка в px. */
  private toScreen(i: number, out: Vector3): boolean {
    const b = this.b;
    const e = this.vp.elements;
    const x = b.x[i] as number;
    const y = b.y[i] as number;
    const z = b.z[i] as number;
    const w = e[3]! * x + e[7]! * y + e[11]! * z + e[15]!;
    if (w <= 0.01) return false;
    out.set(
      (((e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) / w) * 0.5 + 0.5) * this.rig.width,
      (0.5 - ((e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) / w) * 0.5) * this.rig.height,
      ((b.size[i] as number) * this.rig.focal) / w,
    );
    return true;
  }

  /** Координаты в окне (как у MouseEvent.clientX/Y). */
  project(id: number): { x: number; y: number } | null {
    const s = this.slotOf(id);
    if (s < 0 || !this.toScreen(s, this.scratch)) return null;
    const rect = this.canvas.getBoundingClientRect();
    return { x: this.scratch.x + rect.left, y: this.scratch.y + rect.top };
  }

  // ---------- кадр ----------

  setInsets(i: { top: number; right: number; bottom: number; left: number }): void {
    this.rig.setInsets(i);
  }

  setQuality(q: Quality | 'auto'): void {
    this.governor.set(q);
    this.resize();
  }

  stats(): SceneStats {
    return {
      fps: Math.round(this.governor.fps * 10) / 10,
      quality: (TIERS[this.governor.tier] ?? TIERS[0]!).quality,
      drawCalls: this.renderer.info.render.calls,
    };
  }

  private resize(): void {
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, (TIERS[this.governor.tier] ?? TIERS[0]!).maxDpr);
    if (w !== this.rig.width || h !== this.rig.height) this.rig.resize(w, h);
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.moteGeo.instanceCount = this.calm ? 0 : (TIERS[this.governor.tier] ?? TIERS[0]!).motes;
    (this.u.uView as IUniform<Vector2>).value.set(w, h);
    this.u.uFocal!.value = this.rig.focal;
    if (this.raf === 0 && this.born && !this.lost) this.renderFrame(0);
  }

  private readonly onLost = (e: Event): void => {
    e.preventDefault();
    this.lost = true;
  };

  private readonly onRestored = (): void => {
    // Буферы и текстуры three.js загрузит заново сам.
    this.lost = false;
    this.resize();
  };

  start(): void {
    if (this.raf !== 0) return;
    this.lastFrame = 0;
    const loop = (t: number): void => {
      this.raf = requestAnimationFrame(loop);
      const dt = this.lastFrame === 0 ? 1 / 60 : (t - this.lastFrame) / 1000;
      this.lastFrame = t;
      if (this.lost) return;
      if (this.governor.sample(dt)) this.resize();
      // Монитор мог смениться (другой devicePixelRatio) без изменения размера холста.
      else if (Math.min(window.devicePixelRatio || 1, TIERS[this.governor.tier]!.maxDpr) !== this.dpr) this.resize();
      this.renderFrame(Math.min(0.1, dt));
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  dispose(): void {
    this.stop();
    this.resizer.disconnect();
    this.rig.dispose();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.labels.dispose();
    for (const d of this.disposables) d.dispose();
    this.pickers.length = 0;
    this.renderer.dispose();
    // Без этого браузер держит контекст до сборки мусора, а их число ограничено.
    this.renderer.forceContextLoss();
  }

  /** Один кадр. Вызывается циклом; наружу открыт для замеров. */
  renderFrame(dt: number): void {
    this.clock += dt;
    // Остановка торгов замораживает всё, что движется: дуги повисают в воздухе.
    this.time += dt * (1 - 0.97 * this.fx.on('halt'));
    this.move(dt);
    const w = this.star.whale;
    this.fx.step(dt, w < 0 ? 0 : this.b.x[w]!, w < 0 ? 0 : this.b.z[w]!);
    const { rig, u } = this;
    rig.update(dt, this.time, this.stress, this.running);
    const cam = rig.camera;
    this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    (u.uVP as IUniform<Matrix4>).value.copy(this.vp);
    (u.uEye as IUniform<Vector3>).value.copy(cam.position);
    u.uRange!.value = rig.range;
    u.uTime!.value = this.time % 600;
    u.uStress!.value = this.stress;
    u.uPriceRet!.value = this.priceRet;
    u.uRipple!.value = this.ripple;
    this.air();
    const e = this.vp.elements;
    (u.uCenter as IUniform<Vector2>).value.set(e[12]! / e[15]!, e[13]! / e[15]!);
    const px = rig.pxPerUnit * R_OUT;
    (u.uPool as IUniform<Vector2>).value.set((px * 2.3) / rig.width, (px * 1.5) / rig.height);

    this.placeBeads(dt);
    this.drawBeads();
    this.drawLines();
    this.drawArcs(dt);
    this.drawBook(dt);
    this.labels.update(e, rig.width, rig.height, dt, this.dim, rig.range, rig.freeLeft, rig.freeRight);
    this.renderer.render(this.scene, cam);
  }

  /** Погода и события → числа для шейдеров. */
  private air(): void {
    const { fx, u, pal } = this;
    const v4 = (name: string): Vector4 => (u[name] as IUniform<Vector4>).value;
    const tense = fx.weather(1);
    const storm = fx.weather(2);
    const joy = fx.weather(3);
    const p = 0.55 + 0.45 * fx.power;
    const halt = fx.on('halt');
    const s = this.stress;
    // Свет под циферблатом. На бумаге он вычитается: буря ложится серой тенью.
    let r: number;
    let g: number;
    let b: number;
    if (pal.light) {
      r = 0.03 - 0.035 * tense - 0.05 * storm * p + 0.02 * joy * p - 0.05 * halt;
      g = 0.03 - 0.03 * tense - 0.095 * storm * p + 0.012 * joy * p - 0.02 * halt;
      b = 0.03 - 0.02 * tense - 0.11 * storm * p - 0.05 * joy * p;
    } else {
      r = 0.05 - 0.016 * tense + 0.034 * storm * p + 0.062 * joy * p - 0.03 * halt + 0.06 * s;
      g = 0.053 - 0.002 * tense - 0.012 * storm * p + 0.046 * joy * p - 0.006 * halt - 0.012 * s;
      b = 0.051 + 0.012 * tense - 0.022 * storm * p + 0.012 * joy * p + 0.03 * halt - 0.03 * s;
    }
    const greed = fx.on('greed');
    if (greed > 0) {
      const breath = greed * (this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 1.8)) * 0.03;
      r += breath;
      g += breath * 0.75;
    }
    (u.uGlow as IUniform<Vector3>).value.set(r, g, b);
    v4('uAir').set((pal.light ? 0.05 : 0.12) + 0.05 * tense + (pal.light ? 0.1 : 0.3) * storm * p, this.calm ? 0 : storm * p * 0.8, fx.on('full-moon'), pal.light ? 1 : 0);

    const waves = (u.uWave as IUniform<Vector4[]>).value;
    for (let i = 0; i < WAVES; i++) waves[i]!.fromArray(fx.waves, i * 4);
    v4('uBulge').set(fx.dome, fx.needle, (this.calm ? 0.3 : 0.6) * fx.on('full-moon'), fx.tide);
    const good = fx.on('good-news');
    const bad = fx.on('bad-news');
    v4('uSweep').set(fx.sweepAt % TAU, Math.max(good, bad), good >= bad ? 1 : -1, -(fx.drift % 1));
    this.set3('uSweepCol', good >= bad ? pal.up : pal.down);
    (u.uSpiral as IUniform<Vector2>).value.set(fx.on('pump-dump'), fx.spin);
    u.uMinor!.value = 0.05 + 0.14 * fx.on('inflation');
    u.uBreak!.value = fx.on('outage');
    u.uCold!.value = halt;
    u.uDry!.value = fx.on('drought');
    u.uHack!.value = fx.on('hackers');
    this.ink = fx.inkOf(pal);
    this.set3('uInk', this.ink);
    // Пыль: в бурю тлеет, в эйфорию теплеет.
    this.set3('uDust', mixRgb(mixRgb(this.ink, pal.ember, 0.6 * storm), pal.light ? [0.5, 0.36, 0.12] : [1, 0.88, 0.66], 0.7 * joy));
    (u.uPhase as IUniform<Vector3>).value.set(fx.swirl, fx.rise, fx.radial);
    (u.uFlowV as IUniform<Vector3>).value.fromArray(fx.moteV);
    (u.uMote as IUniform<Vector2>).value.set(fx.moteAlpha, fx.moteStreak);
    const beam = fx.on('aliens');
    if (this.beam) this.beam.visible = beam > 0.01;
    if (beam > 0.01) {
      const t = this.calm ? 0.6 : this.time * 0.28;
      v4('uBeam').set(Math.cos(t) * 4.6, Math.sin(t * 1.31) * 4.4, beam, 4.3 + (1 - beam) * 6);
    }
  }
  private ink: Rgb = [0.86, 0.83, 0.76];

  private get ripple(): number {
    return this.calm ? 0 : this.stress * 0.15;
  }

  /** Общие состояния: цена, обвал, приглушение. */
  private move(dt: number): void {
    const w = 4.2;
    const d = this.priceRet - this.priceRetTo;
    const tmp = (this.priceRetV + w * d) * dt;
    const e = Math.exp(-w * dt);
    this.priceRet = this.priceRetTo + (d + tmp) * e;
    this.priceRetV = (this.priceRetV - w * tmp) * e;
    this.stress += (this.stressTo - this.stress) * (1 - Math.exp(-dt * (this.stressTo > this.stress ? 2.4 : 0.8)));
    this.dim += ((this.selectedSlot >= -1 ? 0.45 : 1) - this.dim) * (1 - Math.exp(-dt * 6));
  }

  /** Высота мембраны: повторяет вершинный шейдер. */
  private surface(r: number): number {
    const share = clamp01((R_OUT - r) / (R_OUT - R_IN));
    let h = returnToHeight(share * this.priceRet);
    if (this.stress > 0.002 && !this.calm) {
      const k = clamp01((R_RIM - r) / (R_RIM - R_IN));
      h += this.ripple * Math.sin(r * 1.9 - (this.time % 600) * 5.2) * k * k * (3 - 2 * k);
    }
    return h;
  }

  private placeBeads(dt: number): void {
    const b = this.b;
    const wh = 4.2;
    const eh = Math.exp(-wh * dt);
    const ea = 1 - Math.exp(-dt * 2.6);
    const es = 1 - Math.exp(-dt * 3);
    const ec = 1 - Math.exp(-dt * 2.2);
    const eg = Math.exp(-dt * 3.2);
    const m = this.vp.elements;
    const total = this.count + (this.hasPlayer ? 1 : 0);
    const sel = this.selectedSlot;
    const selSector = this.labels.selectedSector;
    const { fx } = this;
    const panic = fx.on('panic');
    const meme = fx.on('meme');
    const hack = fx.on('hackers');
    const cat = fx.on('cat');
    const beam = fx.on('aliens');
    const debt = fx.on('bankruptcy');
    for (let k = 0; k < total; k++) {
      const i = k < this.count ? k : PLAYER;
      const size = b.size[i]! + (b.sizeTo[i]! - b.size[i]!) * es;
      b.size[i] = size;
      // Критически затухающая пружина: крупные счета тяжелее и движутся медленнее.
      const wr = 1.5 + 0.42 / (size + 0.12);
      const er = Math.exp(-wr * dt);
      const out = b.out[i]!;
      const goalR = b.rTo[i]! + b.pushR[i]!;
      const dr = b.r[i]! - goalR;
      const tr = (b.rV[i]! + wr * dr) * dt;
      b.r[i] = goalR + (dr + tr) * er;
      b.rV[i] = (b.rV[i]! - wr * tr) * er;
      const dh = b.h[i]! - b.hTo[i]!;
      const th = (b.hV[i]! + wh * dh) * dt;
      b.h[i] = b.hTo[i]! + (dh + th) * eh;
      b.hV[i] = (b.hV[i]! - wh * th) * eh;
      b.angle[i] = b.angle[i]! + (b.angleTo[i]! + b.pushA[i]! - b.angle[i]!) * ea;
      for (let c = i * 3; c < i * 3 + 3; c++) b.rgb[c] = b.rgb[c]! + (b.rgbTo[c]! - b.rgb[c]!) * ec;
      b.glow[i] = b.glow[i]! * eg;
      b.alarm[i] = b.alarm[i]! + (b.alarmTo[i]! - b.alarm[i]!) * es;
      b.grey[i] = b.grey[i]! + ((out === Out.No ? 0 : 1) - b.grey[i]!) * es;
      const lit = sel < -1 || i === sel || i === PLAYER ? 1 : i < CAP && this.layout.sectorOf[i] === selSector ? 0.85 : 0.34;
      b.alpha[i] = b.alpha[i]! + (b.alpha[i]! < 0 ? dt : (1 - b.alpha[i]!) * es);
      b.light[i] = b.light[i]! + (lit - b.light[i]!) * es;

      const r = b.r[i]!;
      let reach = 0;
      let a = b.angle[i]!;
      const lift = out === Out.No ? fx.lift(Math.cos(a) * r, Math.sin(a) * r, r, a) : 0;
      b.lift[i] = lift;
      let y = b.h[i]! + lift + (this.stress > 0.002 && out === Out.No ? this.surface(r) - this.flat(r) : 0);
      if (!this.calm) {
        // Едва заметное дыхание; под тревогой — дрожь.
        const f = this.time * (0.5 + (i % 7) * 0.07) + i * 2.4;
        const live = this.running ? 1 : 0.25;
        y += Math.sin(f) * 0.035 * live;
        a += Math.cos(f * 0.8) * 0.004 * live;
        if (b.alarm[i]! > 0.02 && this.running) y += Math.sin(this.time * 17 + i * 1.7) * (0.05 + 0.11 * panic) * b.alarm[i]!;
        if (meme > 0.01 && out === Out.No) {
          // Волна по трибунам стадиона: сектора подпрыгивают по очереди.
          const c = Math.max(0, Math.cos(a - this.time * 1.9));
          y += meme * 1.15 * c * c * c * c * c * c * c * c;
        }
        if (hack > 0.01 && b.alarm[i]! > 0.1) {
          // Взломанные прыгают рывками, как сбившаяся картинка.
          const q = Math.floor(this.time * 3 + i * 0.37) * 12.9898 + i * 78.233;
          y += (((Math.sin(q) * 43758.5) % 1) * 0.5) * hack * b.alarm[i]!;
          a += (((Math.sin(q + 1) * 43758.5) % 1) * 0.05) * hack * b.alarm[i]!;
        }
        if (cat > 0.01 && i === this.star.cat) {
          // Кот гуляет по клавишам: фонд мечется по всему циферблату.
          const t = this.time * 2.6;
          a += cat * (Math.sin(t) * 0.9 + Math.sin(t * 2.7) * 0.4);
          y += cat * (1.6 + Math.sin(t * 1.9) * 1.3);
          reach = cat * Math.sin(t * 1.4) * 2.2;
        }
      }
      // Разоряющийся фонд тонет под мембрану и сереет ещё до закрытия.
      if (debt > 0.01 && i === this.star.fund && out === Out.No) {
        y -= 3 * debt;
        b.grey[i] = Math.max(b.grey[i]!, 0.8 * debt);
      }
      if (beam > 0.01 && b.alarm[i]! > 0.02) y += beam * b.alarm[i]! * (2.1 + (i % 9) * 0.22);
      const rr = Math.max(1.4, r + reach);
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      b.x[i] = x;
      b.y[i] = y;
      b.z[i] = z;
      b.depth[i] = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    }
  }

  private flat(r: number): number {
    return returnToHeight(clamp01((R_OUT - r) / (R_OUT - R_IN)) * this.priceRet);
  }

  private drawBeads(): void {
    const { b, order } = this;
    const total = this.count + (this.hasPlayer ? 1 : 0);
    if (this.orderTotal !== total) {
      this.orderTotal = total;
      for (let k = 0; k < total; k++) order[k] = k < this.count ? k : PLAYER;
    }
    // От дальних к ближним. Порядок почти не меняется от кадра к кадру, поэтому вставками.
    for (let k = 1; k < total; k++) {
      const v = order[k]!;
      const d = b.depth[v]!;
      let j = k - 1;
      while (j >= 0 && b.depth[order[j]!]! < d) {
        order[j + 1] = order[j]!;
        j--;
      }
      order[j + 1] = v;
    }

    const p = this.beadPos.array as Float32Array;
    const t = this.beadTint.array as Float32Array;
    const s = this.beadState.array as Float32Array;
    // На мелком экране частицы чуть крупнее, иначе их не разглядеть.
    const { fx, ink } = this;
    const pale = fx.on('recession') * 0.65;
    const greed = this.calm ? 0.2 * fx.on('greed') : fx.on('greed') * (0.22 + 0.22 * Math.sin(this.time * 1.8));
    const cat = this.star.cat;
    const catOn = fx.on('cat');
    const boost = Math.min(1.45, Math.max(1, 25 / this.rig.pxPerUnit));
    for (let k = 0; k < total; k++) {
      const i = order[k]!;
      const o = k * 4;
      p[o] = b.x[i]!;
      p[o + 1] = b.y[i]!;
      p[o + 2] = b.z[i]!;
      p[o + 3] = Math.max(b.size[i]!, Math.min(0.32, b.size[i]! * boost)) * (1 + 0.16 * b.glow[i]! + (i === cat ? 0.5 * catOn : 0));
      const cr = b.rgb[i * 3]!;
      const cg = b.rgb[i * 3 + 1]!;
      const cb = b.rgb[i * 3 + 2]!;
      // Спящие и разорённые теряют цвет, рецессия вымывает его у всех, кроме игрока.
      const grey = i === PLAYER ? 0 : Math.max(b.grey[i]! * (b.out[i] === Out.Dormant ? 0.55 : 0.85), pale);
      const y = (cr * 0.3 + cg * 0.59 + cb * 0.11) * (1 - grey * 0.2);
      t[o] = cr + (y * ink[0] * 1.15 - cr) * grey;
      t[o + 1] = cg + (y * ink[1] * 1.15 - cg) * grey;
      t[o + 2] = cb + (y * ink[2] * 1.15 - cb) * grey;
      t[o + 3] = clamp01(b.alpha[i]!);
      s[o] = Math.min(1, b.glow[i]! + (b.out[i] === Out.No ? greed : 0));
      s[o + 1] = b.alarm[i]! * (this.calm ? 0.7 : 0.7 + 0.3 * Math.sin(this.time * 6 + i));
      s[o + 3] = b.light[i]! * (1 - b.grey[i]! * 0.5);
      s[o + 2] = (i === this.selectedSlot ? 1 : 0) + (i === PLAYER ? 2 : 0) + (i < CAP && b.boss[i] === 1 && this.lone(i) ? 4 : 0);
    }
    this.beadGeo.instanceCount = total;
    this.flush(this.beadPos, total);
    this.flush(this.beadTint, total);
    this.flush(this.beadState, total);
  }

  private flush(a: BufferAttribute, count: number): void {
    a.clearUpdateRanges();
    a.addUpdateRange(0, count * a.itemSize);
    a.needsUpdate = true;
  }

  private vertex(x: number, y: number, z: number, r: number, g: number, bl: number, a: number): void {
    const p = this.linePos.array as Float32Array;
    const c = this.lineCol.array as Float32Array;
    const i = this.lineCount++;
    p[i * 3] = x;
    p[i * 3 + 1] = y;
    p[i * 3 + 2] = z;
    c[i * 4] = r;
    c[i * 4 + 1] = g;
    c[i * 4 + 2] = bl;
    c[i * 4 + 3] = a;
  }

  private drawLines(): void {
    const b = this.b;
    this.lineCount = 0;
    // Ось — шкала доходности: риски на ±1, 5, 10 и 25 %.
    const [r0, g0, b0] = this.ink;
    const top = returnToHeight(0.25);
    this.vertex(0, -top, 0, r0, g0, b0, 0.3);
    this.vertex(0, top, 0, r0, g0, b0, 0.3);
    const rx = -Math.sin(this.rig.azimuth);
    const rz = Math.cos(this.rig.azimuth);
    for (const m of AXIS_MARKS) {
      const y = returnToHeight(m);
      const l = Math.abs(m) === 0.1 || Math.abs(m) === 0.25 ? 0.34 : 0.17;
      this.vertex(-rx * l, y, -rz * l, r0, g0, b0, 0.4);
      this.vertex(rx * l, y, rz * l, r0, g0, b0, 0.4);
    }
    const total = this.count + (this.hasPlayer ? 1 : 0);
    for (let k = 0; k < total; k++) {
      const i = k < this.count ? k : PLAYER;
      const cr = b.rgb[i * 3]!;
      const cg = b.rgb[i * 3 + 1]!;
      const cb = b.rgb[i * 3 + 2]!;
      const vis = clamp01(b.alpha[i]!) * b.light[i]!;
      if (b.out[i] === Out.Dormant) continue;
      const strong = i === this.selectedSlot || i === PLAYER;
      const y = b.y[i]!;
      const base = this.surface(b.r[i]!) + b.lift[i]!;
      // Ножка до мембраны: сколько бот выиграл или проиграл относительно «просто держать».
      const a = (strong ? 0.95 : 0.5) * vis * (1 - b.grey[i]!);
      this.vertex(b.x[i]!, y, b.z[i]!, cr, cg, cb, a);
      this.vertex(b.x[i]!, base, b.z[i]!, cr, cg, cb, a * 0.35);
      // Риска на ободе: одна на участника, длина — капитал, вспыхивает на сделке.
      const at = i === PLAYER ? this.layout.playerAngle : this.layout.angle[i]!;
      const c = Math.cos(at);
      const s = Math.sin(at);
      const q = R_RIM - 0.22;
      const len = 0.1 + 0.8 * b.size[i]!;
      const ta = Math.min(1, (strong ? 0.95 : 0.42) + b.glow[i]! * 0.6) * (0.35 + 0.65 * vis);
      this.vertex(c * q, 0, s * q, cr, cg, cb, ta);
      this.vertex(c * (q + len), 0, s * (q + len), cr, cg, cb, ta);
    }
    this.drawSigns();
    this.lineGeo.setDrawRange(0, this.lineCount);
    this.flush(this.linePos, this.lineCount);
    this.flush(this.lineCol, this.lineCount);
  }

  private segment(ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: Rgb, a: number, end = a): void {
    this.vertex(ax, ay, az, c[0], c[1], c[2], a);
    this.vertex(bx, by, bz, c[0], c[1], c[2], end);
  }

  private circle(r: number, y: number, c: Rgb, a: number): void {
    for (let i = 0; i < 48; i++) {
      const p = (i / 48) * TAU;
      const q = ((i + 1) / 48) * TAU;
      this.segment(Math.cos(p) * r, y, Math.sin(p) * r, Math.cos(q) * r, y, Math.sin(q) * r, c, a);
    }
  }

  /** Знаки событий, собранные из линий. Не больше EXTRA_LINES вершин. */
  private drawSigns(): void {
    const { fx, b, pal } = this;
    const mid = returnToHeight(this.priceRet);
    const tax = fx.on('tax');
    if (tax > 0.01) {
      // Налог: ограда вокруг рынка, каждая сделка проходит через неё.
      const top = 0.95 * tax;
      this.circle(2.15, mid + top, pal.ember, 0.75 * tax);
      this.circle(2.15, mid - top, pal.ember, 0.4 * tax);
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU;
        const x = Math.cos(a) * 2.15;
        const z = Math.sin(a) * 2.15;
        this.segment(x, mid - top, z, x, mid + top, z, pal.ember, 0.3 * tax, 0.6 * tax);
      }
    }
    const band = fx.on('narrow-band');
    if (band > 0.01) {
      // Узкий коридор: две плиты сжимают цену сверху и снизу.
      for (const s of [-1, 1] as const) {
        const y = mid + s * (0.42 + (1 - band) * 2.6);
        this.circle(1.9, y, this.ink, 0.85 * band);
        this.circle(1.2, y, this.ink, 0.4 * band);
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * TAU;
          this.segment(Math.cos(a) * 1.9, y, Math.sin(a) * 1.9, Math.cos(a) * 0.2, y, Math.sin(a) * 0.2, this.ink, 0.4 * band, 0.1 * band);
        }
      }
    }
    const pact = fx.on('collusion');
    if (pact > 0.01) {
      // Сговор: маркет-мейкеры связаны нитями, по которым пробегает сигнал.
      const c = mixRgb(pal.ink, pal.down, 0.45);
      let first = -1;
      let prev = -1;
      let n = 0;
      for (let i = 0; i < this.count && n < 34; i++) {
        if (this.roster[i]?.strategyId !== 'maker') continue;
        const pulse = this.calm ? 0.5 : 0.35 + 0.35 * Math.sin(this.time * 2.4 - n * 0.7);
        if (prev >= 0) this.segment(b.x[prev]!, b.y[prev]!, b.z[prev]!, b.x[i]!, b.y[i]!, b.z[i]!, c, pact * (0.35 + pulse));
        else first = i;
        this.segment(b.x[i]!, b.y[i]!, b.z[i]!, 0, mid, 0, c, pact * 0.4 * (0.4 + pulse), pact * 0.05);
        prev = i;
        n++;
      }
      if (n > 2) this.segment(b.x[prev]!, b.y[prev]!, b.z[prev]!, b.x[first]!, b.y[first]!, b.z[first]!, c, pact * 0.5);
    }
    const seer = this.star.prophet;
    const faith = fx.on('prophet');
    if (faith > 0.01 && seer >= 0) {
      // Пророк: столб над ним и нити к тем, кто поверил.
      const x = b.x[seer]!;
      const y = b.y[seer]!;
      const z = b.z[seer]!;
      const top = y + 3.2 * faith;
      this.segment(x, y, z, x, top, z, pal.ink, 0.95 * faith, 0.15);
      for (let k = 0; k < 3; k++) {
        const r = 0.3 + 0.22 * k + (this.calm ? 0 : 0.05 * Math.sin(this.time * 1.6 + k));
        for (let i = 0; i < 20; i++) {
          const p = (i / 20) * TAU;
          const q = ((i + 1) / 20) * TAU;
          this.segment(x + Math.cos(p) * r, top - k * 0.5, z + Math.sin(p) * r, x + Math.cos(q) * r, top - k * 0.5, z + Math.sin(q) * r, pal.ink, (0.8 - 0.2 * k) * faith);
        }
      }
      let n = 0;
      for (let i = 0; i < this.count && n < 60; i++) {
        if (b.alarm[i]! < 0.05 || i === seer) continue;
        this.segment(x, top, z, b.x[i]!, b.y[i]!, b.z[i]!, pal.ink, 0.3 * faith * b.alarm[i]!, 0.05);
        n++;
      }
    }
    const debt = fx.on('bankruptcy');
    if (debt > 0.01 && this.star.fund >= 0) {
      // Банкрот отмечен отвесом: видно, куда он падает.
      const i = this.star.fund;
      this.segment(b.x[i]!, 5.2, b.z[i]!, b.x[i]!, -3.4, b.z[i]!, pal.ember, 0.75 * debt, 0.1);
    }
  }

  private endpoint(out: Float32Array, col: Float32Array, k: number, slot: number, y: number): void {
    const b = this.b;
    const o = k * 3;
    if (slot < 0) {
      out[o] = 0;
      out[o + 1] = y;
      out[o + 2] = 0;
      col[o] = this.ink[0];
      col[o + 1] = this.ink[1];
      col[o + 2] = this.ink[2];
      return;
    }
    out[o] = b.x[slot]!;
    out[o + 1] = b.y[slot]!;
    out[o + 2] = b.z[slot]!;
    col[o] = b.rgb[slot * 3]!;
    col[o + 1] = b.rgb[slot * 3 + 1]!;
    col[o + 2] = b.rgb[slot * 3 + 2]!;
  }

  private drawArcs(dt: number): void {
    const a = this.arcs;
    const from = this.arcFrom.array as Float32Array;
    const to = this.arcTo.array as Float32Array;
    const ctrl = this.arcCtrl.array as Float32Array;
    const cf = this.arcColFrom.array as Float32Array;
    const ct = this.arcColTo.array as Float32Array;
    const fx = this.arcFx.array as Float32Array;
    const py = returnToHeight(this.priceRet);
    let k = 0;
    for (let i = 0; i < MAX_ARCS; i++) {
      const dur = a.duration[i]!;
      if (dur === 0) continue;
      const t = (this.time - a.start[i]!) / dur;
      if (t >= 1) {
        a.duration[i] = 0;
        continue;
      }
      if (t < 0) continue;
      const w = a.weight[i]!;
      const own = a.own[i] === 1;
      if (t <= dt / dur) this.spark(a.from[i]!, 0.35 + 0.5 * w);
      if (t > 0.72 && a.arrived[i] === 0) {
        a.arrived[i] = 1;
        this.spark(a.to[i]!, 0.35 + 0.5 * w);
      }
      this.endpoint(from, cf, k, a.from[i]!, py);
      this.endpoint(to, ct, k, a.to[i]!, py);
      // Каждая сделка проходит рядом с осью, то есть через рынок.
      // Агрессивная покупка выгибает дугу вверх, агрессивная продажа — вниз.
      const o = k * 3;
      const bow = a.side[i]! * (1.5 + 0.9 * w);
      ctrl[o] = (from[o]! + to[o]!) * 0.5 * 0.3;
      ctrl[o + 1] = py * 0.6 + (from[o + 1]! + to[o + 1]!) * 0.2 + bow;
      ctrl[o + 2] = (from[o + 2]! + to[o + 2]!) * 0.5 * 0.3;
      const q = k * 4;
      fx[q] = t;
      fx[q + 1] = own ? 1.6 : 0.55 + 1.15 * w;
      fx[q + 2] = own ? 1 : (0.34 + 0.6 * w) * (0.4 + 0.6 * this.dim);
      fx[q + 3] = this.calm ? 1 : 0;
      k++;
    }
    this.arcGeo.instanceCount = k;
    if (k === 0) return;
    this.flush(this.arcFrom, k);
    this.flush(this.arcTo, k);
    this.flush(this.arcCtrl, k);
    this.flush(this.arcColFrom, k);
    this.flush(this.arcColTo, k);
    this.flush(this.arcFx, k);
  }

  private drawBook(dt: number): void {
    const e = 1 - Math.exp(-dt * 7);
    this.gap += (this.gapTo - this.gap) * e;
    const mid = returnToHeight(this.priceRet);
    const v = this.bookLevel.array as Float32Array;
    const thin = 1 - 0.55 * this.fx.on('drought');
    for (let s = 0; s < 2; s++) {
      this.bookFlash[s] = this.bookFlash[s]! * Math.exp(-dt * 5);
      for (let i = 0; i < BOOK; i++) {
        const k = s * BOOK + i;
        this.bookNow[k] = this.bookNow[k]! + (this.bookTo[k]! - this.bookNow[k]!) * e;
        const o = k * 4;
        const dir = s === 0 ? -1 : 1;
        v[o] = mid + dir * (this.gap / 2 + 0.05 + i * 0.115);
        v[o + 1] = this.bookNow[k]! > 0.03 ? this.bookNow[k]! * thin : 0;
        v[o + 2] = dir;
        v[o + 3] = i === 0 ? this.bookFlash[s]! : 0;
      }
    }
    this.bookLevel.needsUpdate = true;
  }
}
