import { describe, expect, it } from 'vitest';
import { EVENTS } from '../src/sim/events/catalog';
import { SCENARIOS } from '../src/sim/events/scenarios';
import { LIVE_MIX } from '../src/sim/mixes';
import { NAMES, TEMPLATES } from '../src/sim/news/templates';
import { buildPopulation } from '../src/sim/population';
import { DEFAULTS, Simulation } from '../src/sim/simulation';

const make = (seed: number, newsEveryMs: number = DEFAULTS.newsEveryMs): Simulation =>
  new Simulation({ ...DEFAULTS, newsEveryMs, seed, spectators: 40, population: buildPopulation(LIVE_MIX, seed) });

const run = (sim: Simulation, sec: number, each?: (sec: number) => void): { low: number; high: number; last: number } => {
  let low = Infinity;
  let high = 0;
  for (let i = 1; i <= sec * 10; i++) {
    sim.step();
    low = Math.min(low, sim.exchange.lastPrice);
    high = Math.max(high, sim.exchange.lastPrice);
    if (i % 10 === 0) {
      each?.(i / 10);
      if (i % 50 === 0) sim.audit();
    }
  }
  return { low, high, last: sim.exchange.lastPrice };
};
const errors = (sim: Simulation): string | null => (sim.desk.slots.some((s) => s.errors > 0) ? sim.desk.lastError : null);

describe('каталог событий', () => {
  it('30 событий в пяти категориях, у каждого сила, длительность и подпись', () => {
    expect(EVENTS.length).toBeGreaterThanOrEqual(25);
    expect(new Set(EVENTS.map((e) => e.id)).size).toBe(EVENTS.length);
    for (const c of ['economy', 'market', 'players', 'tech', 'absurd']) expect(EVENTS.filter((e) => e.category === c).length).toBeGreaterThanOrEqual(5);
    for (const e of EVENTS) {
      expect(e.hint.length).toBeLessThanOrEqual(60);
      expect(e.seconds).toBeGreaterThanOrEqual(e.range[0]);
      expect(e.seconds).toBeLessThanOrEqual(e.range[1]);
    }
  });

  // Каждое событие на полной силе и на обычной, на двух рынках.
  describe.each(EVENTS.map((e) => [e.id, e] as const))('%s', (id, spec) => {
    it.each([
      [31, spec.power],
      [32, 1],
      [33, 0.1],
    ])('seed %i, сила %f: деньги и акции целы, рынок оживает', (seed, power) => {
      const sim = make(seed);
      run(sim, 60);
      const before = sim.exchange.lastPrice;
      const say = sim.trigger({ type: id, power, seconds: spec.seconds });
      expect(say.length).toBeGreaterThan(8);
      // Сама кнопка цену не меняет.
      expect(sim.exchange.lastPrice).toBe(before);
      sim.audit();
      run(sim, spec.seconds + 1);
      expect(sim.events.active).toHaveLength(0);
      expect(sim.exchange.halted).toBe(false);
      run(sim, 60);
      let trades = 0;
      sim.exchange.onTrade(() => trades++);
      const after = run(sim, 60);
      expect(trades).toBeGreaterThan(60);
      expect(after.low).toBeGreaterThan(before * 0.4);
      expect(after.high).toBeLessThan(before * 2.5);
      expect(sim.market.spread).not.toBeNull();
      expect(errors(sim)).toBeNull();
    });
  });

  it('все события разом не ломают рынок', () => {
    const sim = make(77);
    run(sim, 60);
    for (const e of EVENTS) sim.trigger({ type: e.id, power: 1 });
    run(sim, 420);
    let trades = 0;
    sim.exchange.onTrade(() => trades++);
    run(sim, 60);
    expect(trades).toBeGreaterThan(60);
    expect(errors(sim)).toBeNull();
  });

  it('действие видно в сравнении с тем же рынком без события', () => {
    const effect = (id: (typeof EVENTS)[number]['id'], sec: number): number => {
      let sum = 0;
      for (const seed of [41, 42, 43, 44, 45, 46]) {
        const [a, b] = [make(seed, 0), make(seed, 0)];
        run(a, 60);
        run(b, 60);
        expect(a.exchange.lastPrice).toBe(b.exchange.lastPrice);
        a.trigger({ type: id, power: 0.8 });
        const mean = (s: Simulation): number => {
          let x = 0;
          run(s, sec, () => (x += s.exchange.lastPrice));
          return x / sec;
        };
        sum += mean(a) / mean(b) - 1;
      }
      return sum / 6;
    };
    const report: Record<string, number> = {};
    for (const id of ['rate-up', 'recession', 'crash', 'flash-crash', 'bankruptcy', 'bad-news', 'panic', 'whale-sell'] as const) {
      report[id] = effect(id, 40);
      expect(report[id], id).toBeLessThan(-0.0005);
    }
    for (const id of ['rate-down', 'stimulus', 'inflation', 'good-news', 'whale-buy', 'newbies', 'meme', 'greed', 'bubble'] as const) {
      report[id] = effect(id, 40);
      expect(report[id], id).toBeGreaterThan(0.0005);
    }
    console.log(report);
  });
});

describe('правила биржи', () => {
  it('остановка торгов: ни одной сделки, потом рынок открывается', () => {
    const sim = make(5);
    run(sim, 60);
    sim.trigger({ type: 'halt', seconds: 10 });
    let trades = 0;
    sim.exchange.onTrade(() => trades++);
    run(sim, 9);
    expect(trades).toBe(0);
    run(sim, 10);
    expect(trades).toBeGreaterThan(5);
  });

  it('налог поднимает комиссию и снимает её обратно', () => {
    const sim = make(6);
    run(sim, 30);
    sim.trigger({ type: 'tax', power: 1, seconds: 20 });
    expect(sim.exchange.getFees().takerPpm).toBe(12_500);
    run(sim, 21);
    expect(sim.exchange.getFees().takerPpm).toBe(500);
  });

  it('засуха и сговор расширяют спред', () => {
    for (const id of ['drought', 'collusion'] as const) {
      let ratio = 0;
      for (const seed of [51, 52, 53, 54]) {
        const [a, b] = [make(seed, 0), make(seed, 0)];
        run(a, 60);
        run(b, 60);
        a.trigger({ type: id, power: 1, seconds: 40 });
        const mean = (s: Simulation): number => {
          let x = 0;
          run(s, 35, () => (x += s.market.spread ?? 0.01));
          return x;
        };
        ratio += mean(a) / mean(b) / 4;
      }
      expect(ratio, id).toBeGreaterThan(1.15);
    }
  });

  it('банкрот закрывает счёт без акций и позже возвращается', () => {
    const sim = make(9);
    run(sim, 60);
    sim.trigger({ type: 'bankruptcy' });
    run(sim, 60);
    const closed = sim.desk.slots.filter((s) => s.out === 'closed');
    expect(closed).toHaveLength(1);
    expect(closed[0]?.account.shares).toBe(0);
    run(sim, 200);
    expect(sim.desk.slots.some((s) => s.out === 'closed')).toBe(false);
  });

  it('зрители молчат до события и уходят после него', () => {
    const sim = make(10);
    run(sim, 60);
    const guests = sim.desk.slots.filter((s) => s.def.id === 'newbie');
    expect(guests).toHaveLength(40);
    expect(guests.every((s) => s.out === 'dormant' && s.account.tradeCount === 0)).toBe(true);
    sim.trigger({ type: 'newbies', power: 1, seconds: 60 });
    run(sim, 50);
    expect(guests.filter((s) => s.account.tradeCount > 0).length).toBeGreaterThan(20);
    run(sim, 90);
    expect(guests.filter((s) => s.out === 'dormant').length).toBeGreaterThan(35);
  });

  it('ползунки страха и жадности тянут цену в разные стороны', () => {
    let fear = 0;
    let greed = 0;
    for (const seed of [61, 62, 63, 64]) {
      const [a, b, c] = [make(seed, 0), make(seed, 0), make(seed, 0)];
      a.setClimate({ fear: 0.7 });
      c.setClimate({ greed: 0.7 });
      const [x, y, z] = [run(a, 90), run(b, 90), run(c, 90)];
      fear += x.last / y.last - 1;
      greed += z.last / y.last - 1;
    }
    expect(fear).toBeLessThan(-0.01);
    expect(greed).toBeGreaterThan(0.01);
  });

  it('один seed и одни события — один и тот же рынок', () => {
    const go = (): string => {
      const sim = make(12);
      let h = 0;
      sim.exchange.onTrade((t) => (h = (Math.imul(h, 31) + t.price * 7 + t.qty * 13 + t.buyer) | 0));
      for (const [i, e] of EVENTS.entries()) {
        run(sim, 5);
        sim.trigger({ type: e.id, power: 0.3 + (i % 7) / 10 });
      }
      run(sim, 60);
      return `${h}:${sim.news.map((n) => n.headline).join('|')}`;
    };
    expect(go()).toBe(go());
  });
});

describe('сценарии', () => {
  it.each(SCENARIOS.map((s) => [s.name, s] as const))('%s проходит целиком', (_, sc) => {
    const sim = make(15);
    run(sim, 30);
    const end = Math.max(...sc.steps.map((s) => s.at + s.seconds)) + 60;
    run(sim, end, (sec) => {
      for (const s of sc.steps) if (s.at === sec) sim.trigger({ type: s.event, power: s.power, seconds: s.seconds });
    });
    let trades = 0;
    sim.exchange.onTrade(() => trades++);
    run(sim, 30);
    expect(trades).toBeGreaterThan(20);
    expect(errors(sim)).toBeNull();
  });
});

describe('новости', () => {
  it('не меньше 80 разных шаблонов, у слухов есть обе развязки', () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(80);
    expect(new Set(TEMPLATES.map((t) => t.text)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) {
      for (const m of t.text.matchAll(/\{(\w)\}/g)) expect(m[1] === 'n' || (m[1] as string) in NAMES).toBe(true);
      if (t.category === 'rumor') expect(t.rumor && t.rumor.denial !== t.rumor.confirm).toBeTruthy();
    }
  });

  it('каждый слух получает развязку, часть слухов ложная', () => {
    const sim = make(20, 12_000);
    const all: (typeof sim.news)[number][] = [];
    run(sim, 1500, () => {
      for (const n of sim.news) if (n.id > (all.at(-1)?.id ?? 0)) all.push(n);
    });
    const rumors = all.filter((n) => n.kind === 'rumor' && n.time < 1_400_000);
    expect(rumors.length).toBeGreaterThan(5);
    let fake = 0;
    for (const r of rumors) {
      const end = all.find((n) => n.about === r.id && (n.kind === 'denial' || n.kind === 'confirm'));
      expect(end, r.headline).toBeDefined();
      if (!end) continue;
      expect(end.time - r.time).toBeGreaterThan(15_000);
      if (end.kind === 'denial') {
        fake++;
        expect(Math.sign(end.sentiment)).toBe(-Math.sign(r.sentiment));
      }
    }
    expect(fake).toBeGreaterThan(0);
    expect(fake).toBeLessThan(rumors.length);
    for (const n of all) expect(n.headline).not.toMatch(/[{}—]/);
    expect(new Set(all.map((n) => n.category)).size).toBeGreaterThan(6);
  });

  it('ложный дурной слух: цена падает, сразу после опровержения отскакивает', () => {
    let drop = 0;
    let back = 0;
    let n = 0;
    for (let seed = 100; seed < 130; seed++) {
      const [a, b] = [make(seed, 0), make(seed, 0)];
      run(a, 60);
      run(b, 60);
      const rumor = a.report(-1, 0.85, true);
      const gap = (): number => a.exchange.lastPrice / b.exchange.lastPrice - 1;
      let seen: string | null = null;
      let worst = 0;
      for (let s = 0; s < 60 && !seen; s++) {
        run(a, 1);
        run(b, 1);
        worst = Math.min(worst, gap());
        seen = a.news.find((x) => x.about === rumor.id && x.kind !== 'fact')?.kind ?? null;
      }
      if (seen !== 'denial') continue;
      const at = gap();
      // Отскок быстрый: новостные трейдеры выкупают за 5–15 секунд, потом рынок живёт дальше.
      run(a, 8);
      run(b, 8);
      n++;
      drop += worst;
      back += gap() - at;
    }
    expect(n).toBeGreaterThan(8);
    expect(drop / n).toBeLessThan(-0.003);
    expect(back / n).toBeGreaterThan(0.002);
  });
});
