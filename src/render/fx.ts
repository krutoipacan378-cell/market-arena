import { EVENTS, eventSpec, type EventId } from '../sim/events/catalog';
import type { ActiveEvent, FrameMsg, Weather } from '../worker/protocol';
import type { Palette, Rgb } from './colors';
import { mixRgb } from './colors';
import { R_IN, R_RIM } from './layout';

export const WAVES = 4;
const INDEX = new Map(EVENTS.map((e, i) => [e.id, i]));
const KINDS = ['calm', 'tense', 'storm', 'euphoria'] as const;
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Пузырь лопается на этой доле своей длительности (см. engine.ts), дальше идёт спад. */
const BUBBLE_POP = 0.72;
/** А памп переходит в слив на этой. */
const PUMP_TURN = 0.52;

/**
 * Что сейчас происходит с рынком в картинке: сила каждого события и погода, сглаженные во времени.
 * Здесь только числа; сами приёмы рисуют сцена и шейдеры.
 */
export class Fx {
  private readonly level = new Float32Array(EVENTS.length);
  private readonly goal = new Float32Array(EVENTS.length);
  /** Ход события 0…1 по рыночному времени. */
  private readonly progress = new Float32Array(EVENTS.length);
  /** Веса погоды: calm, tense, storm, euphoria. */
  private readonly sky = new Float32Array([1, 0, 0, 0]);
  private readonly skyTo = new Float32Array([1, 0, 0, 0]);
  power = 0;
  private powerTo = 0;

  /** Волны по мембране: x, z источника, радиус, высота гребня. */
  readonly waves = new Float32Array(WAVES * 4);
  private readonly waveV = new Float32Array(WAVES);
  private readonly waveA = new Float32Array(WAVES);
  private readonly waveOn = new Uint8Array(WAVES);
  private nextRate = 0;
  private nextWhale = 0;
  private nextAid = 0;
  private popped = true;

  /** Фазы пылинок: вращение, подъём, движение к краю. */
  swirl = 0;
  rise = 0;
  radial = 0;
  readonly moteV = new Float32Array(3);
  moteAlpha = 0;
  moteStreak = 0;
  /** Купол пузыря и игла флеш-крэша. */
  dome = 0;
  needle = 0;
  tide = 0;
  drift = 0;
  sweepAt = 0;
  spin = 0;

  constructor(private readonly calm: boolean) {}

  /** Сила события сейчас, 0…1. */
  on(id: EventId): number {
    return this.level[INDEX.get(id) as number] as number;
  }

  weather(k: 0 | 1 | 2 | 3): number {
    return this.sky[k] as number;
  }

  reset(): void {
    this.goal.fill(0);
    this.level.fill(0);
    this.waveOn.fill(0);
    this.waves.fill(0);
    this.popped = true;
  }

  frame(f: FrameMsg): void {
    this.goal.fill(0);
    const active: readonly ActiveEvent[] = f.events ?? [];
    for (const e of active) {
      const i = INDEX.get(e.id);
      if (i === undefined) continue;
      this.goal[i] = Math.max(this.goal[i] as number, 0.35 + 0.65 * clamp01(e.power));
      this.progress[i] = clamp01((f.now - e.startedAt) / Math.max(1, e.until - e.startedAt));
    }
    if (f.halted) this.goal[INDEX.get('halt') as number] = 1;
    const w: Weather = f.weather ?? { kind: 'calm', level: 0 };
    KINDS.forEach((k, i) => (this.skyTo[i] = k === w.kind ? 1 : 0));
    this.powerTo = clamp01(w.level);
  }

  /** Пустить волну: speed > 0 бежит от источника, < 0 сходится к нему. */
  wave(x: number, z: number, height: number, speed: number, from = 0): void {
    if (this.calm) return;
    let k = 0;
    for (let i = 0; i < WAVES; i++) {
      if (!this.waveOn[i]) {
        k = i;
        break;
      }
      if (Math.abs(this.waves[i * 4 + 3] as number) < Math.abs(this.waves[k * 4 + 3] as number)) k = i;
    }
    this.waveOn[k] = 1;
    this.waveV[k] = speed;
    this.waveA[k] = height;
    this.waves[k * 4] = x;
    this.waves[k * 4 + 1] = z;
    this.waves[k * 4 + 2] = from;
    this.waves[k * 4 + 3] = 0;
  }

  /** whaleX, whaleZ — где сейчас кит, от него расходятся волны. */
  step(dt: number, whaleX: number, whaleZ: number): void {
    for (let i = 0; i < this.level.length; i++) {
      const to = this.goal[i] as number;
      const v = this.level[i] as number;
      this.level[i] = to === 0 && v < 0.004 ? 0 : v + (to - v) * (1 - Math.exp(-dt * (to > v ? 2.2 : 1.5)));
    }
    // Погода меняется примерно за три секунды.
    const k = 1 - Math.exp(-dt * 1.1);
    for (let i = 0; i < 4; i++) this.sky[i] = (this.sky[i] as number) + ((this.skyTo[i] as number) - (this.sky[i] as number)) * k;
    this.power += (this.powerTo - this.power) * k;

    const flow = this.calm ? 0 : 1 - 0.97 * this.on('halt');
    const t = dt * flow;
    this.waveStep(t, whaleX, whaleZ);

    const bubble = INDEX.get('bubble') as number;
    const up = (this.progress[bubble] as number) < BUBBLE_POP ? (this.level[bubble] as number) * (0.35 + 0.65 * Math.min(1, (this.progress[bubble] as number) / BUBBLE_POP)) : 0;
    if (up > 0.1) this.popped = false;
    else if (!this.popped && (this.progress[bubble] as number) >= BUBBLE_POP) {
      this.popped = true;
      this.wave(0, 0, 1.1, 7, 1);
    }
    this.dome += (up * 2.1 - this.dome) * (1 - Math.exp(-dt * (up * 2.1 > this.dome ? 1.4 : 5)));
    this.needle += (this.on('flash-crash') * 2.8 - this.needle) * (1 - Math.exp(-dt * 4));
    this.tide += t * 0.7;
    this.drift += t * 0.55 * this.on('inflation');
    this.sweepAt += t * 1.5 * (this.on('good-news') >= this.on('bad-news') ? 1 : -1);
    this.spin += t * 0.5 * ((this.progress[INDEX.get('pump-dump') as number] as number) < PUMP_TURN ? 1 : -1.8);

    // Пылинки: погода задаёт общий ветер, события тянут его в свою сторону.
    const [, tense, storm, joy] = this.sky as unknown as [number, number, number, number];
    const calm = this.sky[0] as number;
    const p = this.power;
    const v = this.moteV;
    v[0] = calm * 0.012 + tense * (0.06 + 0.05 * p) + storm * (0.3 + 0.35 * p) + joy * 0.03 + 0.25 * this.on('pump-dump') + 0.12 * this.on('full-moon');
    v[1] = calm * 0.005 - storm * 0.035 + joy * (0.05 + 0.05 * p) - 0.07 * this.on('recession') - 0.12 * this.on('stimulus') + 0.16 * this.on('aliens');
    v[2] = storm * 0.02 - 0.1 * this.on('newbies') - 0.07 * this.on('greed') + 0.12 * this.on('panic');
    this.swirl += v[0] * t;
    this.rise += v[1] * t;
    this.radial += v[2] * t;
    v[0] *= flow;
    v[1] *= flow;
    v[2] *= flow;
    const stirred = Math.max(this.on('newbies'), this.on('greed'), this.on('stimulus'), this.on('recession'), this.on('pump-dump'), this.on('aliens') * 0.8);
    this.moteAlpha = Math.min(0.95, calm * 0.24 + tense * 0.5 + storm * (0.45 + 0.25 * p) + joy * (0.65 + 0.3 * p) + stirred * 0.25);
    this.moteStreak = storm * 0.16 + tense * 0.1 + 0.12 * stirred;
  }

  private waveStep(t: number, wx: number, wz: number): void {
    this.nextRate -= t;
    this.nextWhale -= t;
    this.nextAid -= t;
    const raise = this.on('rate-up');
    const cut = this.on('rate-down');
    if (this.nextRate <= 0 && Math.max(raise, cut) > 0.1) {
      this.nextRate = 3;
      // Дорогие деньги расходятся от центра провалом, дешёвые стекаются гребнем.
      if (raise >= cut) this.wave(0, 0, -0.55 * raise, 3.2, 1.5);
      else this.wave(0, 0, 0.55 * cut, -3.2, R_RIM + 1);
    }
    const whale = Math.max(this.on('whale-buy'), this.on('whale-sell'));
    if (this.nextWhale <= 0 && whale > 0.1) {
      this.nextWhale = 2.6;
      this.wave(wx, wz, (this.on('whale-buy') >= this.on('whale-sell') ? 1 : -1) * 0.95 * whale, 4.4);
    }
    if (this.nextAid <= 0 && this.on('stimulus') > 0.1) {
      this.nextAid = 1.5;
      this.wave(0, 0, 0.32 * this.on('stimulus'), -5.5, R_RIM + 0.5);
    }
    for (let i = 0; i < WAVES; i++) {
      if (!this.waveOn[i]) continue;
      const o = i * 4;
      const v = this.waveV[i] as number;
      const r = (this.waves[o + 2] as number) + v * t;
      this.waves[o + 2] = r;
      const far = v > 0 ? 1 - r / 17 : clamp01(r / 3) * clamp01((R_RIM + 1.2 - r) / 1.5);
      this.waves[o + 3] = (this.waveA[i] as number) * clamp01(far) * (v > 0 ? clamp01(r / 1.2) : 1);
      if ((v > 0 && r > 17) || (v < 0 && r < 0.2)) {
        this.waveOn[i] = 0;
        this.waves[o + 3] = 0;
      }
    }
  }

  /** Насколько мембрана поднята в точке сверх цены. Повторяет FX_GLSL. */
  lift(x: number, z: number, r: number, a: number): number {
    let h = 0;
    for (let i = 0; i < WAVES; i++) {
      const o = i * 4;
      const amp = this.waves[o + 3] as number;
      if (amp === 0) continue;
      const dx = x - (this.waves[o] as number);
      const dz = z - (this.waves[o + 1] as number);
      const d = (Math.sqrt(dx * dx + dz * dz) - (this.waves[o + 2] as number)) / 0.85;
      if (d < 3 && d > -3) h += amp * Math.exp(-d * d);
    }
    const q = Math.min(1, r / R_RIM);
    if (this.dome > 0.002) h += this.dome * (1 - q * q);
    if (this.needle > 0.002) h -= this.needle * Math.exp(-(r - R_IN) * 1.5);
    const tide = this.on('full-moon');
    if (tide > 0.002) h += (this.calm ? 0.3 : 0.6) * tide * q * q * Math.cos(a - this.tide);
    return h;
  }

  /** Цвет линий циферблата: события подмешивают свой оттенок. */
  inkOf(pal: Palette): Rgb {
    let c = pal.ink;
    c = mixRgb(c, pal.light ? [0.32, 0.45, 0.58] : [0.52, 0.68, 0.82], this.on('halt') * 0.85);
    c = mixRgb(c, pal.dim, this.on('recession') * 0.6);
    c = mixRgb(c, pal.up, Math.max(this.on('stimulus'), this.on('rate-down')) * 0.4);
    c = mixRgb(c, pal.down, Math.max(this.on('rate-up') * 0.4, this.on('panic') * 0.7, this.on('hackers') * 0.4));
    return c;
  }
}

/** Та же добавка к высоте, что Fx.lift, для вершинного шейдера. */
export const FX_GLSL = /* glsl */ `
  uniform vec4 uWave[${WAVES}];
  uniform vec4 uBulge;    // купол, игла, прилив, фаза прилива
  float fxLift(vec2 p, float r, float a) {
    float h = 0.0;
    for (int i = 0; i < ${WAVES}; i++) {
      float d = (distance(p, uWave[i].xy) - uWave[i].z) / 0.85;
      h += uWave[i].w * exp(-d * d);
    }
    float q = min(1.0, r / ${R_RIM.toFixed(3)});
    h += uBulge.x * (1.0 - q * q) - uBulge.y * exp(-(r - ${R_IN.toFixed(3)}) * 1.5);
    return h + uBulge.z * q * q * cos(a - uBulge.w);
  }
`;

/** Как камера облетает рынок в крупном событии: поворот, наклон, приближение. */
export const FLIGHTS: Partial<Record<EventId, readonly [number, number, number]>> = {
  crash: [0.95, -0.2, 1.18],
  'flash-crash': [-0.8, -0.24, 1.2],
  bubble: [0.8, 0.3, 1.12],
  recession: [0.6, 0.32, 0.94],
  'pump-dump': [1.15, 0.12, 1.12],
  bankruptcy: [-0.95, -0.12, 1.22],
  hackers: [-0.6, 0.22, 1.14],
  halt: [0.5, 0.42, 1.08],
  aliens: [0.95, -0.28, 1],
};
export const isMajor = (id: EventId): boolean => {
  try {
    return eventSpec(id).major === true;
  } catch {
    return false;
  }
};

