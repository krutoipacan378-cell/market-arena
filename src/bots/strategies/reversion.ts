import type { StrategyDef } from '../types';

export const reversion: StrategyDef = {
  id: 'reversion',
  name: 'Возврат к среднему',
  color: '#5fb49c',
  description: 'Верит, что цена вернётся к средней: покупает провалы и продаёт всплески.',
  params: {
    window: { label: 'Окно средней, с', min: 45, max: 600, def: 220, int: true },
    band: { label: 'Отклонение для входа, %', min: 0.15, max: 3, def: 0.6 },
    size: { label: 'Объём, доля капитала', min: 0.02, max: 0.3, def: 0.08 },
    greed: { label: 'Наращивание с отклонением', min: 0, max: 3, def: 1 },
    patience: { label: 'Пауза после сделки, с', min: 1, max: 30, def: 7 },
  },
  capital: 1.1,
  startExposure: 0.5,
  thinkMs: [1200, 4000],
  panicProne: 0.15,
  create(p) {
    const n = p.window as number;
    const band = (p.band as number) / 100;
    let restUntil = 0;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        if (m.barCount < 15 || m.now < restUntil) return;
        const mean = m.sma(n);
        const dev = m.last / mean - 1;
        const over = Math.abs(dev) / band;
        ctx.cancelAll();
        if (over < 1) {
          // Внутри канала ждёт на его границах.
          const q = ctx.size(p.size as number);
          if (me.exposure < 0.95) ctx.buyLimit(Math.min(mean * (1 - band), m.mid * 0.998), q);
          if (me.exposure > 0.05) ctx.sellLimit(Math.max(mean * (1 + band), m.mid * 1.002), q);
          return;
        }
        // Чем дальше цена от средней, тем крупнее ставка на возврат.
        const q = ctx.size((p.size as number) * Math.min(4, 1 + (over - 1) * (p.greed as number)));
        const r = dev < 0 ? ctx.buyLimit(m.bestAsk ?? m.last, q) : ctx.sellLimit(m.bestBid ?? m.last, q);
        if (r.filled > 0) restUntil = m.now + (p.patience as number) * 1000;
      },
    };
  },
};
