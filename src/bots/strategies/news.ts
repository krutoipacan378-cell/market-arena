import type { StrategyDef } from '../types';

const NEUTRAL = 0.45;

export const news: StrategyDef = {
  id: 'news',
  name: 'Новостной трейдер',
  color: '#e58fc0',
  description: 'Первым читает новости и торгует, пока остальные ещё не поняли, что случилось.',
  params: {
    trust: { label: 'Вера в новость', min: 0.2, max: 1.5, def: 0.75 },
    reach: { label: 'Ожидаемый ход цены, %', min: 0.2, max: 4, def: 1 },
    hurry: { label: 'Скорость входа', min: 0.05, max: 0.8, def: 0.35 },
    hold: { label: 'Держать позицию, с', min: 20, max: 90, def: 45 },
    noise: { label: 'Порог важности новости', min: 0, max: 0.6, def: 0.2 },
    check: { label: 'Осторожность со слухами', min: 0, max: 1, def: 0.5 },
  },
  capital: 1.3,
  startExposure: NEUTRAL,
  thinkMs: [300, 1200],
  panicProne: 0.05,
  create(p, rng) {
    // Одни торгуют слух сразу, другие ждут подтверждения или опровержения.
    const waits = (p.check as number) > 0.5;
    let seen = 0;
    let passiveAt = 0;
    /** Разыгрываемая новость: целевая доля акций, предел цены и сроки. */
    let play: { target: number; limit: number; entryUntil: number; exitAt: number } | null = null;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        const fresh = m.news.at(-1);
        if (fresh && fresh.id > seen) {
          seen = fresh.id;
          const age = m.now - fresh.time;
          const s = Math.max(-1, Math.min(1, fresh.sentiment));
          if (age < 10_000 && !(waits && fresh.kind === 'rumor') && Math.abs(s) >= (p.noise as number)) {
            // Предел считается от цены до новости: опоздавший не гонится за ушедшим рынком.
            const before = m.trades(200).filter((t) => t.time < fresh.time).at(-1)?.price ?? m.last;
            const room = s > 0 ? 0.95 - NEUTRAL : NEUTRAL - 0.03;
            const push = Math.max(-1, Math.min(1, s * (p.trust as number)));
            play = {
              target: NEUTRAL + push * room,
              limit: before * (1 + (s * (p.reach as number)) / 100),
              entryUntil: m.now + 9000,
              exitAt: m.now + (p.hold as number) * 1000 * rng.range(0.75, 1.25),
            };
            ctx.cancelAll();
          }
        }

        if (play && m.now < play.exitAt) {
          if (m.now > play.entryUntil) return;
          const gap = play.target - me.exposure;
          if (Math.abs(gap) < 0.02) return;
          const q = ctx.size(Math.max(0.02, Math.abs(gap) * (p.hurry as number)));
          if (gap > 0) ctx.buyLimit(play.limit, q, { ioc: true });
          else ctx.sellLimit(play.limit, q, { ioc: true });
          return;
        }
        if (play) {
          play = null;
          passiveAt = 0;
        }

        // Новость отыграна: лимитками у рынка возвращается к нейтральной доле.
        if (m.now < passiveAt) return;
        passiveAt = m.now + rng.range(4000, 9000);
        ctx.cancelAll();
        const gap = NEUTRAL - me.exposure;
        if (Math.abs(gap) > 0.08) {
          const q = ctx.size(Math.min(0.045, Math.abs(gap) * 0.25));
          if (gap > 0) ctx.buyLimit(m.bestBid ?? m.last, q);
          else ctx.sellLimit(m.bestAsk ?? m.last, q);
          return;
        }
        // В тишине держит две скромные заявки поодаль от цены.
        const off = Math.max(0.001, m.vol(60) * 5);
        if (gap > -0.05) ctx.buyLimit(m.mid * (1 - off), ctx.size(0.015), { postOnly: true });
        if (gap < 0.05) ctx.sellLimit(m.mid * (1 + off), ctx.size(0.015), { postOnly: true });
      },
    };
  },
};
