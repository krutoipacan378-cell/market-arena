import { describe, expect, it } from 'vitest';
import type { Exchange } from '../src/core/exchange';
import { wish } from '../src/sim/corp/wish';
import { parse } from '../src/ui/ai/prompt';
import type { CorpCommand, CorpState, MailLine } from '../src/worker/protocol';
import { LiveSession } from '../src/worker/sessions';

const M = 100_000; // 1 млн $ на экране в центах движка

function god(seed: string) {
  const s = new LiveSession('god', seed, 'normal', () => undefined, {});
  const mail: MailLine[] = [];
  const look = (): CorpState => {
    const f = s.frame(1, true);
    mail.push(...(f.mail ?? []));
    return f.corp as CorpState;
  };
  const sim = (s as unknown as { sim: { audit(): void; exchange: Exchange } }).sim;
  return {
    s, look, sim,
    order: (cmd: CorpCommand) => s.handle({ type: 'corp', cmd }),
    say: (text: string) => s.handle({ type: 'corp', cmd: { type: 'say', to: 'ace', text, alone: true } }),
    run: (sec: number) => {
      for (let i = 0; i < sec * 10; i++) s.step();
      sim.audit();
    },
    heard: () => (look(), mail.filter((m) => m.with === 'ace' && !m.mine).map((m) => m.text).join('|')),
  };
}

describe('приказ кванту словами', () => {
  const long = { dir: 1, entry: 10_000, exit: 11_000, money: null, cut: 0.03 };
  const short = { dir: -1, entry: 11_000, exit: 10_000, money: null, cut: 0.03 };
  it.each([
    ['купить по 100 и продать по 110 и 3 процента твои', long],
    ['Купи по 100$, продай по 110$ на 50 млн, 5% твои', { ...long, money: 50 * M, cut: 0.05 }],
    ['купи 5 тысяч акций по 100 продай по 110', { ...long, money: 50_000 }],
    ['купи на 20000000 по 100, продай по 110, десять процентов тебе', { ...long, money: 20 * M, cut: 0.1 }],
    ['лонг 100 110', long],
    ['купи и продай по 100 и 110', long],
    ['продай по 110, когда купишь по 100, это лонг', long],
    ['шорт по 110, откупи по 100', short],
    ['продай по 110 и откупи по 100 на 10 лямов', { ...short, money: 10 * M }],
    ['зашорти 110,5 закрой 99.9', { ...short, entry: 11_050, exit: 9990 }],
    ['купи сейчас и продай по 110', { ...long, entry: null }],
    ['шорт до 100', { ...short, entry: null }],
    ['закрой всё', 'close'],
    ['отмени', 'close'],
    ['стоит ли сейчас покупать?', null],
    ['купи по 100', null],
    ['не покупай по 100 и не продавай по 110', null],
    ['привет, как дела', null],
  ])('%s', (text, want) => expect(wish(text, 10_500)).toEqual(want));

  it('ответ ИИ превращается в сделку, а мусор нет', () => {
    const r = (deal: object) => parse('ace', JSON.stringify({ text: 'Беру', deal }))?.deal;
    expect(r({ do: 'short', entry: 110, exit: 100, money: 20e6, cut: 3 })).toEqual({ ...short, money: 20 * M });
    expect(r({ do: 'close' })).toBe('close');
    expect(r({ do: 'none', entry: 0, exit: 0, money: 0, cut: 0 })).toBeUndefined();
    expect(r({ do: 'long', entry: 'x', exit: null })).toBeUndefined();
  });
});

describe('шорт корпорации', () => {
  it('занимает акции, запирает залог, а потом возвращает всё брокеру', () => {
    const g = god('sh1');
    g.run(5);
    const { cash } = g.look();
    const pool = g.sim.exchange.account(1202).shares;
    g.order({ type: 'trade', side: 'sell', money: 50 * M });
    g.run(26);
    const s = g.look();
    expect(s.shares).toBeLessThan(-100);
    expect(s.avg).toBeGreaterThan(0);
    expect(s.cash).toBeLessThan(cash);
    expect(g.sim.exchange.account(1202).shares).toBe(pool + s.shares);
    const price = g.sim.exchange.lastPrice;
    expect(Math.sign(s.open)).toBe(Math.sign(s.avg - price));
    for (let i = 0; i < 4 && g.look().shares !== 0; i++) {
      g.order({ type: 'flat' });
      g.run(26);
    }
    expect(g.look().shares).toBe(0);
    expect(g.sim.exchange.account(1202).shares).toBe(pool);
    // Прибыль и убыток это разница денег до и после, без потерянных центов.
    expect(g.look().equity).toBe(g.look().cash);
  }, 30_000);

  it('больше своих денег в шорт не дают, а при разгоне цены брокер закрывает сам', () => {
    const g = god('sh2');
    g.run(5);
    for (let i = 0; i < 6; i++) {
      g.order({ type: 'trade', side: 'sell', money: 200 * M });
      g.run(26);
    }
    const s = g.look();
    expect(-s.shares * g.sim.exchange.lastPrice).toBeLessThan(s.equity * 1.3);
    const corp = (g.s as unknown as { corp: { margin(): void; work: { forced?: boolean } | null } }).corp;
    Object.defineProperty(g.sim.exchange, 'lastPrice', { value: g.sim.exchange.lastPrice * 3, configurable: true, writable: true });
    corp.margin();
    expect(corp.work?.forced).toBe(true);
  }, 60_000);
});

describe('личный квант', () => {
  it('берёт лонг и шорт, выходит по ценам босса и получает свою долю', () => {
    let won = 0;
    for (const dir of [1, -1]) {
      for (const seed of ['q1', 'q2', 'q3']) {
        const g = god(seed);
        g.run(5);
        const was = g.look();
        const p = g.sim.exchange.lastPrice;
        const at = (k: number): string => ((p * k) / 100).toFixed(2).replace('.', ',');
        g.say(dir > 0 ? `купи по ${at(1.002)} и продай по ${at(1.006)} на 20 млн, 3 процента твои` : `шорт по ${at(0.998)}, откупи по ${at(0.994)} на 20 млн`);
        expect(g.look().deals).toHaveLength(1);
        expect(g.look().cash).toBe(was.cash - 20 * M);
        for (let i = 0; i < 300 && g.look().deals.length > 0; i++) g.run(1);
        if (g.look().deals.length > 0) continue;
        const gain = g.look().cash - was.cash;
        const wage = g.sim.exchange.account(1203).cash;
        expect(g.heard()).toContain('закрыт, прибыль');
        expect(gain).toBeGreaterThan(0);
        expect(wage / (gain + wage)).toBeCloseTo(0.03, 2);
        won++;
      }
    }
    expect(won).toBeGreaterThan(2);
  }, 60_000);

  it('ждёт свою цену, закрывается по слову, а негодный приказ объясняет', () => {
    const g = god('q5');
    g.run(3);
    const { cash } = g.look();
    const p = g.sim.exchange.lastPrice / 100;
    g.say(`купи по ${(p * 0.5).toFixed(2)} и продай по ${(p * 2).toFixed(2)}`);
    g.run(10);
    expect(g.look().deals[0]?.stage).toBe('wait');
    g.say('закрой всё');
    g.run(2);
    expect(g.look()).toMatchObject({ cash, deals: [] });
    g.say(`купи по ${p} и продай по ${(p * 0.9).toFixed(2)}`);
    g.say(`лонг ${p} ${(p * 1.1).toFixed(2)} на 900 млрд`);
    g.say('как жизнь');
    for (const w of ['Лонг в убыток', 'в казне свободно', 'Не понял приказ']) expect(g.heard()).toContain(w);
    for (let i = 0; i < 5; i++) g.say(`лонг ${p.toFixed(2)} ${(p * 1.1).toFixed(2)} на 1 млн`);
    expect(g.look().deals).toHaveLength(3);
    expect(g.heard()).toContain('Больше 3 сделок');
    g.run(5);
    g.order({ type: 'quit', id: null });
    g.run(25);
    expect(g.look().deals).toHaveLength(0);
    for (const bad of [{}, { dir: 1, entry: NaN, exit: 5, money: 1, cut: 0 }, { dir: 1, entry: null, exit: 1e9, money: -5, cut: 9 }]) g.order({ type: 'deal', ...bad } as unknown as CorpCommand);
    expect(g.look().deals).toHaveLength(0);
  }, 30_000);
});
