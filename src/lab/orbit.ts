import { PerspectiveCamera, Vector3 } from 'three';
import { controls } from '../render/controls';

/** Откуда смотреть на диаграмму и какой объём вписать в экран. */
export interface View {
  readonly azimuth: number;
  readonly elevation: number;
  /** Полуразмеры того, что должно поместиться: радиус по горизонтали и половина высоты. */
  readonly radius: number;
  readonly half: number;
  /** Точка, вокруг которой вращаемся. */
  readonly at: readonly [number, number, number];
  /** Поля по бокам под подписи на широком экране, px. */
  readonly pad?: number;
}

const FOV = 28;
const MIN_EL = 0.06;
const MAX_EL = 1.5;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

interface Handlers {
  tap(x: number, y: number, touch: boolean): void;
  hover(x: number, y: number): void;
  leave(): void;
  /** Двойной клик или двойное касание. */
  reset(): void;
}

/** Орбита лаборатории: вращение, зум к центру, сдвиг правой кнопкой или двумя пальцами, инерция. */
export class Orbit {
  readonly camera = new PerspectiveCamera(FOV, 1, 0.5, 300);
  width = 1;
  height = 1;
  private view: View = { azimuth: 0.8, elevation: 0.5, radius: 10, half: 4, at: [0, 0, 0] };
  private az = 0;
  private el = 0.5;
  private azTo = 0;
  private elTo = 0.5;
  private zoom = 1;
  private zoomTo = 1;
  private readonly pan = new Vector3();
  private readonly panTo = new Vector3();
  private vAz = 0;
  private vEl = 0;
  private dirty = true;
  private readonly target = new Vector3();
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private readonly down = { x: 0, y: 0, at: 0, moved: false, button: 0 };
  private lastTap = { at: 0, x: 0, y: 0 };
  private movedAt = 0;
  private span = 0;
  private midX = 0;
  private midY = 0;
  private readonly off = new AbortController();
  calm = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly on: Handlers,
  ) {
    const o = { signal: this.off.signal };
    canvas.addEventListener('pointerdown', (e) => this.press(e), o);
    canvas.addEventListener('pointermove', (e) => this.move(e), o);
    canvas.addEventListener('pointerup', (e) => this.lift(e, true), o);
    canvas.addEventListener('pointercancel', (e) => this.lift(e, false), o);
    canvas.addEventListener('pointerleave', () => this.on.leave(), o);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    canvas.addEventListener('keydown', (e) => this.key(e), o);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
        this.scale(Math.exp(-clamp(px, -240, 240) * 0.0013 * controls.wheel));
      },
      { ...o, passive: false },
    );
  }

  dispose(): void {
    this.off.abort();
  }

  setView(v: View, enter: boolean): void {
    this.view = v;
    this.reset();
    if (enter && !this.calm) {
      this.az = v.azimuth - 0.42;
      this.el = clamp(this.elTo + 0.16, MIN_EL, MAX_EL);
      this.zoom = 0.86;
    } else this.snap();
  }

  /** Тот же объём, но другая высота: при смене данных камера не дёргается. */
  refit(v: View): void {
    this.view = v;
    this.dirty = true;
  }

  reset(): void {
    // Возвращаемся кратчайшим путём, а не раскручиваемся назад на несколько оборотов.
    const turn = Math.PI * 2;
    this.azTo = this.view.azimuth + Math.round((this.az - this.view.azimuth) / turn) * turn;
    this.elTo = this.restEl();
    this.zoomTo = 1;
    this.panTo.set(0, 0, 0);
    this.vAz = this.vEl = 0;
    if (this.calm) this.snap();
    this.dirty = true;
  }

  /** На высоком узком экране смотрим круче сверху: модель занимает место, а не полоску. */
  private restEl(): number {
    return this.view.elevation + clamp(1.05 - this.width / this.height, 0, 0.55) * 0.75;
  }

  private snap(): void {
    this.az = this.azTo;
    this.el = this.elTo;
    this.zoom = this.zoomTo;
    this.pan.copy(this.panTo);
    this.dirty = true;
  }

  resize(w: number, h: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.camera.aspect = this.width / this.height;
    this.dirty = true;
  }

  private scale(k: number): void {
    this.zoomTo = clamp(this.zoomTo * k, 0.55, 6);
    this.dirty = true;
  }

  private turn(dx: number, dy: number): void {
    this.azTo += dx;
    this.elTo = clamp(this.elTo + dy, MIN_EL, MAX_EL);
    this.dirty = true;
  }

  private shift(dx: number, dy: number): void {
    const k = this.distance() / this.focal();
    const c = this.camera.matrixWorld.elements;
    const lim = this.view.radius * 0.9;
    this.panTo.x = clamp(this.panTo.x - (c[0]! * dx - c[4]! * dy) * k, -lim, lim);
    this.panTo.y = clamp(this.panTo.y - (c[1]! * dx - c[5]! * dy) * k, -this.view.half, this.view.half * 1.5);
    this.panTo.z = clamp(this.panTo.z - (c[2]! * dx - c[6]! * dy) * k, -lim, lim);
    this.dirty = true;
  }

  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const s = 0.12;
    if (e.key === 'ArrowLeft') this.turn(s, 0);
    else if (e.key === 'ArrowRight') this.turn(-s, 0);
    else if (e.key === 'ArrowUp') this.turn(0, s);
    else if (e.key === 'ArrowDown') this.turn(0, -s);
    else if (e.key === '+' || e.key === '=') this.scale(1.15);
    else if (e.key === '-') this.scale(1 / 1.15);
    else if (e.key === 'Home') this.on.reset();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private measure(): void {
    let n = 0;
    let x = 0;
    let y = 0;
    let ax = 0;
    let ay = 0;
    for (const p of this.pointers.values()) {
      if (n === 0) [ax, ay] = [p.x, p.y];
      else if (n === 1) this.span = Math.hypot(p.x - ax, p.y - ay);
      x += p.x;
      y += p.y;
      n++;
    }
    this.midX = x / n;
    this.midY = y / n;
  }

  private press(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button === 1) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) Object.assign(this.down, { x: e.clientX, y: e.clientY, at: e.timeStamp, moved: false, button: e.button });
    else {
      this.down.moved = true;
      this.measure();
    }
    this.vAz = this.vEl = 0;
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') this.on.hover(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pointers.size > 1) {
      const { span, midX, midY } = this;
      this.measure();
      if (span > 0 && this.span > 0) this.scale(this.span / span);
      this.shift(this.midX - midX, this.midY - midY);
      return;
    }
    if (!this.down.moved && Math.hypot(p.x - this.down.x, p.y - this.down.y) < 6) return;
    if (!this.down.moved) this.on.leave();
    this.down.moved = true;
    if (this.down.button === 2) {
      this.shift(dx, dy);
      return;
    }
    const k = 0.0052 * controls.turn;
    // Модель идёт за рукой, поэтому камера едет навстречу.
    this.turn(-dx * k, dy * k);
    const dt = clamp((e.timeStamp - this.movedAt) / 1000, 1 / 120, 0.1);
    this.movedAt = e.timeStamp;
    this.vAz = clamp(this.vAz * 0.6 + ((-dx * k) / dt) * 0.4, -3, 3);
    this.vEl = clamp(this.vEl * 0.6 + ((dy * k) / dt) * 0.4, -1, 1);
  }

  private lift(e: PointerEvent, ok: boolean): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (this.calm || e.timeStamp - this.movedAt > 90) this.vAz = this.vEl = 0;
    if (!ok || this.down.moved || this.pointers.size > 0 || this.down.button === 2 || e.timeStamp - this.down.at > 600) return;
    const t = this.lastTap;
    if (e.timeStamp - t.at < 320 && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 24) {
      t.at = 0;
      this.on.reset();
      return;
    }
    this.lastTap = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    this.on.tap(e.clientX, e.clientY, e.pointerType !== 'mouse');
  }

  /** К какой грани обращена камера. */
  get front(): 1 | -1 {
    return Math.cos(this.az) >= 0 ? 1 : -1;
  }
  get right(): 1 | -1 {
    return Math.sin(this.az) >= 0 ? 1 : -1;
  }

  get dragging(): boolean {
    return this.pointers.size > 0;
  }

  private focal(): number {
    return this.height / 2 / Math.tan((FOV * Math.PI) / 360);
  }

  private distance(): number {
    const { radius: r, half } = this.view;
    const f = this.focal();
    // Поля под подписи осей.
    const w = Math.max(60, this.width / 2 - (this.width > 620 ? (this.view.pad ?? 64) : 12));
    const h = Math.max(60, this.height / 2 - (this.height > 420 ? 40 : 20));
    const el = this.restEl();
    const byW = (f * r) / w + r * 0.25;
    const byH = (f * (r * Math.sin(el) + half * Math.cos(el))) / h + r * Math.cos(el) * 0.4;
    return Math.max(byW, byH) / this.zoom;
  }

  /** Возвращает true, если камера сдвинулась. */
  update(dt: number): boolean {
    if (this.pointers.size === 0 && (Math.abs(this.vAz) > 0.002 || Math.abs(this.vEl) > 0.002)) {
      this.turn(this.vAz * dt, this.vEl * dt);
      const k = Math.exp(-dt * 3.6);
      this.vAz *= k;
      this.vEl *= k;
    }
    const gap =
      Math.abs(this.azTo - this.az) + Math.abs(this.elTo - this.el) + Math.abs(this.zoomTo - this.zoom) + this.pan.distanceTo(this.panTo) * 0.1;
    if (gap < 1e-4 && !this.dirty) return false;
    this.dirty = false;
    const k = this.calm ? 1 : 1 - Math.exp(-dt * (this.pointers.size > 0 ? 24 : 6.5));
    this.az += (this.azTo - this.az) * k;
    this.el += (this.elTo - this.el) * k;
    this.zoom += (this.zoomTo - this.zoom) * k;
    this.pan.lerp(this.panTo, k);
    const d = this.distance();
    const [x, y, z] = this.view.at;
    this.target.set(x, y, z).add(this.pan);
    const c = this.camera;
    c.position.set(
      this.target.x + Math.sin(this.az) * Math.cos(this.el) * d,
      this.target.y + Math.sin(this.el) * d,
      this.target.z + Math.cos(this.az) * Math.cos(this.el) * d,
    );
    c.lookAt(this.target);
    c.near = Math.max(0.2, d - this.view.radius * 3);
    c.far = d + this.view.radius * 5;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    return true;
  }
}
