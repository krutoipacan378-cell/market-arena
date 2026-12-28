import type { StrategyDef } from '../types';

export const bookreader: StrategyDef = {
  id: 'bookreader',
  name: 'Читатель стакана',
  color: '#8f7fe0',
  description: 'Смотрит, кого в стакане больше: покупателей или продавцов, и встаёт на сторону большинства.',
  params: {
    levels: { label: 'Глубина взгляда, уровней', min: 2, max: 15, def: 6, int: true },
    memory: { label: 'Сглаживание, с', min: 1, max: 40, def: 8 },
    trigger: { label: 'Перевес для входа', min: 0.05, max: 0.7, def: 0.2 },
    size: { label: 'Объём, доля капитала', min: 0.02, max: 0.25, def: 0.07 },
    rest: { label: 'Пауза после сделки, с', min: 1, max: 40, def: 8 },
    maxTilt: { label: 'Предел перевеса', min: 0.1, max: 0.5, def: 0.3 },
  },
  capital: 1,
  startExposure: 0.5,
  thinkMs: [600, 1800],
  panicProne: 0.2,
  create(p) {
    let smooth = 0;
    let seenAt = 0;
    let restUntil = 0;
    return {
      onFill(f) {
        restUntil = Math.max(restUntil, f.time + (p.rest as number) * 1000);
      },
      think(ctx) {
        const { market: m, me } = ctx;
        // Сначала снять свои заявки, чтобы не принять их за чужой перевес.
        ctx.cancelAll();
        const n = p.levels as number;
        const deep = m.depth('buy', 2).length > 1 && m.depth('sell', 2).length > 1;
        // Один уровень ничего не говорит о намерениях: остаются поток и последние бары.
        const raw = deep
          ? m.imbalance(n)
          : Math.max(-1, Math.min(1, m.flow(5) * 0.6 + (m.ret(5) / (m.vol(60) * Math.sqrt(5))) * 0.25));
        const dt = Math.min(10, (m.now - seenAt) / 1000);
        seenAt = m.now;
        smooth += (raw - smooth) * (1 - Math.exp(-dt / (p.memory as number)));
        if (m.now < restUntil) return;

        const trigger = p.trigger as number;
        // Насколько явным должен быть перевес, чтобы платить за срочность.
        const urgent = trigger * 3 * Math.max(1, m.fees.takerPpm / 500);
        const tilt = me.exposure - 0.5;
        const cap = p.maxTilt as number;
        const q = ctx.size(p.size as number);
        const bid = m.bestBid ?? m.last;
        const ask = m.bestAsk ?? m.last;
        if (smooth > trigger && tilt < cap) {
          // Встаёт первым в очередь. При подавляющем перевесе ждать некогда.
          if (smooth > urgent) ctx.buyLimit(ask, q, { ioc: true });
          else ctx.buyLimit(bid + 1, q, { postOnly: true });
        } else if (smooth < -trigger && tilt > -cap) {
          if (smooth < -urgent) ctx.sellLimit(bid, q, { ioc: true });
          else ctx.sellLimit(ask - 1, q, { postOnly: true });
        } else if (Math.abs(smooth) < trigger * 0.6 && Math.abs(tilt) > 0.08) {
          // Перевеса больше нет: возвращается к половине в акциях.
          if (tilt > 0) ctx.sellLimit(ask, q, { postOnly: true });
          else ctx.buyLimit(bid, q, { postOnly: true });
        }
      },
    };
  },
};
