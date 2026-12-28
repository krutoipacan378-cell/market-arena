import type { StrategyDef } from '../types';

export const accumulator: StrategyDef = {
  id: 'accumulator',
  name: 'Накопитель',
  color: '#b5cf8f',
  description: 'Покупает понемногу по расписанию, на просадках больше, а накопив, фиксирует часть на росте.',
  params: {
    every: { label: 'Покупка раз в, с', min: 5, max: 90, def: 24 },
    portion: { label: 'Порция, доля капитала', min: 0.004, max: 0.06, def: 0.018 },
    dip: { label: 'Усиление на просадке', min: 0, max: 4, def: 1.5 },
    goal: { label: 'Цель накопления, доля акций', min: 0.45, max: 0.95, def: 0.68 },
    harvest: { label: 'Сколько фиксировать, доля', min: 0.05, max: 0.4, def: 0.2 },
  },
  capital: 1.6,
  startExposure: 0.35,
  thinkMs: [1500, 4500],
  panicProne: 0.08,
  create(p, seedRng) {
    const every = (p.every as number) * 1000;
    const goal = p.goal as number;
    let selling = false;
    let nextAt = seedRng.range(0, every);
    return {
      think(ctx) {
        const { market: m, me, rng } = ctx;
        if (me.exposure >= goal) selling = true;
        else if (me.exposure <= goal - (p.harvest as number)) selling = false;
        if (m.now < nextAt) return;
        nextAt = m.now + every * rng.range(0.7, 1.3);
        ctx.cancelAll();
        // Отклонение от средней в единицах обычного размаха.
        const swing = Math.max(0.001, m.vol(120) * 6);
        const dev = (m.last / m.sma(120) - 1) / swing;
        const portion = p.portion as number;
        if (selling) {
          // Продаёт только выше рынка: чем сильнее рост, тем крупнее порция.
          const off = swing * (dev > 0 ? 0.2 : 0.6);
          ctx.sellLimit(Math.max(m.bestAsk ?? 0, m.mid * (1 + off)), ctx.size(portion * (1 + Math.min(2, Math.max(0, dev)))));
          return;
        }
        const extra = 1 + Math.min(3, Math.max(0, -dev)) * (p.dip as number);
        const room = goal + 0.02 - me.exposure;
        ctx.buyLimit(m.bestBid ?? m.last, ctx.size(Math.min(room, portion * extra)));
      },
    };
  },
};
