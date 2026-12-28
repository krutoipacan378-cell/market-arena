import type { StrategyDef } from '../types';

export const momentum: StrategyDef = {
  id: 'momentum',
  name: 'Моментум',
  color: '#e8a33d',
  description: 'Покупает то, что быстро растёт, и продаёт, когда рост выдыхается.',
  params: {
    window: { label: 'Окно разгона, с', min: 4, max: 60, def: 15, int: true },
    entry: { label: 'Порог входа, σ', min: 0.5, max: 4, def: 1.5 },
    exit: { label: 'Порог выхода, σ', min: -2, max: 1, def: -0.2 },
    size: { label: 'Объём, доля капитала', min: 0.03, max: 0.4, def: 0.13 },
    hurdle: { label: 'Запас над издержками, раз', min: 0.2, max: 4, def: 1 },
    rest: { label: 'Пауза после сделки, с', min: 1, max: 40, def: 9 },
    maxExposure: { label: 'Максимум в акциях', min: 0.4, max: 1, def: 0.85 },
  },
  capital: 1,
  startExposure: 0.4,
  thinkMs: [900, 3000],
  panicProne: 0.25,
  create(p) {
    const n = p.window as number;
    let restUntil = 0;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        if (m.barCount < n || m.now < restUntil) return;
        // Сила движения в единицах обычного шума за то же окно.
        const move = m.ret(n);
        const z = move / (m.vol(120) * Math.sqrt(n));
        // Движение должно окупать комиссию и спред, иначе это просто шум.
        const cost = (2 * m.fees.takerPpm) / 1_000_000 + (m.spread ?? 0.002);
        if (Math.abs(move) < cost * (p.hurdle as number)) return;
        ctx.cancelAll();
        if (z > (p.entry as number) && me.exposure < (p.maxExposure as number)) {
          ctx.buyMarket(ctx.size(p.size as number));
          restUntil = m.now + (p.rest as number) * 1000;
        } else if (z < -(p.entry as number) && me.exposure > 0.05) {
          ctx.sellMarket(ctx.size((p.size as number) * 1.3));
          restUntil = m.now + (p.rest as number) * 1000;
        } else if (z < (p.exit as number) && me.exposure > 0.45) {
          ctx.sellLimit(m.bestAsk ?? m.last, ctx.size((p.size as number) * 0.7));
        }
      },
    };
  },
};
