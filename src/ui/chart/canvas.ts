/** Canvas, который всегда чёткий на экране: размер в пикселях устройства, рисование в CSS-пикселях. */
export class Surface {
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  private dpr = 0;
  private readonly watch: ResizeObserver;

  constructor(
    readonly canvas: HTMLCanvasElement,
    onResize: () => void,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Браузер не умеет рисовать графики');
    this.ctx = ctx;
    this.watch = new ResizeObserver(() => {
      if (this.fit()) onResize();
    });
    this.watch.observe(canvas);
  }

  private fit(): boolean {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const d = Math.min(3, devicePixelRatio || 1);
    this.dpr = devicePixelRatio;
    const pw = Math.round(w * d);
    const ph = Math.round(h * d);
    this.w = w;
    this.h = h;
    if (this.canvas.width === pw && this.canvas.height === ph) return false;
    this.canvas.width = pw;
    this.canvas.height = ph;
    return true;
  }

  /** Готов ли холст: скрытые панели не рисуем. */
  begin(): boolean {
    // Чтение размеров заставляет браузер пересчитать вёрстку, поэтому мерим только при изменении.
    if (this.dpr !== devicePixelRatio) this.fit();
    if (this.w < 40 || this.h < 40) return false;
    const d = this.canvas.width / this.w;
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
    this.ctx.clearRect(0, 0, this.w, this.h);
    return true;
  }

  dispose(): void {
    this.watch.disconnect();
  }
}

/** Круглые деления шкалы между lo и hi. */
export function niceTicks(lo: number, hi: number, want: number, min = 0): number[] {
  const span = hi - lo;
  if (!(span > 0) || want < 1) return [];
  const raw = Math.max(span / want, min);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5, 10].find((m) => m * p >= raw) ?? 10) * p;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}
