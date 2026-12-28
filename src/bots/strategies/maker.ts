import type { StrategyDef } from '../types';

export const maker: StrategyDef = {
  id: 'maker',
  name: 'Маркет-мейкер',
  color: '#7fb2d9',
  description: 'Одновременно ставит покупку и продажу и зарабатывает на разнице между ними.',
  params: {
    width: { label: 'Половина спреда, б.п.', min: 5, max: 40, def: 14 },
    volMult: { label: 'Расширение при волатильности', min: 0.3, max: 5, def: 1.6 },
    skew: { label: 'Сдвиг из-за запаса', min: 0.2, max: 4, def: 1.4 },
    size: { label: 'Объём, доля капитала', min: 0.005, max: 0.1, def: 0.022 },
    layers: { label: 'Уровней с каждой стороны', min: 1, max: 5, def: 3, int: true },
  },
  capital: 2.5,
  startExposure: 0.5,
  thinkMs: [500, 1400],
  panicProne: 0,
  create(p) {
    let anchor = 0;
    let quotedAt = -1e9;
    return {
      onFill() {
        anchor = 0;
      },
      think(ctx) {
        const { market: m, me, rng } = ctx;
        const width = (p.width as number) / 10_000 + (p.volMult as number) * m.vol(20);
        // Справедливая цена: середина стакана, сглаженная последней сделкой.
        const fair = m.mid * 0.7 + m.last * 0.3;
        // Котировки живут, пока цена не ушла: так заявки сохраняют место в очереди.
        const moved = anchor === 0 || Math.abs(fair / anchor - 1) > width * 0.35;
        if (!moved && m.now - quotedAt < 6000) return;
        anchor = fair;
        quotedAt = m.now;
        ctx.cancelAll();
        const lean = (me.exposure - 0.5) * 2 * (p.skew as number) * width;
        const center = fair * (1 - lean);
        const base = ctx.size(p.size as number);
        const layers = p.layers as number;
        for (let i = 0; i < layers; i++) {
          const off = width * (1 + i * 0.9) * rng.range(0.85, 1.15);
          const q = base * (1 + i * 0.6);
          ctx.buyLimit(Math.floor(center * (1 - off)), q, { postOnly: true });
          ctx.sellLimit(Math.ceil(center * (1 + off)), q, { postOnly: true });
        }
      },
    };
  },
};
