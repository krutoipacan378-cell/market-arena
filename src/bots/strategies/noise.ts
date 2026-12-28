import type { StrategyDef } from '../types';

export const noise: StrategyDef = {
  id: 'noise',
  name: 'Случайный трейдер',
  color: '#9aa3ad',
  description: 'Торгует наугад, без причины и системы: создаёт обычный шум рынка.',
  params: {
    activity: { label: 'Активность', min: 0.1, max: 1, def: 0.5 },
    market: { label: 'Доля рыночных заявок', min: 0, max: 1, def: 0.45 },
    size: { label: 'Объём, доля капитала', min: 0.005, max: 0.2, def: 0.07 },
    offset: { label: 'Отступ лимитной, б.п.', min: 1, max: 60, def: 14 },
  },
  capital: 0.8,
  startExposure: 0.5,
  thinkMs: [1500, 7000],
  panicProne: 0.35,
  create(p) {
    return {
      think(ctx) {
        const { market: m, me, rng } = ctx;
        if (!rng.chance(p.activity as number)) return;
        ctx.cancelAll();
        // Лёгкая тяга к половине в акциях, чтобы не застрять с пустым счётом.
        const buy = rng.chance(0.5 + (0.5 - me.exposure) * 0.5);
        const q = ctx.size((p.size as number) * rng.range(0.3, 1.8));
        if (rng.chance(p.market as number)) {
          if (buy) ctx.buyMarket(q);
          else ctx.sellMarket(q);
          return;
        }
        const off = (rng.exp(p.offset as number) - 1) / 10_000;
        if (buy) ctx.buyLimit(m.mid * (1 - off), q);
        else ctx.sellLimit(m.mid * (1 + off), q);
      },
    };
  },
};
