import type { MarketView, StrategyDef } from '../types';

/**
 * Напор ленты: > 0 — крупно покупают, < 0 — продают.
 * 1 означает «заметно», всё ниже — обычный шум.
 */
function pressure(m: MarketView, bigness: number): number {
  const tape = m.trades(80);
  if (tape.length >= 15) {
    let sum = 0;
    for (const t of tape) sum += t.qty;
    const usual = sum / tape.length;
    let big = 0;
    let run = 0;
    let runSide = 0;
    let alive = true;
    for (let i = tape.length - 1; i >= 0; i--) {
      const t = tape[i];
      if (!t || m.now - t.time > 4000) break;
      const s = t.taker === 'buy' ? 1 : -1;
      if (t.qty > usual * bigness) big += (s * t.qty) / (usual * bigness);
      // Серия: сколько последних сделок подряд прошли в одну сторону.
      if (runSide === 0) runSide = s;
      if (alive && s === runSide) run++;
      else alive = false;
    }
    return big * 0.5 + (run > 5 ? (runSide * run) / 12 : 0);
  }
  // Ленты нет (реплей): ищем всплеск объёма в последних барах.
  if (m.barCount < 20) return 0;
  const usual = m.volume(60) / Math.min(60, m.barCount);
  if (!(usual > 0)) return 0;
  const burst = m.volume(2) / 2 / (usual * bigness * 0.45);
  const move = m.ret(2) / (m.vol(60) * Math.SQRT2);
  const side = Math.max(-1, Math.min(1, m.flow(2) * 2 + move * 0.5));
  return burst * side;
}

export const tape: StrategyDef = {
  id: 'tape',
  name: 'Читатель ленты',
  color: '#c7a0c9',
  description: 'Замечает в ленте крупные сделки и серии в одну сторону и ненадолго пристраивается следом.',
  params: {
    bigness: { label: 'Крупная сделка, раз от обычной', min: 1.5, max: 10, def: 3.5 },
    trigger: { label: 'Напор для входа', min: 0.4, max: 4, def: 1.2 },
    hold: { label: 'Держать, с', min: 3, max: 60, def: 15 },
    size: { label: 'Объём, доля капитала', min: 0.03, max: 0.3, def: 0.1 },
    rest: { label: 'Пауза после выхода, с', min: 2, max: 60, def: 16 },
  },
  capital: 1,
  startExposure: 0.45,
  thinkMs: [500, 1600],
  panicProne: 0.2,
  create(p) {
    // Сделка «следом»: сколько куплено (> 0) или продано (< 0) сверх обычного запаса.
    let pos = 0;
    let exitAt = 0;
    let restUntil = 0;
    return {
      onFill(f) {
        pos += f.side === 'buy' ? f.qty : -f.qty;
      },
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        if (pos > me.shares) pos = me.shares;
        // Такой объём сам он не набирал (паника, срочная продажа): считает его новым запасом.
        if (Math.abs(pos) > ctx.size((p.size as number) * 3)) pos = 0;
        const hold = (p.hold as number) * 1000;

        if (pos !== 0) {
          if (m.now < exitAt) return;
          // Сначала пробует выйти лимиткой, потом по рынку.
          const late = m.now > exitAt + hold;
          const qty = Math.abs(pos);
          const r =
            pos > 0
              ? late
                ? ctx.sellLimit((m.bestBid ?? m.last) * 0.998, qty, { ioc: true })
                : ctx.sellLimit((m.bestAsk ?? m.last + 1) - 1, qty, { postOnly: true })
              : late
                ? ctx.buyLimit((m.bestAsk ?? m.last) * 1.002, qty, { ioc: true })
                : ctx.buyLimit((m.bestBid ?? m.last - 1) + 1, qty, { postOnly: true });
          if (r.reason === 'no-cash' || r.reason === 'no-shares') pos = 0;
          restUntil = m.now + (p.rest as number) * 1000;
          return;
        }

        if (m.now < restUntil) return;
        const force = pressure(m, p.bigness as number);
        // Дорогая комиссия — нужен более явный сигнал.
        const trigger = (p.trigger as number) * Math.max(1, m.fees.takerPpm / 500);
        if (Math.abs(force) < trigger) return;
        const buy = force > 0;
        if (buy ? me.exposure > 0.85 : me.exposure < 0.1) return;
        const q = ctx.size((p.size as number) * Math.min(1.5, Math.abs(force) / trigger));
        const r = buy
          ? ctx.buyLimit(m.bestAsk ?? m.last, q, { ioc: true })
          : ctx.sellLimit(m.bestBid ?? m.last, q, { ioc: true });
        if (r.filled > 0) exitAt = m.now + hold * ctx.rng.range(0.7, 1.3);
      },
    };
  },
};
