import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultParams, mutate, STRATEGIES } from '../src/bots/registry';
import { Rng } from '../src/core/rng';
import { buildDebrief, type DebriefInput, type FillRecord } from '../src/sim/debrief';
import { Evolution, GENERATION_MS } from '../src/sim/evolution';
import { HistoricalVenue } from '../src/sim/historical-venue';
import { MakerGame } from '../src/sim/maker-game';
import { LEVELS, LIVE_MIX } from '../src/sim/mixes';
import { buildPopulation } from '../src/sim/population';
import { DEFAULTS, Simulation } from '../src/sim/simulation';
import { type FromWorker, type HistoryMeta, PLAYER_ID } from '../src/worker/protocol';
import { type HistoryFile, LiveSession, ReplaySession } from '../src/worker/sessions';

const load = (file: string): HistoryFile => JSON.parse(readFileSync(`public/data/${file}`, 'utf8')) as HistoryFile;
const index = JSON.parse(readFileSync('public/data/index.json', 'utf8')) as HistoryMeta[];

function game(seed: string, level: 'easy' | 'normal' | 'hard'): MakerGame {
  const L = LEVELS[level];
  const sim = new Simulation({ ...DEFAULTS, seed, newsEveryMs: L.newsEveryMs, population: buildPopulation(L.mix, seed) });
  while (sim.now < 60_000) sim.step();
  return new MakerGame(sim, L, PLAYER_ID, seed);
}

describe('режим «Игрок»', () => {
  it.each(['easy', 'normal', 'hard'] as const)('%s: прибыль сходится по слагаемым, балансы целы', (level) => {
    const g = game('a1', level);
    g.quote({ bid: Math.round(g.mark - 6), ask: Math.round(g.mark + 6), size: 40 });
    g.setFollow(true);
    let i = 0;
    while (!g.done) {
      g.step();
      if (++i === 1500) g.flatten();
      if (i % 200 === 0) g.sim.audit();
    }
    const d = g.debrief();
    expect(d.spread + d.inventory + d.hold - d.fees).toBeCloseTo(d.pnl, 3);
    expect(d.equity - d.startEquity).toBeCloseTo(d.pnl, 3);
    expect(d.result).toBeCloseTo(d.spread + d.inventory - d.fees, 3);
    expect(g.surplus + g.shortage).toBeCloseTo(d.inventory, 3);
    expect(d.curve.at(-1)?.pnl).toBeCloseTo(d.result, 3);
    expect(d.fillCount).toBeGreaterThan(10);
    expect(d.uptime).toBeGreaterThan(level === 'hard' ? 0.2 : 0.5);
    // Разбор ссылается только на настоящие сделки.
    const ids = new Set(g.fills.map((f) => f.id));
    for (const t of [...d.best, ...d.worst]) expect(ids.has(t.id)).toBe(true);
    if (d.beatenBy) {
      const mine = g.fills.filter((f) => f.botId === d.beatenBy?.botId);
      expect(mine).toHaveLength(d.beatenBy.trades);
    }
    expect(d.advice.length).toBeGreaterThan(20);
  });

  it('котировки: отказ на перевёрнутых ценах, сдвиг от немедленного исполнения, лимит денег', () => {
    const g = game('b2', 'easy');
    expect(g.quote({ bid: 10_100, ask: 10_000, size: 5 })).toMatch(/ниже/);
    expect(g.quote({ bid: 0, ask: 10_000, size: 5 })).toMatch(/больше нуля/);
    const note = g.quote({ bid: 20_000, ask: 20_001, size: 5 });
    expect(note).toMatch(/подвинута/);
    expect(g.fills).toHaveLength(0);
    expect(g.quote({ bid: 5000, ask: 15_000, size: 100_000 })).toMatch(/хватило/);
    g.sim.audit();
    g.cancel();
    expect(g.sim.exchange.ordersOf(PLAYER_ID)).toHaveLength(0);
    expect(g.account.reservedCash).toBe(0);
  });

  it('разбор без сделок честно говорит, что сделок не было', () => {
    const g = game('c3', 'easy');
    while (!g.done) g.step();
    const d = g.debrief();
    expect(d.fillCount).toBe(0);
    expect(d.beatenBy).toBeNull();
    expect(d.advice).toMatch(/не держал заявки/);
    expect(d.pnl).toBeCloseTo(d.hold, 6);
    expect(d.result).toBeCloseTo(0, 6);
  });

  describe('совет в разборе', () => {
    const one = (o: Partial<DebriefInput['totals']>, more: Partial<DebriefInput> = {}): string => {
      const fill: FillRecord = {
        id: 1, time: 20_000, side: 'buy', price: 9_990, qty: 100, fee: 100, mid: 10_000, quoteAge: 500, quoteMid: 10_000,
        maker: true, botId: 5, botName: 'Кит 1', strategyId: 'whale', strategyName: 'Кит', bar: 20,
      };
      const t = { startEquity: 8e6, equity: 8e6, spread: 1000, inventory: 0, hold: 0, fees: 100, ...o };
      const result = t.spread + t.inventory - t.fees;
      return buildDebrief({
        t0: 0, end: 60_000, fills: [fill], tickMs: 1000, mids: Array.from({ length: 61 }, () => 10_000), news: [],
        totals: { ...t, result, pnl: result + t.hold },
        surplus: 0, shortage: 0, hardest: false, curve: [], uptime: 0.9, rank: 10, total: 301, ...more,
      }).advice;
    };

    it('направление цены берёт из причины убытка, а не из числа покупок', () => {
      // Покупок больше, чем продаж, но потеряно на нехватке акций при росте.
      const up = one({ inventory: -50_000 }, { shortage: -50_000 });
      expect(up).toMatch(/меньше, чем на старте, пока цена росла/);
      const down = one({ inventory: -50_000 }, { surplus: -50_000 });
      expect(down).toMatch(/лишние акции, пока цена падала/);
    });

    it('не хвалит убыточный раунд и не винит мелочь', () => {
      const a = one({ spread: -50_000 }, { surplus: -2_000 });
      expect(a).not.toMatch(/Хороший раунд|лишние акции/);
    });

    it('падение стартовых акций не превращает удачную игру в неудачу', () => {
      expect(one({ hold: -900_000 })).toMatch(/Хороший раунд.*сложнее/);
      expect(one({}, { hardest: true })).not.toMatch(/сложнее/);
    });
  });

  it('разбор называет новость и обидчика', () => {
    const fill: FillRecord = {
      id: 7, time: 20_000, side: 'sell', price: 10_010, qty: 50, fee: 50, mid: 10_004, quoteAge: 9000, quoteMid: 10_000,
      maker: true, botId: 5, botName: 'Снайпер котировок 2', strategyId: 'sniper', strategyName: 'Снайпер котировок', bar: 20,
    };
    const input: DebriefInput = {
      t0: 0, end: 60_000, fills: [fill], tickMs: 1000,
      mids: Array.from({ length: 61 }, (_, i) => (i < 20 ? 10_000 : 10_090)),
      news: [{ time: 18_000, sentiment: 0.8, headline: 'Контракт' }],
      totals: { startEquity: 8e6, equity: 8e6 - 4050, pnl: -4050, result: -4050, spread: 300, inventory: -4300, hold: 0, fees: 50 },
      surplus: 0, shortage: -4300, hardest: false, curve: [], uptime: 0.9, rank: 200, total: 301,
    };
    const d = buildDebrief(input);
    expect(d.beatenBy).toMatchObject({ botId: 5, trades: 1, loss: -(80 * 50) - 50 });
    expect(d.worst[0]?.why).toMatch(/новость «Контракт»/);
    expect(d.advice).toMatch(/сразу после новостей|меньше, чем на старте/);
  });

  it('сеанс присылает разбор ровно один раз и останавливается', () => {
    const out: FromWorker[] = [];
    const s = new LiveSession('player', 'z', 'easy', (m) => out.push(m));
    const init = s.init();
    expect(init.real).toBe(false);
    s.handle({ type: 'quote', bid: 9990, ask: 10_010, size: 10 });
    for (let i = 0; i < 3100; i++) s.step();
    expect(s.finished).toBe(true);
    expect(out.filter((m) => m.type === 'debrief')).toHaveLength(1);
    const f = s.frame(1, true);
    expect(f.timeLeftMs).toBe(0);
    expect(f.player?.rank).toBeGreaterThan(0);
  });
});

describe('«Эволюция»', () => {
  it('сохраняет число ботов, начинает со свежими равными счетами и воспроизводима', () => {
    const run = () => {
      const e = new Evolution('evo', LIVE_MIX);
      const states = [];
      for (let g = 0; g < 3; g++) {
        while (!e.step());
        e.sim.audit();
        states.push(e.state());
        expect(e.sim.now).toBe(0);
        for (const s of e.sim.desk.slots.slice(0, 240)) {
          expect(Math.abs(s.startEquity - DEFAULTS.baseEquity)).toBeLessThan(DEFAULTS.startPrice);
          expect(s.account.tradeCount).toBe(0);
        }
      }
      return states;
    };
    const a = run();
    const last = a.at(-1);
    expect(Object.values(last?.counts ?? {}).reduce((x, y) => x + y, 0)).toBe(240);
    expect(last?.history).toHaveLength(3);
    expect(last?.counts).not.toEqual(last?.history[0]?.counts);
    expect(run()).toEqual(a);
    expect(GENERATION_MS % 1000).toBe(0);
  });

  it('мутация остаётся в допустимых пределах', () => {
    const r = new Rng(3);
    for (const def of STRATEGIES) {
      let p = defaultParams(def);
      for (let i = 0; i < 200; i++) p = mutate(def, p, r, 0.3);
      for (const [k, s] of Object.entries(def.params)) {
        expect(p[k]).toBeGreaterThanOrEqual(s.min);
        expect(p[k]).toBeLessThanOrEqual(s.max);
        if (s.int) expect(Number.isInteger(p[k])).toBe(true);
      }
    }
  });
});

describe('реальная история', () => {
  it('файлы целы: источник, порядок, свечи без ошибок', () => {
    expect(index.length).toBe(10);
    for (const m of index) {
      const f = load(m.file);
      expect(f.source).toMatch(/Binance/);
      expect(f.rows).toHaveLength(m.candles);
      let prev = 0;
      for (const [t, o, h, l, c] of f.rows) {
        expect(t > prev && l > 0 && l <= Math.min(o, c) && h >= Math.max(o, c)).toBe(true);
        prev = t;
      }
    }
    // Известный минимум BTC/USDT на Binance 13 марта 2020 года.
    expect(Math.min(...load('btc-march-2020.json').rows.map((r) => r[3]))).toBe(378_213);
  });

  it('будущее не влияет на прошлое: подмена поздних свечей не меняет ни одного раннего кадра', () => {
    const file = load('btc-march-2020.json');
    const cut = 500;
    const fake: HistoryFile = {
      ...file,
      rows: file.rows.map((r, i) => (i < cut ? r : ([r[0], r[1] * 3, r[2] * 3, r[3] * 3, r[4] * 3, r[5], r[6]] as const))),
    };
    const run = (f: HistoryFile): string => {
      const s = new ReplaySession(f, 's', () => undefined);
      const out = [JSON.stringify(s.init())];
      while (out.length < cut - 100) {
        s.step();
        const fr = s.frame(1, true);
        out.push(JSON.stringify({ ...fr, bots: [...fr.bots] }));
      }
      return out.join('\n');
    };
    expect(run(fake)).toBe(run(file));
  });

  it('в init и кадрах нет ещё не показанных свечей', () => {
    const file = load('eth-ftx-2022.json');
    const s = new ReplaySession(file, 's', () => undefined);
    const init = s.init();
    expect(init.real).toBe(true);
    expect(init.bars).toHaveLength(100);
    expect(init.times).toHaveLength(100);
    expect(JSON.stringify(init)).not.toContain('"rows"');
    s.step();
    expect(s.frame(1, false).closed.map((b) => b.i)).toEqual([100]);
  });

  it.each(['btc-march-2020.json', 'eth-daily.json', 'btc-bull-2020.json'])(
    '%s: боты торгуют, балансы сходятся, цены исторические',
    (name) => {
      const file = load(name);
      const out: FromWorker[] = [];
      const s = new ReplaySession(file, 'r', (m) => out.push(m));
      const venue = (s as unknown as { venue: HistoricalVenue }).venue;
      const total = venue.audit();
      s.handle({ type: 'order', side: 'buy', qty: 1000 });
      let i = 100;
      while (!s.finished) {
        s.step();
        const f = s.frame(20, true);
        if (i < file.rows.length) expect(f.last).toBe(file.rows[i]?.[4]);
        i++;
        if (i % 50 === 0) expect(venue.audit()).toEqual(total);
      }
      const slots = (s as unknown as { desk: { slots: { errors: number; account: { tradeCount: number }; def: { id: string } }[] } }).desk.slots;
      expect(slots.reduce((n, b) => n + b.errors, 0)).toBe(0);
      const idle = STRATEGIES.filter((d) => slots.filter((b) => b.def.id === d.id).every((b) => b.account.tradeCount === 0));
      expect(idle.map((d) => d.id)).toEqual([]);
      const end = out.find((m) => m.type === 'replay-end');
      expect(end).toBeDefined();
      if (end?.type === 'replay-end') expect(end.result.full).toBe(true);
    },
  );

  it('лимитка исполняется только когда цена прошла сквозь неё; комиссия и спред учтены', () => {
    const c = (close: number, low = close, high = close) => ({ unix: 0, open: close, high, low, close, volume: 1000, buyVolume: 500 });
    const v = new HistoricalVenue(c(10_000), { takerPpm: 1000, makerPpm: 200 });
    const a = v.open(1, 10_000_000, 0);
    expect(v.bestAsk).toBeGreaterThan(10_000);
    v.limit(1, 'buy', 9_900, 100);
    v.advance(c(9_950, 9_900));
    expect(a.shares).toBe(0);
    v.advance(c(9_950, 9_899));
    expect(a.shares).toBe(100);
    expect(a.cash).toBe(10_000_000 - 990_000 - 198);
    expect(v.market(1, 'sell', 101).filled).toBe(100);
    expect(a.shares).toBe(0);
    expect(a.cash).toBe(10_000_000 - 990_000 - 198 + v.bestBid * 100 - Math.floor((v.bestBid * 100) / 1000));
    expect(v.market(1, 'sell', 1).reason).toBe('no-shares');
    expect(v.audit()).toEqual({ cash: 10_000_000, shares: 0 });
  });
});
