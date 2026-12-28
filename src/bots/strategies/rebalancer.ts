import type { StrategyDef } from '../types';

export const rebalancer: StrategyDef = {
  id: 'rebalancer',
  name: 'Ребалансировщик',
  color: '#6f9f8f',
  description: 'Держит постоянную долю акций: если подорожали, продаёт лишнее, если подешевели, докупает.',
  params: {
    target: { label: 'Доля акций', min: 0.25, max: 0.75, def: 0.5 },
    band: { label: 'Допуск, проц. пункты', min: 0.1, max: 4, def: 0.5 },
    back: { label: 'Насколько возвращать', min: 0.3, max: 1, def: 0.8 },
    chunk: { label: 'Заявка, доля капитала', min: 0.004, max: 0.06, def: 0.02 },
    patience: { label: 'Терпение заявки, с', min: 2, max: 40, def: 9 },
  },
  capital: 2,
  startExposure: 0.5,
  thinkMs: [1500, 5000],
  panicProne: 0.02,
  create(p) {
    const target = p.target as number;
    const band = (p.band as number) / 100;
    const back = p.back as number;
    let quotedAt = -1e9;
    let stale = true;
    return {
      onFill() {
        stale = true;
      },
      think(ctx) {
        const { market: m, me } = ctx;
        // На открытии стакан пуст: глубокая заявка поймала бы случайную продажу и увела цену.
        if (m.barCount < 5) return;
        const drift = me.exposure - target;
        const out = Math.abs(drift) > band;
        const patience = (p.patience as number) * 1000;
        if (!stale && me.orders.length > 0 && m.now - quotedAt < (out ? patience : patience * 3)) return;
        stale = false;
        quotedAt = m.now;
        ctx.cancelAll();
        if (out) {
          const q = ctx.size(Math.min(p.chunk as number, Math.abs(drift) * back));
          if (drift > 0) ctx.sellLimit(m.bestAsk ?? m.last, q);
          else ctx.buyLimit(m.bestBid ?? m.last, q);
          return;
        }
        if (me.shares === 0 || me.cash === 0) return;
        // В пределах допуска дежурит на ценах, где доля как раз выйдет за границу.
        const edge = (share: number): number => ((me.cash / me.shares) * share) / (1 - share);
        const q = ctx.size(Math.min(p.chunk as number, band * back));
        ctx.sellLimit(edge(target + band), q, { postOnly: true });
        ctx.buyLimit(edge(target - band), q, { postOnly: true });
      },
    };
  },
};
