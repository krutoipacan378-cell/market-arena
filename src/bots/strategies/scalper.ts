import type { StrategyDef } from '../types';

export const scalper: StrategyDef = {
  id: 'scalper',
  name: 'Скальпер',
  color: '#8fd0d8',
  description: 'Втискивается внутрь широкого спреда, ловит пару центов и сразу выходит.',
  params: {
    minSpread: { label: 'Минимальный спред, б.п.', min: 3, max: 30, def: 7 },
    profit: { label: 'Прибыль со сделки, б.п.', min: 2, max: 30, def: 6 },
    stop: { label: 'Стоп, σ за 10 с', min: 0.5, max: 6, def: 2.2 },
    hold: { label: 'Держать не дольше, с', min: 3, max: 60, def: 14 },
    size: { label: 'Объём, доля капитала', min: 0.01, max: 0.2, def: 0.06 },
  },
  capital: 0.9,
  startExposure: 0.5,
  thinkMs: [300, 900],
  panicProne: 0.1,
  create(p) {
    // Открытая позиция сверх обычного запаса: > 0 — купил и ждёт продажи, < 0 — наоборот.
    let pos = 0;
    let entry = 0;
    let openedAt = 0;
    let restUntil = 0;
    return {
      onFill(f) {
        const signed = f.side === 'buy' ? f.qty : -f.qty;
        const next = pos + signed;
        if (pos === 0 || pos * next < 0) {
          entry = f.price;
          openedAt = f.time;
        } else if (Math.abs(next) > Math.abs(pos)) {
          entry = (entry * Math.abs(pos) + f.price * f.qty) / Math.abs(next);
        }
        pos = next;
      },
      think(ctx) {
        const { market: m, me } = ctx;
        if (pos > me.shares) pos = me.shares;
        // Такой объём сам он не набирал (паника, срочная продажа): считает его новым запасом.
        if (Math.abs(pos) > ctx.size((p.size as number) * 3)) pos = 0;

        if (pos !== 0) {
          const long = pos > 0;
          const dir = long ? 1 : -1;
          const qty = Math.abs(pos);
          const age = (m.now - openedAt) / 1000;
          const hold = p.hold as number;
          const risk = Math.max((p.stop as number) * m.vol(60) * Math.sqrt(10), (m.spread ?? 0.001) * 1.2);
          ctx.cancelAll();
          if (dir * (m.mid / entry - 1) < -risk || age > hold * 2) {
            const r = long
              ? ctx.sellLimit(m.bestBid ?? m.last, qty, { ioc: true })
              : ctx.buyLimit(m.bestAsk ?? m.last, qty, { ioc: true });
            restUntil = m.now + hold * 250;
            // Не на что закрыться (нет денег или акций): считаем остаток обычным запасом.
            if (r.reason === 'no-cash' || r.reason === 'no-shares') pos = 0;
            return;
          }
          const profit = Math.max((p.profit as number) / 10_000, m.vol(60) * 0.5);
          const goal = entry * (1 + dir * profit);
          if (long) {
            const front = (m.bestAsk ?? goal) - 1;
            // Засиделся — готов выйти по лучшей цене очереди, даже без прибыли.
            ctx.sellLimit(age > hold ? front : Math.max(Math.ceil(goal), front), qty, { postOnly: true });
          } else {
            const front = (m.bestBid ?? goal) + 1;
            const r = ctx.buyLimit(age > hold ? front : Math.min(Math.floor(goal), front), qty, { postOnly: true });
            if (r.reason === 'no-cash') pos = 0;
          }
          return;
        }

        if (m.now < restUntil) return;
        const mine = me.orders;
        const wide = (p.minSpread as number) / 10_000;
        const spreadOk = m.spread !== null && m.spread >= wide;
        // Уже первый в очереди: место не бросаем.
        if (spreadOk && mine.some((o) => o.price === (o.side === 'buy' ? m.bestBid : m.bestAsk))) return;
        ctx.cancelAll();
        const bid = m.bestBid;
        const ask = m.bestAsk;
        if (bid === null || ask === null) return;
        const q = ctx.size(p.size as number);
        // Стакан в один уровень (реплей): втиснуться некуда, ловит короткие уколы цены чуть в стороне.
        if (m.depth('buy', 2).length < 2 && m.depth('sell', 2).length < 2) {
          const off = Math.max(wide / 2, m.vol(60) * 0.8);
          if (me.exposure < 0.8) ctx.buyLimit(Math.floor(m.mid * (1 - off)), q, { postOnly: true });
          if (me.exposure > 0.2) ctx.sellLimit(Math.ceil(m.mid * (1 + off)), q, { postOnly: true });
          return;
        }
        if ((ask - bid) / m.mid < wide) return;
        // Сторону выбирает поток сделок и собственный запас.
        const lean = m.flow(5) * 0.5 + (0.5 - me.exposure) * 1.5 + ctx.rng.range(-0.4, 0.4);
        if (lean > 0) ctx.buyLimit(bid + 1, q, { postOnly: true });
        else ctx.sellLimit(ask - 1, q, { postOnly: true });
      },
    };
  },
};
