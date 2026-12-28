import type { StrategyDef } from '../types';

const HOME = 0.4;

export const herd: StrategyDef = {
  id: 'herd',
  name: 'Толпа',
  color: '#f2c879',
  description: 'Смотрит, что делает большинство, и повторяет за ним, обычно с опозданием.',
  params: {
    window: { label: 'Окно наблюдения, с', min: 8, max: 90, def: 25, int: true },
    crowd: { label: 'Перевес толпы в ленте', min: 0.03, max: 0.5, def: 0.1 },
    delay: { label: 'Опоздание, с', min: 0, max: 25, def: 5 },
    size: { label: 'Объём, доля капитала', min: 0.02, max: 0.25, def: 0.08 },
    fatigue: { label: 'Усталость от сделки', min: 0.1, max: 1, def: 0.35 },
    maxExposure: { label: 'Максимум в акциях', min: 0.5, max: 0.95, def: 0.8 },
  },
  capital: 0.6,
  startExposure: HOME,
  thinkMs: [1500, 5000],
  panicProne: 0.7,
  create(p) {
    const n = p.window as number;
    let dir = 0;
    let since = 0;
    /** 0 — полон сил, 1 — устал и не торгует. */
    let tired = 0;
    let lastThink = 0;
    return {
      think(ctx) {
        const { market: m, me, rng } = ctx;
        tired = Math.max(0, tired - (m.now - lastThink) / 90_000);
        lastThink = m.now;
        if (m.barCount < n) return;

        const flow = m.flow(n);
        const move = m.ret(n);
        // Рост должен быть заметен на глаз, иначе толпа его не видит.
        const seen = (m.std(120) / m.last) * 0.6;
        // Громкую новость толпа обсуждает и повторяет её с опозданием, не проверяя.
        const n1 = m.news.at(-1);
        const talk = n1 && m.now - n1.time < 25_000 && Math.abs(n1.sentiment) > (n1.kind === 'rumor' ? 0.35 : 0.5) ? Math.sign(n1.sentiment) : 0;
        const now = talk !== 0 ? talk : flow > (p.crowd as number) && move > seen ? 1 : flow < -(p.crowd as number) && move < -seen ? -1 : 0;
        if (now !== dir) {
          dir = now;
          since = m.now;
        }
        ctx.cancelAll();
        const age = (m.now - since) / 1000 - (p.delay as number);
        if (dir !== 0) {
          if (age < 0) return;
          // Чем дольше и сильнее движение, тем заразительнее.
          const pull = Math.min(1, 0.25 + age / 30 + Math.abs(move) * 20) * (1 - tired);
          if (!rng.chance(pull)) return;
          const q = ctx.size((p.size as number) * (0.6 + pull));
          const r =
            dir > 0
              ? me.exposure < (p.maxExposure as number)
                ? ctx.buyMarket(q)
                : null
              : me.exposure > 0.08
                ? ctx.sellMarket(q)
                : null;
          if (r && r.filled > 0) tired = Math.min(1, tired + (p.fatigue as number));
          return;
        }
        // Толпа разошлась: понемногу возвращается к привычной доле.
        const gap = HOME - me.exposure;
        if (Math.abs(gap) < 0.05 || !rng.chance(0.4)) return;
        const q = ctx.size(Math.min(0.04, Math.abs(gap)));
        if (gap > 0) ctx.buyLimit(m.bestBid ?? m.last, q);
        else ctx.sellLimit(m.bestAsk ?? m.last, q);
      },
    };
  },
};
