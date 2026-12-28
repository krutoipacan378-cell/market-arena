import type { StrategyDef } from '../types';

export const martingale: StrategyDef = {
  id: 'martingale',
  name: 'Мартингейл',
  color: '#a8484f',
  description: 'Азартный игрок: проигрывая, удваивает ставку, пока не отыграется или не разорится.',
  params: {
    base: { label: 'Первая ставка, доля капитала', min: 0.01, max: 0.15, def: 0.05 },
    step: { label: 'Падение до удвоения, σ за 30 с', min: 0.3, max: 5, def: 0.7 },
    steps: { label: 'Удвоений до сдачи', min: 1, max: 6, def: 3, int: true },
    profit: { label: 'Прибыль для выхода, σ за 30 с', min: 0.2, max: 5, def: 0.6 },
    rest: { label: 'Пауза после раунда, с', min: 3, max: 120, def: 25 },
  },
  capital: 0.7,
  startExposure: 0.3,
  thinkMs: [900, 2800],
  panicProne: 0.2,
  create(p) {
    const base = p.base as number;
    const steps = p.steps as number;
    let stage = 0; // сколько удвоений уже сделано
    let lastBuy = 0;
    let restUntil = 0;
    let roundAt = 0;
    let quitting = false;
    let started = false;
    return {
      onFill(f, ctx) {
        if (f.side === 'buy') lastBuy = f.price;
        else if (ctx.me.shares === 0) {
          // Раунд закончен: выигрышем или сдачей.
          quitting = false;
          restUntil = f.time + (p.rest as number) * 1000 * ctx.rng.range(0.6, 1.6);
        }
      },
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        const swing = m.vol(120) * Math.sqrt(30);
        const cost = (1.5 * (m.fees.takerPpm + m.fees.makerPpm)) / 1_000_000;

        if (!started) {
          started = true;
          if (me.shares > 0) {
            // Стартовый запас — это уже идущий раунд.
            stage = Math.max(0, Math.min(steps, Math.round(Math.log2(me.exposure / base + 1)) - 1));
            lastBuy = me.avgCost;
          }
        }

        if (quitting) {
          // Сдаётся порциями: одна огромная заявка пробила бы стакан.
          ctx.sellLimit((m.bestBid ?? m.last) * 0.997, Math.max(ctx.size(0.08), me.shares * 0.34), { ioc: true });
          return;
        }

        if (me.shares === 0) {
          if (m.now < restUntil) return;
          stage = 0;
          roundAt = m.now;
          ctx.buyLimit(m.bestAsk ?? m.last, ctx.size(base), { ioc: true });
          return;
        }

        // Чем дольше тянется раунд, тем на меньшую прибыль он согласен.
        const patience = Math.exp((roundAt - m.now) / 120_000);
        const goal = me.avgCost * (1 + Math.max((p.profit as number) * swing * patience, cost));
        const drop = 1 - (m.bestAsk ?? m.last) / lastBuy;
        if (drop > Math.max((p.step as number) * swing, cost)) {
          if (stage < steps && me.freeCash > m.last) {
            stage++;
            ctx.buyLimit(m.bestAsk ?? m.last, ctx.size(base * 2 ** stage), { ioc: true });
            lastBuy = m.bestAsk ?? m.last;
          } else quitting = true;
          return;
        }
        // Заявка на выход ждёт в стакане, а если цена уже достигнута — исполнится сразу.
        ctx.sellLimit(Math.ceil(goal), me.shares);
      },
    };
  },
};
