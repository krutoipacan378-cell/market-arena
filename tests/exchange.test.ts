import { describe, expect, it } from 'vitest';
import { feeOf, freeCash, freeShares, maxAffordable } from '../src/core/account';
import { Exchange, type Side, type Trade } from '../src/core/exchange';
import { Rng } from '../src/core/rng';

const FEES = { takerPpm: 500, makerPpm: 100 };
const make = (fees = FEES, collar = 0.05) => {
  const x = new Exchange(10_000, fees, collar);
  const trades: Trade[] = [];
  x.onTrade((t) => trades.push(t));
  return { x, trades };
};

describe('комиссия и бюджет', () => {
  it('сумма комиссий по частям не больше комиссии за целое', () => {
    const r = new Rng(1);
    for (let i = 0; i < 2000; i++) {
      const p = r.int(1, 50_000);
      const a = r.int(1, 500);
      const b = r.int(1, 500);
      const ppm = r.int(0, 100_000);
      expect(feeOf(p * a, ppm) + feeOf(p * b, ppm)).toBeLessThanOrEqual(feeOf(p * (a + b), ppm));
    }
  });

  it('maxAffordable даёт точный максимум', () => {
    const r = new Rng(2);
    for (let i = 0; i < 2000; i++) {
      const p = r.int(1, 30_000);
      const ppm = r.int(0, 50_000);
      const budget = r.int(0, 5_000_000);
      const q = maxAffordable(budget, p, ppm);
      expect(p * q + feeOf(p * q, ppm)).toBeLessThanOrEqual(budget);
      expect(p * (q + 1) + feeOf(p * (q + 1), ppm)).toBeGreaterThan(budget);
    }
  });

  it('комиссия точна на больших суммах', () => {
    expect(feeOf(4_000_000_000_000_000, 500)).toBe(2_000_000_000_000);
  });
});

describe('биржа', () => {
  it('исполняет по приоритету цена-время', () => {
    const { x, trades } = make();
    for (const id of [1, 2, 3, 4]) x.open(id, 10_000_000, 100);
    x.limit(1, 'sell', 10_010, 10);
    x.limit(2, 'sell', 10_000, 10);
    x.limit(3, 'sell', 10_000, 10);
    x.limit(4, 'buy', 10_010, 25);
    expect(trades.map((t) => [t.seller, t.price, t.qty])).toEqual([
      [2, 10_000, 10],
      [3, 10_000, 10],
      [1, 10_010, 5],
    ]);
    expect(x.depth('sell', 5)).toEqual([{ price: 10_010, qty: 5, orders: 1 }]);
    x.audit();
  });

  it('после частичного исполнения заявка сохраняет место в очереди', () => {
    const { x, trades } = make();
    for (const id of [1, 2, 3]) x.open(id, 10_000_000, 100);
    x.limit(1, 'buy', 9_990, 10);
    x.limit(2, 'buy', 9_990, 10);
    x.market(3, 'sell', 4);
    x.market(3, 'sell', 8);
    expect(trades.map((t) => [t.buyer, t.qty])).toEqual([
      [1, 4],
      [1, 6],
      [2, 2],
    ]);
  });

  it('резервирует деньги с комиссией и возвращает их при отмене', () => {
    const { x } = make();
    const a = x.open(1, 1_000_000, 0);
    const r = x.limit(1, 'buy', 10_000, 50);
    expect(freeCash(a)).toBe(1_000_000 - 500_000 - feeOf(500_000, 500));
    expect(x.limit(1, 'buy', 10_000, 50).reason).toBe('no-cash');
    expect(x.cancel(1, r.orderId)).toBe(true);
    expect(freeCash(a)).toBe(1_000_000);
    expect(x.cancel(1, r.orderId)).toBe(false);
  });

  it('не даёт шортить и продать одни акции дважды', () => {
    const { x } = make();
    const a = x.open(1, 0, 10);
    x.open(2, 10_000_000, 0);
    expect(x.limit(1, 'sell', 10_000, 11).reason).toBe('no-shares');
    expect(x.limit(1, 'sell', 10_000, 6).ok).toBe(true);
    expect(x.limit(1, 'sell', 10_000, 6).reason).toBe('no-shares');
    x.limit(2, 'buy', 9_000, 100);
    expect(x.market(1, 'sell', 5).reason).toBe('no-shares');
    expect(freeShares(a)).toBe(4);
  });

  it('чужую заявку отменить нельзя', () => {
    const { x } = make();
    x.open(1, 1_000_000, 0);
    x.open(2, 1_000_000, 0);
    const r = x.limit(1, 'buy', 9_000, 1);
    expect(x.cancel(2, r.orderId)).toBe(false);
    expect(x.orderCount).toBe(1);
  });

  it('рыночная покупка ограничена деньгами', () => {
    const { x } = make();
    x.open(1, 0, 1000);
    const b = x.open(2, 105_000, 0);
    x.limit(1, 'sell', 10_000, 1000);
    const r = x.market(2, 'buy', 500);
    expect(r.filled).toBe(10);
    expect(b.cash).toBe(105_000 - 100_000 - 50);
    expect(x.feesCollected).toBe(50 + 10);
    x.audit();
  });

  it('рыночная заявка не уходит дальше защитного коридора', () => {
    const { x } = make(FEES, 0.05);
    x.open(1, 100_000_000, 0);
    x.open(2, 0, 100);
    x.limit(1, 'buy', 10_000, 10);
    x.limit(1, 'buy', 9_499, 10);
    const r = x.market(2, 'sell', 100);
    expect(r.filled).toBe(10);
    expect(x.bestBid).toBe(9_499);
  });

  it('нет сделок с самим собой', () => {
    const { x, trades } = make();
    x.open(1, 10_000_000, 100);
    x.limit(1, 'sell', 10_000, 10);
    x.limit(1, 'buy', 10_000, 10);
    expect(trades).toHaveLength(0);
    expect(x.orderCount).toBe(1);
    expect(x.bestAsk).toBeNull();
    x.audit();
  });

  it('остаток за коридором не пересекает свою же встречную заявку', () => {
    const { x } = make();
    x.open(1, 100_000_000, 1000);
    x.open(2, 100_000_000, 1000);
    x.setBand(9_000, 10_500);
    x.limit(1, 'sell', 11_000, 10);
    x.limit(2, 'sell', 10_400, 5);
    x.limit(1, 'buy', 11_500, 20);
    expect(x.bestBid === null || x.bestAsk === null || x.bestBid < x.bestAsk).toBe(true);
    x.audit();
  });

  it('postOnly и ioc', () => {
    const { x } = make();
    x.open(1, 10_000_000, 100);
    x.open(2, 10_000_000, 100);
    x.limit(1, 'sell', 10_000, 10);
    expect(x.limit(2, 'buy', 10_000, 5, { postOnly: true }).reason).toBe('would-cross');
    const r = x.limit(2, 'buy', 10_000, 15, { ioc: true });
    expect(r).toMatchObject({ ok: true, orderId: 0, filled: 10 });
    expect(x.account(2).reservedCash).toBe(0);
  });

  it('отклоняет мусорные заявки', () => {
    const { x } = make();
    x.open(1, 10_000_000, 100);
    for (const q of [0, -1, 1.5, NaN, Infinity]) {
      expect(x.limit(1, 'buy', 10_000, q).ok).toBe(false);
      expect(x.market(1, 'sell', q).ok).toBe(false);
    }
    for (const p of [0, -5, 0.5, NaN]) expect(x.limit(1, 'buy', p, 1).reason).toBe('bad-price');
  });

  it('повышение комиссии не ломает стоящие заявки', () => {
    const { x } = make({ takerPpm: 0, makerPpm: 0 });
    const a = x.open(1, 100_000, 0);
    x.open(2, 0, 10);
    x.limit(1, 'buy', 10_000, 10);
    x.setFees({ takerPpm: 50_000, makerPpm: 50_000 });
    x.market(2, 'sell', 10);
    expect(a.cash).toBe(0);
    expect(a.shares).toBe(10);
    x.audit(100_000, 10);
  });
});

describe('инварианты на случайном потоке заявок', () => {
  it.each([1, 2, 3, 4, 5, 6])('seed %i: деньги, акции и приоритет сохраняются', (seed) => {
    const r = new Rng(seed);
    const { x, trades } = make({ takerPpm: 700, makerPpm: 200 });
    let cash = 0;
    let shares = 0;
    for (let id = 0; id < 12; id++) {
      const c = r.int(0, 3_000_000);
      const s = r.int(0, 300);
      cash += c;
      shares += s;
      x.open(id, c, s);
    }
    // Независимая простая модель стакана: проверяет цену и очередь каждой сделки.
    const resting = new Map<number, { side: Side; price: number; owner: number; left: number }>();
    for (let i = 0; i < 6000; i++) {
      x.now = i;
      if (i % 500 === 0) x.setFees({ takerPpm: r.int(0, 20_000), makerPpm: r.int(0, 5_000) });
      const owner = r.int(0, 11);
      const side: Side = r.chance(0.5) ? 'buy' : 'sell';
      const roll = r.next();
      const before = trades.length;
      let placed = 0;
      let limit = 0;
      let qty = 0;
      if (roll < 0.65) {
        limit = Math.round(10_000 + r.gauss() * 60);
        qty = r.int(1, 40);
        placed = x.limit(owner, side, limit, qty).orderId;
      } else if (roll < 0.8) {
        qty = r.int(1, 60);
        x.market(owner, side, qty);
      } else {
        const own = x.ordersOf(owner);
        if (own.length > 0) x.cancel(owner, r.pick(own).id);
      }
      for (const t of trades.slice(before)) {
        const makerId = t.taker === 'buy' ? t.sellOrder : t.buyOrder;
        const makerSide: Side = t.taker === 'buy' ? 'sell' : 'buy';
        const maker = resting.get(makerId);
        expect(maker).toBeDefined();
        if (!maker) continue;
        expect(t.price).toBe(maker.price);
        for (const [id, o] of resting) {
          if (o.side !== makerSide || o.owner === owner || id === makerId) continue;
          const better = makerSide === 'sell' ? o.price < maker.price : o.price > maker.price;
          expect(better).toBe(false);
          if (o.price === maker.price) expect(id).toBeGreaterThan(makerId);
        }
        maker.left -= t.qty;
        if (maker.left === 0) resting.delete(makerId);
      }
      for (const id of [...resting.keys()]) if (!x.order(id)) resting.delete(id);
      const o = placed ? x.order(placed) : undefined;
      if (o) resting.set(o.id, { side: o.side, price: o.price, owner: o.owner, left: o.remaining });
      if (i % 20 === 0) x.audit(cash, shares);
    }
    x.audit(cash, shares);
    expect(trades.length).toBeGreaterThan(500);
    expect(x.feesCollected).toBeGreaterThan(0);
  });
});

describe('генератор случайных чисел', () => {
  it('воспроизводим и не зависит от соседних потоков', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    expect(Array.from({ length: 50 }, () => a.next())).toEqual(Array.from({ length: 50 }, () => b.next()));
    expect(new Rng(1).next()).not.toBe(new Rng(2).next());
  });

  it('похож на равномерный', () => {
    const r = new Rng(7);
    let s = 0;
    for (let i = 0; i < 20_000; i++) s += r.next();
    expect(s / 20_000).toBeCloseTo(0.5, 1);
  });
});
