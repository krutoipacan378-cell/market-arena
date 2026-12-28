import type { Quality } from './scene';

export interface Tier {
  readonly quality: Quality;
  readonly maxDpr: number;
  /** Одновременных дуг сделок. */
  readonly arcs: number;
  /** Новых дуг в секунду. */
  readonly arcRate: number;
  /** Пылинок в воздухе. */
  readonly motes: number;
}

export const MAX_ARCS = 72;
export const MAX_MOTES = 520;

/** От лучшего к самому лёгкому. */
export const TIERS: readonly Tier[] = [
  { quality: 'high', maxDpr: 2, arcs: 72, arcRate: 46, motes: 520 },
  { quality: 'high', maxDpr: 1.5, arcs: 60, arcRate: 40, motes: 420 },
  { quality: 'medium', maxDpr: 1.15, arcs: 40, arcRate: 26, motes: 240 },
  { quality: 'low', maxDpr: 0.9, arcs: 22, arcRate: 14, motes: 110 },
  { quality: 'low', maxDpr: 0.66, arcs: 14, arcRate: 9, motes: 60 },
];

const FIXED: Readonly<Record<Quality, number>> = { high: 0, medium: 2, low: 3 };

/** Подбирает ступень по реальному времени кадра. Вниз — быстро, вверх — осторожно. */
export class QualityGovernor {
  tier: number;
  fps = 60;
  private auto: boolean;
  private frames = 0;
  private elapsed = 0;
  private slow = 0;
  private calm = 0;
  /** Сколько спокойных секунд нужно для подъёма; удваивается, если подъём не удался. */
  private patience = 12;
  private sinceRaise = Infinity;

  constructor(q: Quality | 'auto', startTier: number) {
    this.auto = q === 'auto';
    this.tier = q === 'auto' ? startTier : FIXED[q];
  }

  set(q: Quality | 'auto'): void {
    this.auto = q === 'auto';
    if (q !== 'auto') this.tier = FIXED[q];
    this.slow = this.calm = 0;
  }

  /** dt — секунды между кадрами. Возвращает true, если ступень сменилась. */
  sample(dt: number): boolean {
    if (dt > 0.4) {
      // Вкладку сворачивали: это не медленный рендер.
      this.frames = this.elapsed = 0;
      return false;
    }
    this.frames++;
    this.elapsed += dt;
    if (this.elapsed < 1) return false;
    this.fps = this.frames / this.elapsed;
    this.frames = this.elapsed = 0;
    if (!this.auto) return false;
    this.sinceRaise++;
    if (this.fps < 50) {
      this.calm = 0;
      this.slow += this.fps < 32 ? 2 : 1;
      if (this.slow >= 3 && this.tier < TIERS.length - 1) {
        if (this.sinceRaise < 15) this.patience = Math.min(240, this.patience * 2);
        this.tier++;
        this.slow = 0;
        return true;
      }
    } else {
      this.slow = 0;
      this.calm = this.fps > 56 ? this.calm + 1 : 0;
      if (this.calm >= this.patience && this.tier > 0) {
        this.tier--;
        this.calm = 0;
        this.sinceRaise = 0;
        return true;
      }
    }
    return false;
  }
}
