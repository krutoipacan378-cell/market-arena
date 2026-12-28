export interface Range {
  lo: number;
  hi: number;
}

export const STEP = { min: 1.2, max: 60 } as const;
/** Свечей пустоты справа от последней, когда график идёт за ценой. */
const PAD = 2.5;
/** Столько свечей всегда остаётся на экране, как далеко ни листай. */
const KEEP = 5;

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Окно графика: какие свечи и цены видны. Время меряется номерами свечей: центр свечи key стоит в x(key).
 * Правый край окна (end) задан номером, а не отступом от последней свечи, поэтому новые свечи его не двигают.
 */
export class View {
  /** Ширина свечи, px. */
  step = 9;
  end = 0;
  /** Отступ справа, если окно идёт за ценой; null — листаем историю. */
  pad: number | null = PAD;
  /** Ширину свечи ещё никто не менял. */
  autoStep = true;
  range: Range = { lo: 0, hi: 1 };
  /** Шкала цены подстраивается сама. */
  autoPrice = true;
  /** Ручная шкала сдвигается за последней ценой. */
  chase = true;
  /** Во сколько раз шкала может быть просторнее свечей, прежде чем сожмётся. */
  private slack = 0;

  /** Размеры поля цены, px. */
  w = 100;
  top = 0;
  bot = 100;
  first = 0;
  last = 0;

  x(key: number): number {
    return this.w - (this.end - key) * this.step;
  }
  key(x: number): number {
    return this.end - (this.w - x) / this.step;
  }
  y(price: number): number {
    const { lo, hi } = this.range;
    return this.bot - ((price - lo) / (hi - lo)) * (this.bot - this.top);
  }
  price(y: number): number {
    const { lo, hi } = this.range;
    return lo + ((this.bot - y) / (this.bot - this.top)) * (hi - lo);
  }

  reset(): void {
    this.pad = PAD;
    this.autoStep = true;
    this.end = -Infinity;
    this.resetPrice();
  }

  resetPrice(): void {
    this.autoPrice = this.chase = true;
    this.slack = 0;
  }

  /** К последней свече, масштаб остаётся. */
  toNow(): void {
    this.pad = PAD;
    this.end = -Infinity;
    this.resetPrice();
  }

  /** Подогнать шкалу заново: свечи стали другими. */
  refit(): void {
    this.slack = 0;
  }

  /** Поставить номер свечи в середину окна. */
  centre(key: number): void {
    this.panTo(key + this.w / this.step / 2);
  }

  /** Ушли ли от правого края. */
  get away(): boolean {
    return this.pad === null && this.last > this.end;
  }

  /** Новые размеры и новые свечи: где теперь правый край. */
  place(w: number, first: number, last: number, count: number): void {
    // Правый край держится за свою свечу, даже когда меняется ширина окна.
    this.w = w;
    this.first = first;
    this.last = last;
    if (this.autoStep) this.step = clamp(w / (count + 4), 9, 15);
    if (this.pad === null) {
      // Рынок забывает старое: окно не остаётся без свечей.
      this.end = Math.max(this.end, first + Math.min(KEEP, w / this.step / 2));
      return;
    }
    // Истории мало: свечи растут слева, место справа ждёт будущего.
    if (this.autoStep || this.end === -Infinity) this.end = Math.max(last + this.pad, first - 1 + w / this.step);
    else this.end = Math.max(this.end, last + this.pad);
  }

  private limit(end: number): number {
    const span = this.w / this.step;
    return clamp(end, this.first + Math.min(KEEP, span / 2), this.last + Math.max(1, span - KEEP));
  }

  panTo(end: number): void {
    this.end = this.limit(end);
    this.autoStep = false;
    this.pad = null;
    this.slack = Math.min(this.slack || 1.6, 1.6);
  }

  /** Жест закончен: последняя свеча видна — снова идём за ценой. */
  settle(price: number): void {
    this.pad = this.end >= this.last ? clamp(this.end - this.last, 0.6, PAD) : null;
    this.chase = price > this.range.lo && price < this.range.hi;
  }

  /** Масштаб времени: точка x остаётся на месте. */
  zoom(factor: number, x: number): void {
    const k = this.key(x);
    // Мельче, чем нужно для всей истории, свечи не бывают: справа и слева была бы пустота.
    const min = clamp(this.w / ((this.last - this.first + 1) * 1.4), STEP.min, 9);
    this.step = clamp(this.step * factor, Math.min(min, this.step), STEP.max);
    this.autoStep = false;
    this.pad = null;
    this.end = this.limit(k + (this.w - x) / this.step);
  }

  /**
   * Подогнать шкалу под свечи так, чтобы цена под курсором осталась на месте.
   * Если для этого пришлось бы сильно сжать свечи, шкала становится ручной.
   */
  refitAround(fit: Range, y: number): void {
    if (!this.autoPrice) return;
    const t = clamp((y - this.top) / (this.bot - this.top), 0, 1);
    const p = this.price(y);
    const need = Math.max((fit.hi - p) / Math.max(t, 1e-6), (p - fit.lo) / Math.max(1 - t, 1e-6), fit.hi - fit.lo);
    const span = Math.min(need, (fit.hi - fit.lo) * 2.5);
    this.range = { lo: p - span * (1 - t), hi: p + span * t };
    this.slack = 3;
    if (span < need) this.autoPrice = false;
  }

  /** Обычная подгонка: шкала меняется, только когда свечам тесно или слишком просторно. */
  fit(f: Range): void {
    const r = this.range;
    const span = f.hi - f.lo;
    if (this.slack > 0 && f.lo >= r.lo && f.hi <= r.hi && r.hi - r.lo <= span * this.slack) return;
    const air = span * 0.08;
    this.range = { lo: f.lo - air, hi: f.hi + air };
    this.slack = 1.6;
  }

  shiftPrice(from: Range, dy: number): void {
    const d = (dy / (this.bot - this.top)) * (from.hi - from.lo);
    this.range = { lo: from.lo + d, hi: from.hi + d };
    this.autoPrice = false;
  }

  scalePrice(from: Range, factor: number): void {
    const mid = (from.lo + from.hi) / 2;
    const half = clamp(((from.hi - from.lo) / 2) * factor, Math.max(2, mid * 1e-4), Math.max(4, mid * 2));
    this.range = { lo: mid - half, hi: mid + half };
    this.autoPrice = false;
  }

  /** Ручная шкала идёт за ценой, не меняя масштаба. */
  follow(price: number): void {
    const { lo, hi } = this.range;
    const edge = (hi - lo) * 0.06;
    const d = price > hi - edge ? price - hi + edge : price < lo + edge ? price - lo - edge : 0;
    if (d !== 0) this.range = { lo: lo + d, hi: hi + d };
  }
}

/** Деления оси времени, секунды. */
const STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 345600, 604800, 1209600, 2592000, 7776000,
  15552000, 31104000,
];
export const MONTH = 2592000;

export const timeStep = (need: number): number => STEPS.find((s) => s >= need) ?? 31104000;

/** Номер деления, в которое попадает время. Подпись ставится там, где он меняется. */
export function timeSlot(sec: number, step: number): number {
  if (step < MONTH) return Math.floor(sec / step);
  const d = new Date(sec * 1000);
  return Math.floor((d.getUTCFullYear() * 12 + d.getUTCMonth()) / Math.round(step / MONTH));
}
