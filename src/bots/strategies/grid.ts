import type { OwnOrder, StrategyDef } from '../types';

export const grid: StrategyDef = {
  id: 'grid',
  name: 'Сеточник',
  color: '#5b8bd0',
  description: 'Расставляет заявки ровной сеткой и зарабатывает на каждом колебании цены между её шагами.',
  params: {
    step: { label: 'Шаг сетки, %', min: 0.08, max: 1.5, def: 0.28 },
    volStep: { label: 'Шаг от волатильности, σ', min: 0, max: 8, def: 2.5 },
    levels: { label: 'Шагов с каждой стороны', min: 2, max: 6, def: 4, int: true },
    size: { label: 'Заявка, доля капитала', min: 0.01, max: 0.12, def: 0.045 },
    wait: { label: 'Ждать вне сетки, с', min: 2, max: 90, def: 20 },
  },
  capital: 1.6,
  startExposure: 0.5,
  thinkMs: [900, 2800],
  panicProne: 0.05,
  create(p) {
    const levels = p.levels as number;
    let center = 0;
    let step = 0;
    /** Уровень последней исполненной заявки: ниже него покупки, выше продажи. */
    let at = 0;
    let outSince = 0;
    let filled: number[] = [];
    const priceOf = (k: number): number => Math.round(center * (1 + k * step));
    return {
      onFill(f) {
        if (f.maker) filled.push(f.price);
      },
      think(ctx) {
        const { market: m, me } = ctx;
        const outside = center > 0 && Math.abs(m.mid / center - 1) > step * (levels + 0.5);
        if (!outside) outSince = 0;
        else if (outSince === 0) outSince = m.now;
        if (center === 0 || (outside && m.now - outSince >= (p.wait as number) * 1000)) {
          ctx.cancelAll();
          center = m.mid;
          step = Math.max((p.step as number) / 100, (p.volStep as number) * m.vol(120), 2 / center);
          at = 0;
          outSince = 0;
          filled = [];
        }
        const live = new Map<number, OwnOrder>(me.orders.map((o) => [o.price, o]));
        // Уровень сработал, когда его заявка исполнена целиком.
        for (const price of filled) {
          const k = Math.round((price / center - 1) / step);
          if (Math.abs(k) <= levels && priceOf(k) === price && !live.has(price)) at = k;
        }
        filled = [];
        for (const o of live.values()) {
          const k = Math.round((o.price / center - 1) / step);
          if (o.side === 'buy' ? k >= at : k <= at) ctx.cancel(o.id);
        }
        const q = ctx.size(p.size as number);
        for (let k = -levels; k <= levels; k++) {
          const price = priceOf(k);
          if (k === at || live.has(price)) continue;
          // Перекос запаса смещает объёмы, чтобы сетка не осталась с одними акциями или деньгами.
          if (k < at) ctx.buyLimit(price, q * Math.min(1.5, 2 * (1 - me.exposure)), { postOnly: true });
          else ctx.sellLimit(price, q * Math.min(1.5, 2 * me.exposure), { postOnly: true });
        }
      },
    };
  },
};
