import type { StrategyDef } from '../types';

/** Зрители, которые выходят на рынок по событию «Нашествие новичков». В турнире и обычном составе их нет. */
export const newbie: StrategyDef = {
  id: 'newbie',
  name: 'Новичок',
  color: '#d8d0a8',
  description: 'Пришёл с небольшими деньгами: покупает, когда все вокруг радуются, и продаёт с перепугу.',
  params: {
    window: { label: 'Что считает ростом, с', min: 5, max: 40, def: 15, int: true },
    hype: { label: 'Доверчивость', min: 0.1, max: 1, def: 0.55 },
    size: { label: 'Покупка, доля капитала', min: 0.05, max: 0.5, def: 0.2 },
    fear: { label: 'Убыток, который пугает, %', min: 0.3, max: 6, def: 2 },
  },
  capital: 0.35,
  startExposure: 0,
  thinkMs: [800, 3500],
  panicProne: 0.8,
  create(p) {
    let calmAt = 0;
    return {
      think(ctx) {
        const { market: m, me, rng } = ctx;
        const loss = me.shares > 0 ? (1 - m.last / me.avgCost) * 100 : 0;
        if (loss > (p.fear as number)) {
          ctx.sellMarket(me.shares);
          calmAt = m.now + rng.range(10_000, 40_000);
          return;
        }
        if (m.now < calmAt || me.exposure > 0.9) return;
        const n = m.news.at(-1);
        const cheer = n && m.now - n.time < 20_000 ? n.sentiment * 0.4 : 0;
        const rise = m.ret(p.window as number) > 0 ? 0.2 : 0;
        if (rng.chance(((p.hype as number) * (0.25 + rise + cheer)) / 1.5)) ctx.buyMarket(ctx.size(p.size as number));
      },
    };
  },
};
