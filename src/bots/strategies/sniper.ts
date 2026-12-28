import type { DepthLevel, MarketView, StrategyDef } from '../types';

const clamp = (v: number, a: number): number => Math.max(-a, Math.min(a, v));

/** Средневзвешенная цена уровней. */
const vwap = (l: readonly DepthLevel[]): number => {
  let q = 0;
  let s = 0;
  for (const x of l) {
    q += x.qty;
    s += x.qty * x.price;
  }
  return s / q;
};

/** Справедливая цена по публичным данным: без новостей и потока. */
function anchorPrice(m: MarketView): number {
  const bids = m.depth('buy', 6);
  const asks = m.depth('sell', 6);
  const b = bids[0];
  const a = asks[0];
  if (!b || !a) return m.last;
  // Микроцена: тонкую сторону стакана скоро съедят.
  const micro = (a.price * b.qty + b.price * a.qty) / (a.qty + b.qty);
  let fair = micro;
  if (bids.length > 2 && asks.length > 2) {
    // Середина «второго эшелона» выдаёт одинокую котировку, которая осталась на старом месте.
    const second = (vwap(bids.slice(1)) + vwap(asks.slice(1))) / 2;
    // Сдвиг ограничен: далёкая крупная заявка не должна сбивать оценку.
    fair = micro + clamp((second - micro) * 0.65, m.mid * 0.004);
  }
  const tape = m.trades(8);
  const t0 = m.now - 3000;
  let q = 0;
  let s = 0;
  for (const t of tape) {
    if (t.time < t0) continue;
    q += t.qty;
    s += t.qty * t.price;
  }
  return q > 0 ? fair * 0.75 + (s / q) * 0.25 : fair;
}

const HORIZON = 8;

/**
 * Учится на ходу, какая доля отклонения от минутной средней отыгрывается за HORIZON баров.
 * > 0 — рынок возвращается, < 0 — продолжает движение. Смотрит только на уже прошедшие бары.
 */
function pullback() {
  const past: { bar: number; dev: number; mid: number }[] = [];
  let n = 0;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let seen = -1;
  return (m: MarketView): number => {
    if (m.barCount < 30) return 0;
    const dev = m.sma(60) / m.mid - 1;
    // Номер бара берётся по часам рынка: длина истории после обрезки перестаёт расти.
    const bar = Math.floor(m.now / 1000);
    if (bar !== seen) {
      seen = bar;
      past.push({ bar: seen, dev, mid: m.mid });
      for (let o = past[0]; o && seen - o.bar >= HORIZON; o = past[0]) {
        past.shift();
        const move = m.mid / o.mid - 1;
        n = n * 0.995 + 1;
        xx = xx * 0.995 + o.dev ** 2;
        xy = xy * 0.995 + o.dev * move;
        yy = yy * 0.995 + move ** 2;
      }
    }
    if (n < 20 || xx === 0 || xy === 0) return 0;
    const k = xy / xx;
    // Наблюдения перекрываются, поэтому независимых в HORIZON раз меньше. Сомнительный сигнал обнуляется.
    const doubt = Math.max(0, yy / xx - k * k) / (n / HORIZON);
    return dev * Math.max(-0.3, Math.min(0.8, k)) * Math.max(0, 1 - (2 * doubt) / (k * k));
  };
}

export const sniper: StrategyDef = {
  id: 'sniper',
  name: 'Снайпер котировок',
  color: '#d56fd8',
  description: 'Ищет котировки, которые забыли передвинуть, и забирает их раньше хозяина.',
  params: {
    edge: { label: 'Запас над комиссией, б.п.', min: 1, max: 25, def: 3 },
    news: { label: 'Вера в новости, б.п.', min: 0, max: 150, def: 25 },
    pull: { label: 'Вера в возврат цены', min: 0, max: 1.5, def: 1 },
    flow: { label: 'Вес потока сделок, σ', min: 0, max: 4, def: 0.3 },
    size: { label: 'Объём, доля капитала', min: 0.02, max: 0.4, def: 0.12 },
    limit: { label: 'Предел перевеса', min: 0.1, max: 0.5, def: 0.35 },
  },
  capital: 1.4,
  startExposure: 0.5,
  thinkMs: [200, 700],
  panicProne: 0,
  create(p) {
    const learn = pullback();
    let restUntil = 0;
    let playedNews = 0;
    let quoted = 0;
    let quotedAt = -1e9;
    return {
      onFill() {
        quoted = 0;
      },
      think(ctx) {
        const { market: m, me } = ctx;
        const bid = m.bestBid;
        const ask = m.bestAsk;
        if (bid === null || ask === null) return;

        let shift = (p.flow as number) * m.vol(60) * m.flow(3);
        shift += (p.pull as number) * learn(m);
        const n = m.news.at(-1);
        // На одну новость — один выстрел, и только в первые секунды: дальше она уже в цене.
        const fresh = n !== undefined && n.id !== playedNews && m.now - n.time < 3000;
        if (fresh) shift += (n.sentiment * (p.news as number)) / 10_000;
        const fair = anchorPrice(m) * (1 + shift);

        // Чем сильнее качает рынок, тем больше нужен запас на ошибку оценки.
        const cost = m.fees.takerPpm / 1_000_000 + (p.edge as number) / 10_000 + m.vol(60) * 0.4;
        const tilt = me.exposure - 0.5;
        const cap = p.limit as number;
        if (m.now >= restUntil) {
          const up = fair / ask - 1;
          const down = bid / fair - 1;
          const side = up > cost && tilt < cap ? 'buy' : down > cost && tilt > -cap ? 'sell' : null;
          if (side) {
            ctx.cancelAll();
            const gain = side === 'buy' ? up : down;
            const q = ctx.size((p.size as number) * Math.min(2, gain / cost));
            // IOC до цены, где ещё остаётся запас: хвост заявки в стакане не нужен.
            const r =
              side === 'buy'
                ? ctx.buyLimit(Math.floor(fair * (1 - cost)), q, { ioc: true })
                : ctx.sellLimit(Math.ceil(fair * (1 + cost)), q, { ioc: true });
            if (r.filled > 0) {
              restUntil = m.now + 800;
              if (fresh) playedNews = n.id;
            }
            quoted = 0;
            return;
          }
        }

        // Перевес закрывает терпеливо, лимитками возле справедливой цены.
        if (Math.abs(tilt) < 0.04) {
          if (me.orders.length > 0) ctx.cancelAll();
          return;
        }
        if (quoted > 0 && Math.abs(fair / quoted - 1) < 0.0004 && m.now - quotedAt < 5000) return;
        ctx.cancelAll();
        quoted = fair;
        quotedAt = m.now;
        const q = Math.min(ctx.size((p.size as number) * 0.7), ctx.size(Math.abs(tilt)));
        if (tilt > 0) ctx.sellLimit(Math.max((m.bestBid ?? bid) + 1, Math.ceil(fair * 1.0002)), q, { postOnly: true });
        else ctx.buyLimit(Math.min((m.bestAsk ?? ask) - 1, Math.floor(fair * 0.9998)), q, { postOnly: true });
      },
    };
  },
};
