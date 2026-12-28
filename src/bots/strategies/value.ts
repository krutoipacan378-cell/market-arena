import type { BotContext, StrategyDef } from '../types';

/** Уровней лестницы с каждой стороны. */
const LEVELS = 5;
/** Доля капитала, на которую позиция отходит от половины на полном отклонении. */
const SWING = 0.46;
/** С какой доли полного отклонения не ждёт и берёт по рынку. */
const EXTREME = 0.7;
/** Окно длинной средней, баров. Общее для всех, чтобы рынок считал её один раз за бар. */
const LONG = 600;

export const value: StrategyDef = {
  id: 'value',
  name: 'Стоимостной инвестор',
  color: '#3f9a63',
  description: 'Сам решает, сколько стоит актив, покупает дешевле своей оценки и продаёт дороже.',
  params: {
    doubt: { label: 'Разброс личной оценки, %', min: 0.5, max: 8, def: 3 },
    news: { label: 'Чувствительность к новостям, %', min: 1, max: 9, def: 4.2 },
    margin: { label: 'Запас прочности, %', min: 0.2, max: 3, def: 0.7 },
    reach: { label: 'Отклонение для полной ставки, %', min: 3, max: 16, def: 8 },
    pace: { label: 'Сделка за раз, доля капитала', min: 0.01, max: 0.12, def: 0.04 },
    drift: { label: 'Период пересмотра оценки, баров', min: 1000, max: 3000, def: 1800, int: true },
  },
  capital: 3,
  startExposure: 0.5,
  thinkMs: [1200, 4200],
  panicProne: 0.03,
  create(p, seedRng) {
    const baseMargin = (p.margin as number) / 100;
    const baseReach = Math.max((p.reach as number) / 100, baseMargin * 2);
    let margin = baseMargin;
    let reach = baseReach;
    const pace = p.pace as number;
    /** За сколько мс переваривает новость: пока другие паникуют, он ещё считает. */
    const digest = seedRng.range(40_000, 100_000);
    /** Действующая оценка и та, к которой она идёт после новостей. */
    let worth = 0;
    let revised = 0;
    let seenAt = 0;
    let lastNews = 0;
    let lastBar = 0;
    let quotedAt = -1e9;
    let quotedMid = 0;
    let stale = true;

    /** Насколько позиция должна отойти от половины капитала при таком отклонении цены. */
    const tilt = (gap: number): number => (gap < margin ? 0 : SWING * Math.min(1, gap / reach));

    const appraise = (ctx: BotContext): void => {
      const { market: m, rng } = ctx;
      const bar = m.bars(1)[0]?.i ?? 0;
      if (worth === 0) {
        worth = revised = m.last * Math.max(0.5, 1 + (rng.gauss() * (p.doubt as number)) / 100);
        seenAt = m.now;
        // Вышедшие раньше новости уже в цене.
        lastNews = m.news.at(-1)?.id ?? 0;
        lastBar = bar;
        return;
      }
      for (const n of m.news) {
        if (n.id <= lastNews) continue;
        lastNews = n.id;
        // Слуху и его опровержению верит на четверть: они почти гасят друг друга.
        const trust = n.kind === 'rumor' || n.kind === 'denial' ? 0.25 : 1;
        revised *= Math.exp(((n.sentiment * trust * (p.news as number)) / 100) * rng.range(0.7, 1.3));
      }
      // На длинной истории мир меняется и без новостей: оценка очень медленно идёт за средней.
      if (m.barCount > LONG) {
        const miss = m.sma(LONG) / revised - 1;
        // Чем очевиднее ошибка, тем быстрее он её признаёт.
        const hurry = Math.min(8, Math.max(1, (miss / baseReach) ** 2));
        revised *= 1 + miss * Math.min(1, ((bar - lastBar) * hurry) / (p.drift as number));
      }
      // Без новостей (реплей) опора — только цена, и лестница растягивается под её размах.
      const widen = lastNews === 0 ? (m.vol(LONG) * Math.sqrt(LONG) * 1.5) / baseReach : 1;
      const scale = Math.min(6, Math.max(1, widen));
      margin = baseMargin * scale;
      reach = Math.min(0.6, baseReach * scale);
      lastBar = bar;
      worth += (revised - worth) * (1 - Math.exp((seenAt - m.now) / digest));
      seenAt = m.now;
    };

    return {
      onFill() {
        stale = true;
      },
      think(ctx) {
        const { market: m, me } = ctx;
        appraise(ctx);
        // На открытии стакан пуст: глубокая заявка поймала бы случайную продажу и увела цену.
        if (m.barCount < 5) return;
        const gap = 1 - m.mid / worth;
        const far = Math.abs(gap) > reach * EXTREME;
        const moved = Math.abs(m.mid / Math.max(1, quotedMid) - 1) > 0.0015;
        // Глубокая лестница стоит на месте, пока ничего не изменилось.
        if (!stale && !moved && !far && me.orders.length > 0 && m.now - quotedAt < 12_000) return;
        stale = false;
        quotedAt = m.now;
        quotedMid = m.mid;
        ctx.cancelAll();

        for (const side of ['buy', 'sell'] as const) {
          const dir = side === 'buy' ? 1 : -1;
          const place = side === 'buy' ? ctx.buyLimit : ctx.sellLimit;
          // Сколько ещё можно набрать, если считать от нынешней позиции.
          let held = (me.exposure - 0.5) * dir;
          const now = gap * dir;
          const lack = tilt(now) - held;
          if (now >= margin && lack > 0.003) {
            const extreme = now > reach * EXTREME;
            const part = Math.min(lack, pace * (extreme ? 2 : 1));
            if (extreme) {
              const r = side === 'buy' ? ctx.buyMarket(ctx.size(part)) : ctx.sellMarket(ctx.size(part));
              if (r.filled > 0) stale = true;
            } else {
              const touch = (side === 'buy' ? m.bestBid : m.bestAsk) ?? m.last;
              place((touch + m.mid) / 2, ctx.size(part));
            }
            held += part;
          }
          for (let i = 0; i < LEVELS; i++) {
            const off = margin * (reach / margin) ** (i / (LEVELS - 1));
            const price = worth * (1 - off * dir);
            // Уровень уже пройден ценой: им занимается заявка выше.
            if ((m.mid - price) * dir <= m.mid * 0.0005) continue;
            const part = tilt(off * 1.0001) - held;
            if (part < 0.003) continue;
            place(price, ctx.size(part), { postOnly: true });
            held += part;
          }
        }
      },
    };
  },
};
