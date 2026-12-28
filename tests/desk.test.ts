import { describe, expect, it } from 'vitest';
import { Exchange } from '../src/core/exchange';
import { Rng } from '../src/core/rng';
import { type ChatId, LINES, lots, WHALES } from '../src/sim/desk/cast';
import { BOOK, DAY_MS, type DeskCommand, QuantDesk } from '../src/sim/desk/quant-desk';
import { backtest, HORIZON, MODELS, Signals, type Tick } from '../src/sim/desk/signals';
import { parse, parseQty } from '../src/sim/desk/talk';
import { DeskSession } from '../src/worker/desk-session';
import type { FrameMsg, FromWorker } from '../src/worker/protocol';

const ME = 1_000_000;

describe('блок между двумя счетами', () => {
  const make = (): Exchange => {
    const x = new Exchange(10_000, { takerPpm: 500, makerPpm: 100 });
    x.open(1, 1_000_000, 100);
    x.open(2, 1_000_000, 100);
    return x;
  };
  it('переносит деньги и акции, не трогая цену', () => {
    const x = make();
    expect(x.block(1, 2, 9000, 50)).toBe(true);
    expect(x.account(1)).toMatchObject({ cash: 550_000, shares: 150 });
    expect(x.account(2)).toMatchObject({ cash: 1_450_000, shares: 50 });
    expect(x.lastPrice).toBe(10_000);
    x.audit(2_000_000, 200);
  });
  it('не проходит без свободных денег или акций, даже если они заняты заявками', () => {
    const x = make();
    x.limit(2, 'sell', 11_000, 80);
    expect(x.block(1, 2, 9000, 21)).toBe(false);
    expect(x.block(1, 2, 9000, 20)).toBe(true);
    expect(x.block(1, 2, 9_000_000, 1)).toBe(false);
    for (const [b, s, p, q] of [[1, 1, 100, 1], [1, 2, 0, 1], [1, 2, 100, 0], [1, 2, 100.5, 1], [1, 2, 100, -1]] as const) expect(x.block(b, s, p, q)).toBe(false);
    x.audit(2_000_000, 200);
  });
});

describe('разбор сообщений', () => {
  it('понимает объёмы', () => {
    for (const [t, n] of [['800 тыс.', 800], ['1,2 млн', 1200], ['500к', 500], ['300 000 акций', 300], ['2 ляма', 2000]] as const) expect(parseQty(t.replace(/(\d) (?=\d{3})/g, '$1')), t).toBe(n);
  });
  it('понимает деловые фразы', () => {
    expect(parse('100,10 / 100,40', true)).toEqual({ kind: 'quote', bid: 10010, ask: 10040 });
    expect(parse('Продам 300 тыс. по 100,20', false)).toEqual({ kind: 'offer', side: 'sell', qty: 300, price: 10020 });
    expect(parse('куплю 1,2 млн', false)).toEqual({ kind: 'offer', side: 'buy', qty: 1200, price: null });
    for (const [t, k] of [['Какие планы?', 'plans'], ['Это весь объём?', 'whole'], ['Подожди немного', 'wait'], ['не продавай пока', 'wait'], ['Договорились', 'yes'], ['Пас', 'no'], ['Нет', 'no'], ['привет', 'hello'], ['спасибо', 'thanks'], ['абракадабра', 'unknown']] as const) expect(parse(t, true).kind, t).toBe(k);
    expect(parse('Покупай, цена вырастет', false)).toEqual({ kind: 'pitch', side: 'buy' });
    expect(parse('Продавай, цена упадёт', false)).toEqual({ kind: 'pitch', side: 'sell' });
  });
  it('у каждого кита есть все реплики, и в них нет пустых мест', () => {
    for (const w of WHALES) for (const [line, texts] of Object.entries(LINES[w.id])) {
      expect(texts.length, `${w.id} ${line}`).toBeGreaterThan(0);
      for (const t of texts) expect(t.replace(/\{[qpm]\}/g, '')).not.toMatch(/[{}]/);
    }
  });
});

describe('модели', () => {
  /** Рынок, в котором перевес заявок и правда двигает цену, или чистый шум. */
  const feed = (signal: number, seconds: number, seed = 'm'): Signals => {
    const s = new Signals();
    const r = new Rng(seed);
    let mid = 10_000;
    let lean = 0;
    for (let i = 0; i < seconds; i++) {
      mid += lean * signal + (r.next() - 0.5) * 6;
      lean = lean * 0.9 + (r.next() - 0.5) * 0.6;
      const t: Tick = { mid, bidQty: 500 * (1 + lean), askQty: 500 * (1 - lean), buyVolume: 10, sellVolume: 10, words: 0 };
      s.second(t);
    }
    return s;
  };
  it('находят сигнал там, где он есть, и не находят в шуме', () => {
    expect(feed(6, 2400).score('book').t).toBeGreaterThan(3);
    const noise = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => feed(0, 2400, k).score('book').t);
    expect(Math.abs(noise.reduce((a, b) => a + b, 0) / noise.length)).toBeLessThan(1.5);
  });
  it('проверка на истории платит издержки и не заглядывает в будущее', () => {
    const spec = { model: 'book', threshold: 1, hold: HORIZON } as const;
    const good = backtest(feed(6, 2400), spec, 2);
    expect(good.trades).toBeGreaterThan(10);
    expect(good.gross.at(-1)).toBeGreaterThan(0);
    expect((good.gross.at(-1) as number) - (good.net.at(-1) as number)).toBeCloseTo(good.trades * 2, 6);
    expect(good.wins).toBeLessThanOrEqual(good.trades);
    // Меняем только последнюю секунду: всё, что было раньше, обязано остаться прежним.
    const a = feed(6, 1000);
    const b = feed(6, 1000);
    b.mids[b.mids.length - 1] = 1;
    const x = backtest(a, spec, 2);
    const y = backtest(b, spec, 2);
    expect(y.net.slice(0, -1)).toEqual(x.net.slice(0, -1));
  });
  it('на пустой истории проверка не падает', () => {
    for (const m of MODELS) {
      const r = backtest(new Signals(), { model: m.id, threshold: 1, hold: 5 }, 1);
      expect(r.trades).toBe(0);
      expect(Number.isFinite(r.tstat)).toBe(true);
    }
  });
});

/** Случайный, но повторяемый игрок: жмёт всё подряд. */
function chaos(d: QuantDesk, seed: string, check: () => void): void {
  const r = new Rng(seed);
  const chats: ChatId[] = ['floor', 'risk', ...WHALES.map((w) => w.id)];
  const texts = ['Какие планы?', 'Это весь объём?', 'Подожди', 'Покупай, вырастет', 'Продавай, упадёт', 'Договорились', 'Пас', 'продам 400 тыс.', 'куплю 1 млн', 'куплю 300 тыс. по 100', 'привет', '¯\\_(ツ)_/¯', '9'.repeat(300)];
  while (!d.done) {
    d.step();
    if (d.sim.now % 700 !== 0) continue;
    const { rfq } = d.whales;
    const side = r.chance(0.5) ? 'buy' : 'sell';
    const cmds: Exclude<DeskCommand, { k: 'backtest' }>[] = [
      { k: 'order', side, qty: r.int(1, 700) },
      { k: 'order', side, qty: r.int(1, 700), price: Math.round(d.mark) + r.int(-40, 40) },
      { k: 'cancel' },
      { k: 'flatten', how: r.chance(0.5) ? 'now' : 'slow' },
      { k: 'maker', set: { on: r.chance(0.8), size: r.int(-5, 900), care: r.range(-1, 2), width: r.range(0, 5) } },
      { k: 'alpha', on: r.chance(0.8), weights: { [r.pick(MODELS).id]: r.range(-1, 2) } },
      { k: 'chat', to: r.pick(chats), text: r.pick(texts) },
      ...(rfq ? [{ k: 'quote', to: rfq.whale, bid: rfq.bid, ask: rfq.ask } as const, { k: 'quote', to: rfq.whale, bid: NaN, ask: 1 } as const] : []),
    ];
    d.command(r.pick(cmds));
    check();
  }
}

describe('рабочий день', () => {
  it('деньги и акции сохраняются, а прибыль по источникам сходится со счётом', () => {
    for (const seed of ['one', 'two', 'three']) {
      const d = new QuantDesk(ME, seed);
      const from = d.mark;
      d.sim.audit();
      let n = 0;
      chaos(d, seed, () => {
        if (n++ % 20 !== 0) return;
        d.sim.audit();
        const a = d.account;
        const real = a.cash + a.shares * d.mark - d.startEquity - BOOK.shares * (d.mark - from);
        expect(d.pnl).toBeCloseTo(real, 3);
        expect(d.position).toBe(a.shares - BOOK.shares);
        expect(Math.abs(d.position)).toBeLessThanOrEqual(BOOK.shares);
      });
      const r = d.report();
      expect(r.full).toBe(true);
      expect(r.volume).toBeGreaterThan(1000);
      expect(r.ledgers.reduce((s, l) => s + l.pnl, 0)).toBeCloseTo(r.pnl, 3);
      expect(r.curve.length).toBeGreaterThan(DAY_MS / 1000 - 5);
      for (const v of [r.pnl, r.drawdown, r.maxRisk, ...r.models.flatMap((m) => [m.ic, m.hit, m.t, m.paper])]) expect(Number.isFinite(v)).toBe(true);
    }
  }, 120_000);

  it('один seed и одни и те же команды дают один и тот же день', () => {
    const run = (): unknown => {
      const d = new QuantDesk(ME, 'same');
      chaos(d, 'same', () => {});
      return [d.report(), d.whales.log];
    };
    expect(run()).toEqual(run());
  }, 120_000);

  it('рынок без игрока живёт, киты просят цены и держат или нарушают слово', () => {
    let rfqs = 0;
    let said = 0;
    for (const seed of ['q1', 'q2', 'q3']) {
      const d = new QuantDesk(ME, seed);
      let last = 0;
      let quiet = 0;
      let trades = 0;
      d.sim.exchange.onTrade(() => trades++);
      while (!d.done) {
        const before = trades;
        d.step();
        quiet = trades === before ? quiet + 1 : 0;
        expect(quiet).toBeLessThan(300);
        const u = d.whales.rfq?.until ?? 0;
        if (u > last) {
          last = u;
          rfqs++;
        }
      }
      expect(d.pnl).toBe(0);
      said += d.whales.states().reduce((s, w) => s + w.kept + w.broken, 0);
    }
    expect(rfqs).toBeGreaterThan(9);
    expect(said).toBeGreaterThan(2);
  }, 120_000);

  it('лимит позиции не пускает дальше и роботы встают на дневном стопе', () => {
    const d = new QuantDesk(ME, 'limit');
    for (let i = 0; i < 400; i++) {
      d.command({ k: 'order', side: 'buy', qty: 300 });
      d.step();
      expect(d.position).toBeLessThanOrEqual(BOOK.hard);
    }
    expect(d.command({ k: 'order', side: 'buy', qty: 5000 })?.bad).toBe(true);
    expect(d.command({ k: 'order', side: 'buy', qty: 0 })?.bad).toBe(true);
    d.command({ k: 'flatten', how: 'now' });
    expect(Math.abs(d.position)).toBeLessThan(BOOK.hard);
    d.sim.audit();
  }, 60_000);

  it('после дневного стопа роботы не включаются, а позиция закрывается', () => {
    const d = new QuantDesk(ME, 'stop');
    // Убыток создаём честной сделкой: блок по цене много выше рынка.
    const sun = d.sim.desk.slots.find((s) => s.name === 'Мэй Сун');
    d.command({ k: 'maker', set: { on: true } });
    d.step();
    (d as unknown as { settle(w: string, side: string, price: number, qty: number): boolean }).settle('sun', 'buy', Math.round(d.mark * 1.05), 600);
    expect(sun).toBeDefined();
    expect(d.position).toBeGreaterThan(400);
    for (let i = 0; i < 20; i++) d.step();
    expect(d.state()).toMatchObject({ stopped: true, maker: { on: false } });
    expect(d.command({ k: 'maker', set: { on: true } })?.bad).toBe(true);
    expect(d.command({ k: 'alpha', on: true })?.bad).toBe(true);
    for (let i = 0; i < 700; i++) d.step();
    expect(Math.abs(d.position)).toBeLessThan(100);
    expect(d.command({ k: 'order', side: 'buy', qty: 600 })?.bad).toBe(true);
    d.sim.audit();
  }, 30_000);

  it('«Раздать за минуту» останавливается на нуле, даже если остаток закрыли рукой', () => {
    const d = new QuantDesk(ME, 'slow');
    d.command({ k: 'order', side: 'buy', qty: 200 });
    const had = d.position;
    expect(had).toBeGreaterThan(50);
    d.command({ k: 'flatten', how: 'slow' });
    for (let i = 0; i < 50; i++) d.step();
    d.command({ k: 'order', side: 'sell', qty: d.position });
    for (let i = 0; i < 700; i++) {
      d.step();
      expect(d.position).toBeGreaterThanOrEqual(0);
    }
    d.sim.audit();
  }, 30_000);

  it('выключенный альфа-робот отдаёт позицию кванту, прибыль при этом не меняется', () => {
    const d = new QuantDesk(ME, 'ghost');
    d.command({ k: 'alpha', on: true, weights: { book: 1, flow: 1, revert: 1, trend: 1 } });
    for (let i = 0; i < 1200 && Math.abs(d.state().ledgers.find((l) => l.source === 'alpha')?.pos ?? 0) < 50; i++) d.step();
    const { pnl, position } = d;
    expect(Math.abs(position)).toBeGreaterThanOrEqual(50);
    d.command({ k: 'alpha', on: false });
    const l = Object.fromEntries(d.state().ledgers.map((x) => [x.source, x.pos]));
    expect(l.alpha).toBe(0);
    expect(l.manual).toBe(position);
    expect(d.pnl).toBeCloseTo(pnl, 3);
  }, 30_000);

  it('торг не считается согласием', () => {
    for (const t of ['Дай скидку', 'далеко', 'да нет, дорого', 'давно пора', 'окно закрыто']) expect(parse(t, false).kind, t).not.toBe('yes');
    for (const t of ['да', 'Да, беру', 'ок', 'Договорились', 'согласен', 'идет']) expect(parse(t, false).kind, t).toBe('yes');
  });

  it('отношения с китами переживают ночь', () => {
    const d = new QuantDesk(ME, 'bond', { sun: { trust: 80, kept: 4, broken: 1 } });
    expect(d.whales.states().find((w) => w.id === 'sun')).toMatchObject({ trust: 80, kept: 4, broken: 1 });
  });
});

describe('сеанс деска', () => {
  it('отдаёт кадры, сообщения по одному разу и итог', () => {
    const out: FromWorker[] = [];
    const s = new DeskSession('frame', (m) => out.push(m));
    const init = s.init();
    expect(init).toMatchObject({ mode: 'desk', real: false, durationMs: DAY_MS });
    const ids: number[] = [];
    let f: FrameMsg | null = null;
    for (let i = 0; !s.finished; i++) {
      s.step();
      if (i === 10) s.handle({ type: 'desk', cmd: { k: 'maker', set: { on: true } } });
      if (i === 20) s.handle({ type: 'desk', cmd: { k: 'backtest', spec: { model: 'book', threshold: 1.5, hold: 15 } } });
      if (i % 5 === 0) {
        f = s.frame(1, false);
        ids.push(...(f.chat ?? []).map((m) => m.id));
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(out.filter((m) => m.type === 'backtest')).toHaveLength(1);
    expect(out.filter((m) => m.type === 'desk-end')).toHaveLength(1);
    expect(f?.player?.result).toBeTypeOf('number');
    expect(f?.desk?.ledgers.find((l) => l.source === 'maker')?.fills).toBeGreaterThan(0);
  }, 60_000);
  it('досрочное закрытие тоже считается', () => {
    const out: FromWorker[] = [];
    const s = new DeskSession('early', (m) => out.push(m));
    s.init();
    for (let i = 0; i < 50; i++) s.step();
    s.handle({ type: 'finish' });
    s.handle({ type: 'finish' });
    expect(out.filter((m) => m.type === 'desk-end')).toHaveLength(1);
    expect(s.finished).toBe(true);
  }, 30_000);
});

it('объёмы пишутся по-русски', () => {
  expect(lots(800)).toBe('800\u00a0тыс.');
  expect(lots(-1200)).toBe('1,2\u00a0млн');
  expect(lots(2000)).toBe('2\u00a0млн');
});
