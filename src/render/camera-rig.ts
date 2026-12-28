import { PerspectiveCamera, Vector3 } from 'three';
import { controls } from './controls';
import { R_RIM } from './layout';

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const FOV = 30;
const MIN_EL = 0.2;
const MAX_EL = 1.4;
const DRAG = 0.0052;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));

/** Орбитальная камера с инерцией. Сама вписывает циферблат в область, свободную от панелей. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(FOV, 1, 1, 400);
  width = 1;
  height = 1;
  /** Пикселей на единицу мира на расстоянии 1. */
  focal = 1;
  azimuth = Math.PI / 2;
  private elevation = 0.5;
  private baseElevation = 0.5;
  private userElevation = false;
  private vAz = 0;
  private vEl = 0;
  private zoom = 1;
  private zoomTarget = 1;
  private distance = 60;
  private readonly insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private readonly shown: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private fresh = true;
  private idle = 99;
  private drift = 0;
  private stress = 0;
  private readonly look = new Vector3(0, 0, 0);
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private downX = 0;
  private downY = 0;
  private downAt = 0;
  private moved = false;
  private movedAt = 0;
  private pinch = 0;
  /** Облёт: сколько прошло и сколько всего, с; 0 — камера не летит. */
  private flightAt = 0;
  private flightFor = 0;
  private flight: readonly [number, number, number] = [0, 0, 1];
  private readonly off: () => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly calm: boolean,
    private readonly onTap: (x: number, y: number, touch: boolean) => void,
    private readonly onHover: (x: number, y: number) => void,
  ) {
    canvas.style.touchAction = 'none';
    const down = (e: PointerEvent): void => this.down(e);
    const move = (e: PointerEvent): void => this.move(e);
    const up = (e: PointerEvent): void => this.up(e, true);
    const cancel = (e: PointerEvent): void => this.up(e, false);
    const wheel = (e: WheelEvent): void => {
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
      this.land();
      this.zoomBy(Math.exp(-clamp(px, -240, 240) * 0.0012 * controls.wheel));
      this.idle = 0;
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('wheel', wheel, { passive: false });
    this.off = () => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('wheel', wheel);
    };
  }

  dispose(): void {
    this.off();
  }

  setInsets(i: Insets): void {
    Object.assign(this.insets, i);
  }

  resize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.focal = h / 2 / Math.tan((FOV * Math.PI) / 360);
    this.camera.aspect = w / h;
    this.fresh = true;
  }

  /** Показать событие: плавно отлететь и вернуться туда же. Любое касание отдаёт камеру игроку. */
  fly(to: readonly [number, number, number], seconds: number): void {
    if (this.calm || this.flightFor > 0 || this.idle < 2.5 || this.pointers.size > 0) return;
    this.flight = to;
    this.flightAt = 0;
    this.flightFor = seconds;
  }

  get flying(): boolean {
    return this.flightFor > 0;
  }

  /** Доля отлёта 0…1…0 с нулевой скоростью на концах. */
  private get away(): number {
    return this.flightFor > 0 ? 0.5 - 0.5 * Math.cos((this.flightAt / this.flightFor) * Math.PI * 2) : 0;
  }

  /** Прервать облёт на месте: отклонение становится обычным положением камеры, рывка нет. */
  private land(): void {
    if (this.flightFor === 0) return;
    const k = this.away;
    this.azimuth += this.flight[0] * k;
    this.elevation = clamp(this.elevation + this.flight[1] * k, MIN_EL, MAX_EL);
    this.userElevation = true;
    this.zoom = this.zoomTarget = clamp(this.zoom * (1 + (this.flight[2] - 1) * k), 0.6, 3.2);
    this.flightFor = 0;
  }

  private zoomBy(k: number): void {
    this.zoomTarget = clamp(this.zoomTarget * k, 0.6, 3.2);
  }

  private spanOfPointers(): number {
    let first: { x: number; y: number } | null = null;
    for (const p of this.pointers.values()) {
      if (first) return Math.hypot(p.x - first.x, p.y - first.y);
      first = p;
    }
    return 0;
  }

  private down(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.land();
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.downX = e.clientX;
      this.downY = e.clientY;
      this.downAt = performance.now();
      this.moved = false;
    } else {
      this.moved = true;
      this.pinch = this.spanOfPointers();
    }
    this.vAz = this.vEl = 0;
    this.idle = 0;
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') this.onHover(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    this.idle = 0;
    if (this.pointers.size > 1) {
      const d = this.spanOfPointers();
      if (this.pinch > 0 && d > 0) this.zoomBy(d / this.pinch);
      this.pinch = d;
      return;
    }
    if (!this.moved && Math.hypot(p.x - this.downX, p.y - this.downY) < 6) return;
    this.moved = true;
    const k = DRAG * controls.turn;
    this.azimuth += dx * k;
    this.elevation = clamp(this.elevation + dy * k, MIN_EL, MAX_EL);
    this.userElevation = true;
    // Скорость для инерции: сглаженная, рад/с.
    const dt = clamp((e.timeStamp - this.movedAt) / 1000, 1 / 120, 0.1);
    this.movedAt = e.timeStamp;
    this.vAz = clamp(this.vAz * 0.6 + ((dx * k) / dt) * 0.4, -3.5, 3.5);
    this.vEl = clamp(this.vEl * 0.6 + ((dy * k) / dt) * 0.4, -1.2, 1.2);
  }

  private up(e: PointerEvent, tap: boolean): void {
    if (!this.pointers.delete(e.pointerId)) return;
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    if (tap && !this.moved && this.pointers.size === 0 && performance.now() - this.downAt < 600) {
      this.onTap(e.clientX, e.clientY, e.pointerType !== 'mouse');
    }
    if (this.pointers.size === 1) this.pinch = 0;
    // Палец остановился перед отпусканием — инерции нет.
    if (e.timeStamp - this.movedAt > 90) this.vAz = this.vEl = 0;
    if (this.calm) this.vAz = this.vEl = 0;
  }

  /** Свободная от панелей полоса по горизонтали, px. */
  get freeLeft(): number {
    return this.shown.left;
  }

  get freeRight(): number {
    return this.width - this.shown.right;
  }

  /** Расстояние до точки: нужно для «глубины» частиц. */
  get range(): number {
    return this.distance;
  }

  get pxPerUnit(): number {
    return this.focal / this.distance;
  }

  update(dt: number, time: number, stress: number, running: boolean): void {
    const i = this.insets;
    const s = this.shown;
    const k = this.fresh || this.calm ? 1 : 1 - Math.exp(-dt * 7);
    s.top += (i.top - s.top) * k;
    s.right += (i.right - s.right) * k;
    s.bottom += (i.bottom - s.bottom) * k;
    s.left += (i.left - s.left) * k;

    const freeW = Math.max(120, this.width - s.left - s.right);
    const freeH = Math.max(120, this.height - s.top - s.bottom);
    // В узкой области смотрим круче сверху: циферблат круглее и занимает место полностью.
    this.baseElevation = clamp(1.24 - 0.5 * (freeW / freeH), 0.44, 0.86);
    this.idle += dt;
    if (this.pointers.size === 0) {
      const damp = Math.exp(-dt * 3.4);
      this.azimuth += this.vAz * dt;
      this.elevation = clamp(this.elevation + this.vEl * dt, MIN_EL, MAX_EL);
      this.vAz *= damp;
      this.vEl *= damp;
    }
    if (!this.userElevation) this.elevation = this.baseElevation;

    this.stress += (stress - this.stress) * (1 - Math.exp(-dt * 1.6));
    const st = this.calm ? 0 : this.stress;
    const wantDrift = this.calm || !running || this.idle < 5 ? 0 : 0.014 + st * 0.075;
    this.drift += ((this.flightFor > 0 ? 0 : wantDrift) - this.drift) * (1 - Math.exp(-dt * 0.9));
    this.azimuth += this.drift * dt;

    this.zoom += (this.zoomTarget - this.zoom) * (1 - Math.exp(-dt * 9));
    if (this.flightFor > 0) {
      this.flightAt += dt;
      if (this.flightAt >= this.flightFor) this.flightFor = 0;
    }
    const away = this.away;
    const az = this.azimuth + this.flight[0] * away;
    const zoom = this.zoom * (1 + (this.flight[2] - 1) * away);
    // В обвал камера приподнимается над кромкой и заглядывает в воронку.
    const el = clamp(this.elevation + st * 0.07 + this.flight[1] * away, MIN_EL, MAX_EL);
    const labels = freeW > 600 ? 96 : 30;
    const halfW = Math.max(60, freeW / 2 - labels);
    const halfH = Math.max(60, freeH / 2 - 22);
    const f = this.focal;
    const byWidth = Math.hypot((f * R_RIM) / halfW, R_RIM);
    const byHeight = (f * R_RIM * Math.sin(this.elevation)) / halfH + R_RIM * Math.cos(this.elevation);
    const want = (Math.max(byWidth, byHeight) / zoom) * (1 - st * 0.07);
    this.distance = this.fresh ? want : this.distance + (want - this.distance) * (1 - Math.exp(-dt * 5));
    this.fresh = false;

    const c = this.camera;
    const d = this.distance;
    c.position.set(Math.cos(az) * Math.cos(el) * d, Math.sin(el) * d, Math.sin(az) * Math.cos(el) * d);
    // Середина перспективного эллипса ниже центра круга: компенсируем.
    this.look.set(0, 0, 0);
    c.up.set(0, 1, 0);
    c.lookAt(this.look);
    if (st > 0.001) c.rotateZ(st * (0.045 + 0.02 * Math.sin(time * 0.7)));
    c.near = Math.max(0.5, d - 40);
    c.far = d + 60;
    const near = (f * R_RIM * Math.sin(el)) / (d - R_RIM * Math.cos(el));
    const far = (f * R_RIM * Math.sin(el)) / (d + R_RIM * Math.cos(el));
    const ox = s.left + freeW / 2 - this.width / 2;
    const oy = s.top + freeH / 2 - this.height / 2 - ((near - far) / 2) * clamp((1.5 - zoom) / 0.35, 0, 1);
    c.setViewOffset(this.width, this.height, -ox, -oy, this.width, this.height);
    c.updateMatrixWorld();
  }
}
