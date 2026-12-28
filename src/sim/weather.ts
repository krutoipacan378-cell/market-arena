import type { MarketView } from '../bots/types';

export type WeatherKind = 'calm' | 'tense' | 'storm' | 'euphoria';

const HOLD_BARS = 8;
const LOOK = 45;

/**
 * Погода рынка. Считается только по цене: насколько её трясёт, насколько она упала
 * с недавней вершины и выросла с недавнего дна. Меняется не чаще раза в несколько секунд.
 */
export class Weather {
  kind: WeatherKind = 'calm';
  level = 0;
  private held = HOLD_BARS;

  /**
   * usual — обычная тряска за бар; без неё меряем относительно самой истории.
   * big — какое движение за 45 баров считать большим, в долях «случайного» хода.
   */
  constructor(
    private readonly usual: number | null,
    private readonly big: number,
  ) {}

  /** Раз в бар. */
  update(m: MarketView): void {
    const unit = this.usual ?? m.vol(300);
    const far = unit * Math.sqrt(LOOK) * this.big;
    const shake = m.vol(30) / unit;
    const drop = (1 - m.last / m.high(LOOK)) / far;
    const rise = (m.last / m.low(LOOK) - 1) / far;
    // Из погоды выходят позже, чем входят: иначе она дёргалась бы на границе.
    const stay = (k: WeatherKind): number => (this.kind === k ? 0.7 : 1);
    let kind: WeatherKind = 'calm';
    let power = 0;
    if (drop > stay('storm') && drop >= rise) [kind, power] = ['storm', drop - 0.6];
    else if (rise > stay('euphoria')) [kind, power] = ['euphoria', rise - 0.6];
    else if (shake > 1.8 * stay('tense')) [kind, power] = ['tense', (shake - 1.2) / 2];
    this.held++;
    if (kind !== this.kind && this.held >= HOLD_BARS) {
      this.kind = kind;
      this.held = 0;
    }
    const target = kind === this.kind ? Math.min(1, Math.max(kind === 'calm' ? 0 : 0.25, power)) : this.level * 0.8;
    this.level += (target - this.level) * 0.35;
  }
}

export const LIVE_WEATHER = [0.0008, 4.2] as const;
export const REPLAY_WEATHER = [null, 2.2] as const;
