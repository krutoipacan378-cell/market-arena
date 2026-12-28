import { describe, expect, it } from 'vitest';
import type { Market } from '../src/ui/market';
import { facts, type Facts, fromEvent, fromNews, fromWire, review } from '../src/ui/tv/script';
import { EVENTS } from '../src/sim/events/catalog';
import type { ActiveEvent, NewsItem } from '../src/worker/protocol';

const bars = Array.from({ length: 200 }, (_, i) => ({ i, open: 10_000 + i, close: 10_001 + i, high: 10_003 + i, low: 9_999 + i, volume: i < 140 ? 10 : 30 }));
const row = (id: string, round: number, place: number): object => ({ id, round, place, equity: 1, gain: 0, flow: 0, wins: 0, copied: null });
const market = {
  bars,
  startPrice: 10_000,
  frame: { last: 10_200, bid: 10_199, ask: 10_201, halted: false },
  corp: { league: { rows: [row('quant-flow', 0.012, 1), row('quant-mix', -0.004, 2)], left: 1, round: 2 } },
} as unknown as Market;
const f = facts(market) as Facts;
const news = (importance: 1 | 2 | 3): NewsItem => ({ id: 1, time: 0, headline: 'Аврора нашла нефть', source: 'Агентство «Курс»', importance, sentiment: 0.5, kind: 'fact', category: 'report' }) as unknown as NewsItem;

describe('телеканал', () => {
  it('факты взяты с рынка', () => {
    expect(f.price).toBe(102);
    expect(f.day).toBeCloseTo(0.02, 9);
    expect(f.rush).toBeCloseTo(3, 9);
    expect(f.buyers).toBe(1);
    expect(f.leader).toEqual({ firm: 'Volta Row', round: 0.012 });
    expect(f.last?.firm).toBe('Nine Quorum');
    expect(facts({ ...market, bars: [] } as unknown as Market)).toBeNull();
  });

  it('важную новость рассказывают втроём, мелкую одной строкой', () => {
    expect(fromNews(news(1), f, 0).talk).toHaveLength(1);
    const big = fromNews(news(3), f, 0);
    expect(big.talk[0]!.text).toBe('Срочно. Аврора нашла нефть. Сообщает: Агентство «Курс».');
    expect(big.talk.map((p) => p.who)).toEqual(['anchor', 'field', 'macro']);
    expect(big.tone).toBe('up');
  });

  it('во всех сюжетах нет пустых реплик, а в обзоре есть настоящая цена', () => {
    for (let t = 0; t < 18; t++) {
      const all = [review(f, t), fromWire('Вкладчики ушли', f, t), ...EVENTS.map((e) => fromEvent({ id: e.id } as unknown as ActiveEvent, f, t))];
      for (const s of all) for (const p of s.talk) expect(p.text).toMatch(/^[А-ЯA-Z].{12,}[.!?]$/s);
      expect(review(f, t).talk[0]!.text).toContain('102,00 $');
    }
  });

  it('пока фирмы стоят вровень, лучших не называют', () => {
    const even = { ...f, leader: { firm: 'A', round: 0 }, last: { firm: 'B', round: 0 } };
    for (let t = 0; t < 18; t++) for (const p of review(even, t).talk) expect(p.text).not.toMatch(/ведёт|последняя/);
  });
});
