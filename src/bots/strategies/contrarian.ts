import type { StrategyDef } from '../types';

const NEUTRAL = 0.5;

export const contrarian: StrategyDef = {
  id: 'contrarian',
  name: 'Контрарианец',
  color: '#8fc46a',
  description: 'Ждёт, пока толпа выдохнется, и встаёт против неё.',
  params: {
    window: { label: 'Окно движения, с', min: 15, max: 180, def: 50, int: true },
    stretch: { label: 'Сила движения, σ', min: 0.4, max: 3, def: 1.1 },
    fade: { label: 'Ослабление потока', min: 0.1, max: 1, def: 0.7 },
    size: { label: 'Объём, доля капитала', min: 0.03, max: 0.3, def: 0.1 },
    patience: { label: 'Пауза между частями, с', min: 2, max: 40, def: 8 },
  },
  capital: 1.3,
  startExposure: NEUTRAL,
  thinkMs: [1000, 3200],
  panicProne: 0.05,
  create(p) {
    const n = p.window as number;
    const slow = n * 3;
    let restUntil = 0;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        if (m.barCount < Math.min(n, 30) || m.now < restUntil) return;
        const move = m.ret(n);
        // Вход по рынку, выход лимиткой: полспреда и две комиссии.
        const cost = (m.fees.takerPpm + m.fees.makerPpm) / 1_000_000 + (m.spread ?? 0.002) / 2;
        const need = Math.max(((p.stretch as number) * m.std(slow)) / m.last, cost);
        const dir = Math.sign(move);
        // Толпа побежала за новостью: ждёт немного и встаёт против, слухам не верит особенно.
        const n1 = m.news.at(-1);
        const age = n1 ? m.now - n1.time : Infinity;
        const crowded = n1 !== undefined && age > 6000 && age < 30_000 && n1.sentiment * dir > 0.3 && n1.kind !== 'confirm';
        const long = m.flow(n) * dir;
        const short = m.flow(Math.max(3, n / 6)) * dir;
        const step = (p.patience as number) * 1000;
        ctx.cancelAll();

        // Истощение: цена ушла далеко, но свежий поток слабее того, что её двигал.
        const exhausted = long > 0 && short < long * (p.fade as number);
        if (Math.abs(move) > need && (exhausted || (crowded && n1.kind === 'rumor'))) {
          const q = ctx.size((p.size as number) * Math.min(2.5, Math.abs(move) / need));
          if (dir < 0 && me.exposure < 0.93) ctx.buyLimit(m.bestAsk ?? m.last, q);
          else if (dir > 0 && me.exposure > 0.07) ctx.sellLimit(m.bestBid ?? m.last, q);
          restUntil = m.now + step;
          return;
        }

        // Цена вернулась к средней: ставка сыграла, перевес закрывается.
        const tilt = me.exposure - NEUTRAL;
        if (Math.abs(tilt) < 0.04) return;
        const mean = m.sma(slow);
        const q = ctx.size(Math.min(p.size as number, Math.abs(tilt)));
        if (tilt > 0) ctx.sellLimit(Math.max(mean, m.mid), q);
        else ctx.buyLimit(Math.min(mean, m.mid), q);
        restUntil = m.now + step / 2;
      },
    };
  },
};
