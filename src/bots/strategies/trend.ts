import type { StrategyDef } from '../types';

export const trend: StrategyDef = {
  id: 'trend',
  name: 'Трендовик',
  color: '#c98a4b',
  description: 'Не спешит: сравнивает быструю и медленную среднюю и плавно перекладывается по тренду.',
  params: {
    fast: { label: 'Быстрая средняя, с', min: 8, max: 60, def: 25, int: true },
    slow: { label: 'Медленная средняя, с', min: 70, max: 500, def: 200, int: true },
    dead: { label: 'Зона нечувствительности, издержек', min: 1, max: 4, def: 1.6 },
    range: { label: 'Размах доли акций', min: 0.1, max: 0.45, def: 0.3 },
    step: { label: 'Шаг, доля капитала', min: 0.02, max: 0.12, def: 0.025 },
  },
  capital: 1.2,
  startExposure: 0.5,
  thinkMs: [4000, 11000],
  panicProne: 0.1,
  create(p) {
    const fast = p.fast as number;
    const slow = p.slow as number;
    let target = 0.5;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        if (m.barCount < fast * 2) return;
        const gap = m.ema(fast) / m.ema(slow) - 1;
        // Издержки круга: вход и выход лимитками у рынка.
        const cost = (m.fees.takerPpm + m.fees.makerPpm) / 1_000_000 + (m.spread ?? 0.002) / 2;
        const dead = cost * (p.dead as number);
        if (Math.abs(gap) > dead) {
          // Доля растёт с силой тренда и упирается в предел размаха.
          const force = Math.tanh((Math.abs(gap) - dead) / (dead * 2) + 0.15);
          target += (0.5 + Math.sign(gap) * (p.range as number) * force - target) * 0.35;
        } else if (Math.abs(gap) < dead / 3) {
          // Тренда нет: медленно забывает прошлую ставку.
          target += (0.5 - target) * 0.06;
        }
        ctx.cancelAll();
        const diff = target - me.exposure;
        if (Math.abs(diff) < 0.05) return;
        const q = ctx.size(Math.min(p.step as number, Math.abs(diff)));
        // Встаёт в очередь у лучшей цены: спешить некуда, а сбитая толпа трендовиков раскачала бы рынок.
        if (diff > 0) ctx.buyLimit(m.bestBid ?? m.last, q);
        else ctx.sellLimit(m.bestAsk ?? m.last, q);
      },
    };
  },
};
