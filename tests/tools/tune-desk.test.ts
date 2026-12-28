import { it } from 'vitest';
import { QuantDesk, SOURCES } from '../../src/sim/desk/quant-desk';

/** Сколько приносят простые манеры игры. Не проверка, а измерение: TUNE=1 npx vitest run tests/tools/tune-desk.test.ts */
it.runIf(process.env.TUNE)('манеры игры', () => {
  const plans = { 'только роботы': false, 'роботы и все блоки': 'all', 'роботы и честные киты': 'honest' } as const;
  for (const [name, blocks] of Object.entries(plans)) {
    const days: number[] = [];
    const by = Object.fromEntries(SOURCES.map((s) => [s, 0])) as Record<string, number>;
    for (let i = 0; i < 12; i++) {
      const d = new QuantDesk(1_000_000, `tune${i}`);
      d.command({ k: 'maker', set: { on: true } });
      d.command({ k: 'alpha', on: true });
      let seen = 0;
      while (!d.done) {
        d.step();
        const r = d.whales.rfq;
        if (!blocks || !r || r.until === seen) continue;
        seen = r.until;
        if (blocks === 'honest' && (r.whale === 'lange' || r.whale === 'ross')) d.command({ k: 'chat', to: r.whale, text: 'пас' });
        else d.command({ k: 'quote', to: r.whale, bid: r.bid, ask: r.ask });
      }
      const rep = d.report();
      days.push(Math.round(rep.pnl / 100));
      for (const l of rep.ledgers) by[l.source] = (by[l.source] ?? 0) + l.pnl / 100 / 12;
    }
    console.log(name, 'среднее, тыс. $:', Math.round(days.reduce((a, b) => a + b, 0) / days.length), days.join(' '), JSON.stringify(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.round(v)]))));
  }
}, 900_000);
