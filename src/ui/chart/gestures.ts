export interface Drag {
  /** Сдвиг от точки нажатия и сама точка. */
  move(dx: number, dy: number, x: number, y: number): void;
  /** vx — скорость в конце, px/мс. */
  end(vx: number): void;
}

export interface GestureHost {
  /** Что тянет нажатие в этой точке. */
  drag(x: number, y: number, touch: boolean): Drag;
  /** Перекрестие; null — убрать. */
  hover(at: { x: number; y: number } | null): void;
  /** Можно ли долгим нажатием вызвать перекрестие. */
  holdable(x: number, y: number): boolean;
  /** true — нажатие потрачено, в двойное не складывается. */
  tap(x: number, y: number, touch: boolean): boolean;
  double(x: number, y: number): void;
  /** Масштаб и сдвиг: щипок или колесо. */
  zoom(factor: number, x: number, y: number, dx: number): void;
  zoomEnd(): void;
}

const HOLD_MS = 350;
const DOUBLE_MS = 320;
const NOTCH = 100;

interface Finger {
  x: number;
  y: number;
}

/** Мышь, пальцы и колесо на холсте → смысл жеста. */
export function gestures(el: HTMLElement, host: GestureHost): void {
  const down = new Map<number, Finger>();
  let drag: Drag | null = null;
  let start: Finger = { x: 0, y: 0 };
  let moved = false;
  let holding = false;
  let hold = 0;
  let lastTap = { t: -Infinity, x: 0, y: 0 };
  let speed = { t: 0, x: 0, v: 0 };
  let pinch: { d: number; x: number } | null = null;

  const span = (): { d: number; x: number; y: number } => {
    const [a, b] = [...down.values()];
    if (!a || !b) return { d: 1, x: 0, y: 0 };
    return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const drop = (v = 0): void => {
    clearTimeout(hold);
    drag?.end(v);
    drag = null;
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    const touch = e.pointerType !== 'mouse';
    const x = e.offsetX;
    const y = e.offsetY;
    down.set(e.pointerId, { x, y });
    if (down.size === 2) {
      drop();
      holding = false;
      moved = true;
      host.hover(null);
      const s = span();
      pinch = { d: s.d, x: s.x };
      return;
    }
    if (down.size > 2) return;
    start = { x, y };
    moved = holding = false;
    speed = { t: e.timeStamp, x, v: 0 };
    drag = host.drag(x, y, touch);
    if (touch && host.holdable(x, y))
      hold = window.setTimeout(() => {
        holding = true;
        host.hover(start);
      }, HOLD_MS);
  });

  el.addEventListener('pointermove', (e) => {
    const x = e.offsetX;
    const y = e.offsetY;
    const f = down.get(e.pointerId);
    if (!f) {
      if (e.pointerType === 'mouse') host.hover({ x, y });
      return;
    }
    f.x = x;
    f.y = y;
    if (pinch) {
      if (down.size < 2) return;
      const s = span();
      host.zoom(s.d / pinch.d, s.x, s.y, s.x - pinch.x);
      pinch = { d: s.d, x: s.x };
      return;
    }
    if (holding) {
      host.hover({ x, y });
      return;
    }
    if (e.pointerType === 'mouse') host.hover({ x, y });
    if (!moved && Math.hypot(x - start.x, y - start.y) < (e.pointerType === 'mouse' ? 4 : 8)) return;
    moved = true;
    clearTimeout(hold);
    const dt = e.timeStamp - speed.t;
    if (dt > 8) speed = { t: e.timeStamp, x, v: speed.v * 0.4 + ((x - speed.x) / dt) * 0.6 };
    drag?.move(x - start.x, y - start.y, x, y);
  });

  const up = (e: PointerEvent): void => {
    if (!down.delete(e.pointerId)) return;
    clearTimeout(hold);
    if (pinch) {
      if (down.size > 0) return;
      pinch = null;
      host.zoomEnd();
      return;
    }
    const cancelled = e.type === 'pointercancel';
    drop(moved && !cancelled && e.timeStamp - speed.t < 50 ? speed.v : 0);
    if (moved || holding || cancelled) return;
    const { x, y } = start;
    if (host.tap(x, y, e.pointerType !== 'mouse')) lastTap.t = -Infinity;
    else if (e.timeStamp - lastTap.t < DOUBLE_MS && Math.hypot(x - lastTap.x, y - lastTap.y) < 24) {
      lastTap.t = -Infinity;
      host.double(x, y);
    } else lastTap = { t: e.timeStamp, x, y };
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse' && down.size === 0) host.hover(null);
  });
  // Долгое нажатие вызывает перекрестие, а не меню браузера.
  el.addEventListener('contextmenu', (e) => {
    if (down.size > 0) e.preventDefault();
  });

  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (down.size > 0) return;
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      const dy = Math.max(-3 * NOTCH, Math.min(3 * NOTCH, e.deltaY * unit));
      const side = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      // Щипок на тачпаде приходит колесом с ctrlKey и мелкими числами.
      host.zoom(side ? 1 : Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0014)), e.offsetX, e.offsetY, side ? -e.deltaX * unit : 0);
      host.zoomEnd();
    },
    { passive: false },
  );
}
