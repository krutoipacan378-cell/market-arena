import type { Side, StrategyDef } from '../types';

export const whale: StrategyDef = {
  id: 'whale',
  name: 'Кит',
  color: '#b69cf0',
  description: 'Набирает и сбрасывает огромные пакеты десятками мелких заявок, чтобы никто не заметил.',
  params: {
    pack: { label: 'Размер пакета, доля капитала', min: 0.04, max: 0.35, def: 0.14 },
    slices: { label: 'Частей в пакете', min: 15, max: 80, def: 36, int: true },
    pause: { label: 'Пауза между пакетами, мин', min: 1, max: 4, def: 1.8 },
    window: { label: 'Окно длинной средней, с', min: 120, max: 900, def: 420, int: true },
    balance: { label: 'Тяга к равновесию', min: 0.3, max: 4, def: 1.5 },
    haste: { label: 'Нетерпение', min: 0, max: 0.8, def: 0.25 },
  },
  capital: 22,
  startExposure: 0.5,
  thinkMs: [1200, 3200],
  panicProne: 0,
  create(p, seedRng) {
    const slices = p.slices as number;
    const window = p.window as number;
    let side: Side = 'buy';
    let left = 0;
    let startedAt = 0;
    let startPrice = 0;
    let total = 0;
    let nextPlan = seedRng.range(0.1, 0.8) * (p.pause as number) * 60_000;
    const duration = slices * 3000;
    return {
      onFill(f) {
        if (f.side === side) left = Math.max(0, left - f.qty);
      },
      think(ctx) {
        const { market: m, me, rng } = ctx;
        // Обычный размах цены вокруг длинной средней.
        const swing = Math.max(0.002, m.vol(120) * Math.sqrt(window) * 0.5);
        if (left <= 0 || m.now - startedAt > duration) {
          if (left > 0 || me.orders.length > 0) ctx.cancelAll();
          if (left > 0 || nextPlan === 0) {
            left = 0;
            nextPlan = m.now + (p.pause as number) * 60_000 * rng.range(0.6, 1.4);
          }
          if (m.now < nextPlan || m.barCount < 10) return;
          const cheap = Math.max(-2, Math.min(2, (m.sma(window) / m.last - 1) / swing));
          const score = cheap + (0.5 - me.exposure) * 4 * (p.balance as number) + rng.gauss() * 0.4;
          side = score > 0 ? 'buy' : 'sell';
          left = total = ctx.size((p.pack as number) * rng.range(0.6, 1.4));
          startedAt = m.now;
          startPrice = m.last;
          nextPlan = 0;
        }
        ctx.cancelAll();
        const dir = side === 'buy' ? 1 : -1;
        // Цена заметно убежала от начала набора: пережидает, чтобы не толкать её дальше.
        if ((m.last / startPrice - 1) * dir > swing * 0.8) return;
        const q = Math.min(left, (total / slices) * rng.range(0.6, 1.4) * 1.3);
        const late = (m.now - startedAt) / duration > 1 - left / total;
        const near = (side === 'buy' ? m.bestBid : m.bestAsk) ?? m.last;
        const far = (side === 'buy' ? m.bestAsk : m.bestBid) ?? m.last;
        const price = late && rng.chance(p.haste as number) ? far : near;
        if (side === 'buy') ctx.buyLimit(price, q);
        else ctx.sellLimit(price, q);
      },
    };
  },
};
