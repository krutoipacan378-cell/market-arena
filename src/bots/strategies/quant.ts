import { type FundId, watchOf } from '../quant-watch';
import type { StrategyDef } from '../types';

/** Квант-фонды режима «Бог»: миллионы под управлением и одна модель на фонд. */
const fund = (id: FundId, name: string, color: string, description: string): StrategyDef => ({
  id,
  name,
  color,
  description,
  params: {
    slice: { label: 'Кусок заявки, доля глубины стакана', min: 0.05, max: 0.5, def: 0.2 },
    calm: { label: 'Отклонение, которое терпит, доля капитала', min: 0.01, max: 0.1, def: 0.03 },
    rush: { label: 'Отклонение, при котором платит за срочность', min: 0.1, max: 0.6, def: 0.35 },
  },
  capital: 40,
  startExposure: 0.5,
  thinkMs: [1000, 1000],
  panicProne: 0,
  create(p) {
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        const w = watchOf(m);
        if (!w) return;
        ctx.cancelAll();
        const gap = w.target(id) - me.exposure;
        if (Math.abs(gap) < (p.calm as number)) return;
        const side = gap > 0 ? 'buy' : 'sell';
        const across = m.depth(side === 'buy' ? 'sell' : 'buy', 5).reduce((s, l) => s + l.qty, 0);
        const qty = Math.min(ctx.size(Math.abs(gap)), Math.max(1, across * (p.slice as number)));
        // Комиссия за срочность съедает прогноз, поэтому обычно фонд ждёт в очереди.
        if (Math.abs(gap) > (p.rush as number)) {
          if (side === 'buy') ctx.buyMarket(qty);
          else ctx.sellMarket(qty);
        } else if (side === 'buy') ctx.buyLimit(m.bestBid ?? m.last, qty, { postOnly: true });
        else ctx.sellLimit(m.bestAsk ?? m.last, qty, { postOnly: true });
      },
    };
  },
});

export const QUANTS: readonly StrategyDef[] = [
  fund('quant-book', 'Kestrel Point', '#58c2d6', 'Квант-фирма. Смотрит, каких заявок в стакане больше, и встаёт на их сторону.'),
  fund('quant-flow', 'Volta Row', '#8fa8ff', 'Квант-фирма. Идёт за теми, кто сейчас нетерпеливее: покупателями или продавцами.'),
  fund('quant-revert', 'Halcyon Loop', '#6fd3a0', 'Квант-фирма. Ждёт, что цена вернётся к средней за две минуты.'),
  fund('quant-trend', 'Arrow Pike', '#f0a36b', 'Квант-фирма. Едет за движением, пока оно сильнее обычной тряски.'),
  fund('quant-mix', 'Nine Quorum', '#e7d36a', 'Квант-фирма. Слушает все модели сразу и больше верит тем, что недавно угадывали.'),
];
