import type { StrategyDef } from '../types';

export const panic: StrategyDef = {
  id: 'panic',
  name: 'Паникёр',
  color: '#d9574a',
  description: 'При первых признаках падения продаёт всё по любой цене, а потом нехотя возвращается.',
  params: {
    window: { label: 'Окно испуга, с', min: 3, max: 40, def: 10, int: true },
    fear: { label: 'Падение для паники, %', min: 0.15, max: 2.5, def: 0.55 },
    calm: { label: 'Время успокоиться, с', min: 5, max: 120, def: 35 },
    dump: { label: 'Доля продажи за раз', min: 0.15, max: 1, def: 0.4 },
    size: { label: 'Покупка, доля капитала', min: 0.02, max: 0.25, def: 0.07 },
  },
  capital: 0.7,
  startExposure: 0.55,
  thinkMs: [600, 2400],
  panicProne: 1,
  create(p) {
    let scaredUntil = 0;
    return {
      think(ctx) {
        const { market: m, me, rng } = ctx;
        const drop = -m.ret(p.window as number) * 100;
        const n = m.news.at(-1);
        const badNews = n !== undefined && n.sentiment < -0.5 && m.now - n.time < 8000;
        if (drop > (p.fear as number) || badNews) {
          scaredUntil = m.now + (p.calm as number) * 1000 * rng.range(0.6, 1.4);
        }
        // Опровержение дурного слуха успокаивает сразу.
        if (n?.kind === 'denial' && n.sentiment > 0 && m.now - n.time < 8000) scaredUntil = 0;
        ctx.cancelAll();
        if (m.now < scaredUntil) {
          if (me.shares > 0) ctx.sellMarket(Math.ceil(me.shares * (p.dump as number)));
          return;
        }
        // Успокоился: осторожно докупает до половины капитала.
        if (me.exposure < 0.55) ctx.buyLimit(m.bestAsk ?? m.last, ctx.size(p.size as number));
        else if (rng.chance(0.15)) ctx.sellLimit(m.bestAsk ?? m.last, ctx.size((p.size as number) * 0.5));
      },
    };
  },
};
