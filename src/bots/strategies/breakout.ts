import type { StrategyDef } from '../types';

/** Доля акций, с которой бот ждёт пробоя. */
const BASE = 0.35;

export const breakout: StrategyDef = {
  id: 'breakout',
  name: 'Пробойщик',
  color: '#f07f3c',
  description: 'Ждёт, когда цена вырвется из привычного коридора, и прыгает вслед, держа стоп наготове.',
  params: {
    window: { label: 'Окно коридора, с', min: 15, max: 180, def: 60, int: true },
    volume: { label: 'Всплеск объёма, раз', min: 0.6, max: 3, def: 1.15 },
    size: { label: 'Объём, доля капитала', min: 0.05, max: 0.5, def: 0.22 },
    stop: { label: 'Стоп, σ', min: 0.6, max: 5, def: 1.8 },
    trail: { label: 'Откат для фиксации, σ', min: 0.6, max: 6, def: 2.2 },
    rest: { label: 'Пауза после выхода, с', min: 8, max: 120, def: 35 },
  },
  capital: 1,
  startExposure: BASE,
  thinkMs: [700, 2200],
  panicProne: 0.2,
  create(p) {
    const n = p.window as number;
    let top = 0;
    let bottom = 0;
    let restUntil = 0;
    let passiveAt = 0;
    /** Открытая ставка на рост: цена входа, максимум с момента входа, сколько докупить. */
    let bet: { entry: number; peak: number; left: number } | null = null;
    /** Пробой вниз: сколько раз ещё продавать. */
    let dumps = 0;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        if (m.barCount < Math.min(n, 30)) return;
        const last = m.last;
        // Коридор с прошлого раза: свежий бар не должен сам отодвигать границу.
        const prevTop = top || m.high(n);
        const prevBottom = bottom || m.low(n);
        top = m.high(n);
        bottom = m.low(n);
        const cost = (2 * m.fees.takerPpm) / 1_000_000 + (m.spread ?? 0.002);
        // Типичный ход цены за четверть окна: мера для стопа и отката.
        const swing = m.vol(120) * Math.sqrt(n / 4);

        if (bet) {
          bet.peak = Math.max(bet.peak, last);
          const stop = bet.entry * (1 - Math.max((p.stop as number) * swing, cost));
          const lock = bet.peak * (1 - Math.max((p.trail as number) * swing, cost));
          const inProfit = bet.peak > bet.entry * (1 + cost);
          if (last <= stop || (inProfit && last <= lock)) {
            ctx.cancelAll();
            const extra = me.shares - Math.round((me.shares / Math.max(me.exposure, 0.01)) * BASE * 0.6);
            if (extra > 0) ctx.sellMarket(extra);
            bet = null;
            restUntil = m.now + (p.rest as number) * 1000;
          } else if (bet.left > 0 && last > bet.entry && me.exposure < 0.9) {
            // Докупает второй половиной, только если пробой подтвердился ценой.
            ctx.buyLimit((m.bestAsk ?? last) * (1 + cost / 4), bet.left, { ioc: true });
            bet.left = 0;
          }
          return;
        }

        if (dumps > 0) {
          dumps--;
          if (me.shares > 0) ctx.sellMarket(Math.ceil(me.shares * 0.6));
          return;
        }
        if (m.now < restUntil) return;

        const loud = m.volume(5) / 5 > (m.volume(n) / Math.min(n, m.barCount)) * (p.volume as number);
        const wide = prevTop / prevBottom - 1 > cost / 2;
        if (loud && wide && last > prevTop && me.exposure < 0.85) {
          ctx.cancelAll();
          const q = ctx.size(p.size as number);
          const r = ctx.buyLimit((m.bestAsk ?? last) * (1 + cost / 2), q * 0.6, { ioc: true });
          if (r.filled > 0) bet = { entry: last, peak: last, left: q * 0.4 };
          return;
        }
        if (loud && wide && last < prevBottom && me.exposure > 0.04) {
          ctx.cancelAll();
          ctx.sellMarket(Math.ceil(me.shares * 0.6));
          dumps = 1;
          restUntil = m.now + (p.rest as number) * 1000;
          return;
        }
        // Внутри коридора спокойно возвращается к исходной доле акций.
        if (m.now < passiveAt) return;
        passiveAt = m.now + 8000;
        ctx.cancelAll();
        const gap = BASE - me.exposure;
        if (Math.abs(gap) < 0.06) return;
        const q = ctx.size(Math.min(0.05, Math.abs(gap)));
        const off = m.vol(60);
        if (gap > 0) ctx.buyLimit(m.mid * (1 - off), q);
        else ctx.sellLimit(m.mid * (1 + off), q);
      },
    };
  },
};
