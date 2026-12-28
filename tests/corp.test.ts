import type { Errand } from '../src/sim/corp/corp';
import { describe, expect, it } from 'vitest';
import { QUANT_FUNDS } from '../src/bots/quant-watch';
import type { Exchange } from '../src/core/exchange';
import { appraise } from '../src/sim/corp/contracts';
import { clean, type Legend } from '../src/sim/corp/dark';
import type { CorpCommand, CorpState, FrameMsg, FromWorker, MailLine } from '../src/worker/protocol';
import { LiveSession } from '../src/worker/sessions';

interface Inside {
  audit(): void;
  exchange: Exchange;
  desk: { slots: readonly { id: number; name: string; def: { id: string }; params: object; directive: { kind: string } | null; errors: number }[] };
  quant: { target(id: string): number; tilts: Record<string, number>; models: Record<string, string | null> };
}

function god(seed: string, twin = false) {
  const out: FromWorker[] = [];
  const s = new LiveSession('god', seed, 'normal', (m) => out.push(m), { twin });
  const mail: MailLine[] = [];
  let frame = {} as FrameMsg;
  const look = (): CorpState => {
    frame = s.frame(1, true);
    mail.push(...(frame.mail ?? []));
    return frame.corp as CorpState;
  };
  return {
    s,
    out,
    mail,
    sim: (s as unknown as { sim: Inside }).sim,
    look,
    frame: () => (look(), frame),
    order: (cmd: CorpCommand) => s.handle({ type: 'corp', cmd }),
    run: (sec: number) => {
      for (let i = 0; i < sec * 10; i++) s.step();
    },
  };
}
const from = (g: ReturnType<typeof god>, who: string): string[] => (g.look(), g.mail.filter((m) => m.with === who && !m.mine).map((m) => m.text));

describe('корпорация «Бога»', () => {
  it('наводка меняет позицию фирмы, а обещанное событие выходит само', () => {
    const g = god('c1');
    g.run(5);
    const before = g.sim.quant.target('quant-flow');
    g.order({ type: 'tip', to: 'quant-flow', topic: 'crash', bluff: false });
    g.run(1);
    expect(g.sim.quant.target('quant-flow')).toBeLessThan(Math.max(0.05, before));
    expect(g.look().planned).toHaveLength(1);
    g.run(21);
    expect(g.frame().events.map((e) => e.id)).toContain('crash');
    g.run(40);
    expect(g.sim.quant.tilts['quant-flow']).toBe(0);
    const c = g.look().contacts.find((x) => x.id === 'quant-flow');
    expect(c?.trust).toBeGreaterThan(0.5);
    expect(g.look().earned).toBeGreaterThan(0);
    g.sim.audit();
  }, 30_000);

  it('блеф ничего не запускает и бьёт по доверию', () => {
    const g = god('c2');
    g.run(5);
    for (let i = 0; i < 3; i++) {
      g.order({ type: 'tip', to: 'sun', topic: 'stimulus', bluff: true });
      g.run(58);
    }
    expect(g.frame().events.map((e) => e.id)).not.toContain('stimulus');
    expect(g.look().contacts.find((x) => x.id === 'sun')?.trust).not.toBe(0.5);
    g.sim.audit();
  }, 30_000);

  it('кит и маркет-мейкер работают за деньги со счёта корпорации', () => {
    const g = god('c3');
    g.run(5);
    const cash = g.look().cash;
    g.order({ type: 'order', to: 'lange', side: 'sell' });
    const paid = cash - g.look().cash;
    expect(paid).toBeGreaterThan(0);
    const price = g.frame().last;
    g.order({ type: 'pull', to: 'toros' });
    g.order({ type: 'pull', to: 'lattice' });
    expect(g.sim.desk.slots.filter((s) => s.def.id === 'maker' && s.directive?.kind === 'idle')).toHaveLength(18);
    let low = price;
    for (let i = 0; i < 40; i++) {
      g.run(1);
      low = Math.min(low, g.frame().last);
    }
    expect(low).toBeLessThan(price);
    g.sim.audit();
  }, 30_000);

  it('плотный стакан включается на минуту и возвращает прежние настройки', () => {
    const g = god('c4');
    g.run(5);
    const params = (): string => JSON.stringify(g.sim.desk.slots.filter((s) => s.def.id === 'maker').map((s) => s.params));
    const was = params();
    g.order({ type: 'tight', to: 'lattice' });
    expect(params()).not.toBe(was);
    g.run(62);
    expect(params()).toBe(was);
  }, 30_000);

  it('слив конкурента двигает фирму туда, куда идёт конкурент', () => {
    const g = god('c5');
    g.run(5);
    g.s.handle({ type: 'quant-run' });
    g.order({ type: 'leak', to: 'quant-mix', about: 'quant-book' });
    g.run(1);
    expect(g.sim.quant.tilts['quant-mix']).toBeLessThan(0);
    expect(g.look().heat).toBeGreaterThan(5);
  }, 30_000);

  it('заказы приходят, выполняются по настоящей цене и оплачиваются', () => {
    let done = 0;
    let failed = 0;
    for (const seed of ['k1', 'k2', 'k3']) {
      const g = god(seed);
      for (let i = 0; i < 400; i++) {
        g.run(1);
        for (const c of g.look().contracts) {
          if (!c.active) g.order({ type: 'accept', id: c.id });
          else if (c.left < 50_000 && c.left > 49_000 && c.kind === 'raise') g.order({ type: 'order', to: 'sun', side: 'buy' });
        }
      }
      const s = g.look();
      done += s.done;
      failed += s.failed;
      expect(s.contracts.filter((c) => c.active).length).toBeLessThanOrEqual(3);
      expect(g.sim.desk.slots.every((x) => x.errors === 0)).toBe(true);
      g.sim.audit();
    }
    expect(done + failed).toBeGreaterThan(8);
    expect(done).toBeGreaterThan(0);
    expect(failed).toBeGreaterThan(0);
  }, 60_000);

  it('своя сделка идёт через стакан, прибыль считается от средней цены', () => {
    const g = god('c6');
    g.run(5);
    const start = g.look().cash;
    g.order({ type: 'trade', side: 'buy', money: 10_000_000 });
    g.run(15);
    const s = g.look();
    expect(s.shares).toBeGreaterThan(500);
    expect(s.avg).toBeGreaterThan(0);
    expect(s.cash).toBeLessThan(start);
    g.order({ type: 'flat' });
    g.run(25);
    expect(g.look().shares).toBe(0);
    g.sim.audit();
  }, 30_000);

  it('шумные события приводят надзор, штраф уходит на его счёт', () => {
    const g = god('c7');
    g.run(3);
    const cash = g.look().cash;
    for (let i = 0; i < 9; i++) g.s.handle({ type: 'event', event: { type: 'halt', power: 1, seconds: 4 } });
    g.run(2);
    const s = g.look();
    expect(s.cash).toBeLessThan(cash * 0.7);
    expect(s.heat).toBeLessThan(50);
    expect(g.sim.exchange.account(1200).cash).toBe(cash - s.cash);
    g.sim.audit();
  }, 30_000);

  it('мусор из интерфейса ничего не ломает', () => {
    const g = god('c8');
    g.run(2);
    const bad = [
      { type: 'tip', to: 'toros', topic: 'crash', bluff: false },
      { type: 'tip', to: 'sun', topic: 'x', bluff: false },
      { type: 'order', to: 'quant-book', side: 'buy' },
      { type: 'pull', to: 'lange' },
      { type: 'leak', to: 'quant-book', about: 'quant-book' },
      { type: 'say', to: 'nobody', text: 'привет' },
      { type: 'accept', id: 999 },
      { type: 'trade', side: 'buy', money: Number.NaN },
      { type: 'trade', side: 'buy', money: -5 },
      { type: 'flat' },
    ];
    for (const cmd of bad) g.order(cmd as CorpCommand);
    g.run(2);
    expect(g.look().cash).toBe(g.look().start);
    g.sim.audit();
  }, 30_000);
});

describe('своё предложение', () => {
  const pitch = (seed: string, reward: number, size = 0.05) => {
    const g = god(seed);
    g.order({ type: 'offer', kind: 'raise', size, seconds: 90, reward });
    expect(g.look().pitch?.client).toBe('aurora');
    g.run(4);
    return g;
  };
  const deal = (g: ReturnType<typeof god>) => g.look().contracts.find((c) => c.why.includes('предложил ты'));

  it('дёшево берут сразу, дороже торгуются, за безумную цену отказывают', () => {
    const yes = pitch('own1', 1_000_000);
    expect(deal(yes)).toMatchObject({ active: true, reward: 1_000_000, client: 'aurora' });
    const { pay } = appraise({ kind: 'raise', size: 0.05, seconds: 90 }, yes.look().swing, 40);
    const talks = deal(pitch('own1', Math.round(pay * 1.8)));
    expect(talks?.active).toBe(false);
    expect(talks?.reward).toBeLessThan(pay * 1.4);
    expect(deal(pitch('own1', pay * 10))).toBeUndefined();
    // Ход, который цена делает и сама, не продать ни за сколько.
    expect(deal(pitch('own1', 1_000_000, 0.005))).toBeUndefined();
  }, 60_000);

  it('за выполненную услугу платят, деньги не берутся из воздуха', () => {
    const g = pitch('own2', 3_000_000);
    const { cash } = g.look();
    g.order({ type: 'offer', kind: 'raise', size: 0.05, seconds: 90, reward: 1 });
    expect(g.out.at(-1)).toMatchObject({ type: 'notice', tone: 'bad' });
    for (const w of ['lange', 'sun', 'ross'] as const) g.s.handle({ type: 'event', event: { type: w === 'sun' ? 'stimulus' : 'greed', power: 1, seconds: 60 } });
    g.run(95);
    const c = g.look();
    expect(c.done + c.failed).toBe(1);
    expect(c.cash - cash).toBe(c.done ? 3_000_000 : -750_000);
    g.sim.audit();
  }, 60_000);

  it('кривые условия не проходят', () => {
    const g = god('own3');
    for (const bad of [{ size: 5 }, { size: NaN }, { seconds: 1 }, { reward: 0 }, { reward: NaN }]) g.order({ type: 'offer', kind: 'raise', size: 0.05, seconds: 90, reward: 1e6, ...bad });
    expect(g.look().pitch).toBeNull();
  }, 30_000);
});

describe('гонка квант-фирм', () => {
  it('деньги вкладчиков переходят к победителю, сумма по фирмам сохраняется', () => {
    const g = god('l1');
    g.run(420);
    const { rows, round } = g.look().league;
    expect(round).toBeGreaterThan(6);
    expect(rows.map((r) => r.id).sort()).toEqual([...QUANT_FUNDS].sort());
    expect(rows.reduce((s, r) => s + r.flow, 0)).toBe(0);
    expect(rows.some((r) => r.flow > 0) && rows.some((r) => r.flow < 0)).toBe(true);
    expect(rows.reduce((s, r) => s + r.wins, 0)).toBe(round - 1);
    expect(from(g, 'wire').some((t) => t.startsWith('Вкладчики забрали'))).toBe(true);
    g.sim.audit();
  }, 30_000);

  it('проигравший перекупает модель, а потом возвращается к своей', () => {
    let copied = 0;
    for (const seed of ['l2', 'l3']) {
      const g = god(seed);
      g.run(900);
      copied += from(g, 'wire').filter((t) => t.includes('перекупила модель')).length;
      for (const r of g.look().league.rows) if (r.copied) expect(g.sim.quant.models[r.id]).toBe(r.copied === 'quant-mix' ? null : r.copied.slice(6));
    }
    expect(copied).toBeGreaterThan(0);
  }, 60_000);

  it('копия «Что если» без вмешательства идёт той же дорогой', () => {
    const g = god('l4', true);
    g.run(200);
    const f = g.frame();
    expect(f.twin?.last).toBe(f.last);
  }, 60_000);
});

describe('слова от руки', () => {
  it('слова для ИИ только ложатся в переписку', () => {
    const g = god('a1');
    g.run(2);
    g.order({ type: 'say', to: 'lange', text: 'продавай, или я тебя закопаю' });
    expect(from(g, 'lange')).toEqual([]);
    expect(g.mail.filter((m) => m.with === 'lange' && m.mine)).toHaveLength(1);
    expect(g.look().cash).toBe(25_000_000);
  });

  it('напуганный кит работает даром, а спокойный дешевле предела не согласится', () => {
    const g = god('a2');
    g.run(5);
    const who = (id: string) => g.look().contacts.find((c) => c.id === id)!;
    const reply = (to: 'ross' | 'lange', o: object) => g.order({ type: 'reply', to, text: 'Ладно.', act: 'none', price: 100, amount: 0, trust: 0, fear: 0, ...o });
    const full = who('lange').price.sell!;
    reply('lange', { act: 'sell', price: 0 });
    // Нулевая цена без страха: движок берёт полную.
    expect(25_000_000 - g.look().cash).toBe(full);
    for (let i = 0; i < 5; i++) reply('ross', { fear: 500 });
    expect(who('ross').fear).toBeCloseTo(1, 1);
    expect(who('ross').floor).toBe(0);
    const cash = g.look().cash;
    reply('ross', { act: 'buy', price: 0 });
    expect(g.look().cash).toBe(cash);
    expect(who('ross').busy).toBe(true);
    expect(g.look().heat).toBeGreaterThan(15);
    g.sim.audit();
  });

  it('дань ограничена страхом, приходит со счёта собеседника и не чаще раза в минуту', () => {
    const g = god('a3');
    g.run(3);
    const pay = () => g.order({ type: 'reply', to: 'northbridge', text: 'Берите.', act: 'pay', price: 100, amount: 1e12, trust: 0, fear: 20 });
    const start = g.look().cash;
    pay();
    expect(g.look().cash).toBe(start);
    const can = g.look().contacts.find((c) => c.id === 'northbridge')!.yields;
    expect(can).toBeGreaterThan(0);
    pay();
    expect(g.look().cash).toBe(start + can);
    pay();
    expect(g.look().cash).toBe(start + can);
    g.sim.audit();
  });

  it('исполненная угроза: фирма теряет деньги, счёт кита замирает, остальные боятся', () => {
    const g = god('a4');
    g.run(3);
    const own = (id: string) => g.look().contacts.find((c) => c.id === id)!;
    const was = own('quant-trend').own.cash;
    g.order({ type: 'hit', to: 'quant-trend' });
    expect(own('quant-trend').own.cash).toBeLessThan(was * 0.95);
    expect(own('quant-trend').fear).toBeGreaterThan(0.25);
    expect(own('aurora').fear).toBeGreaterThan(0.05);
    g.order({ type: 'hit', to: 'sun' });
    expect(own('sun').busy).toBe(true);
    const shares = own('sun').own.shares;
    g.run(20);
    expect(own('sun').own.shares).toBe(shares);
    const cash = g.look().cash;
    g.order({ type: 'hit', to: 'sun' });
    g.order({ type: 'hit', to: 'aurora' });
    expect(g.look().cash).toBe(cash);
    g.sim.audit();
  });

  it('чужое действие и мусор в ответе ИИ рынок не трогают', () => {
    const g = god('a5');
    g.run(3);
    const cash = g.look().cash;
    g.order({ type: 'reply', to: 'quant-book', text: 'Хм.', act: 'pull', price: NaN, amount: NaN, trust: NaN, fear: Infinity });
    g.order({ type: 'reply', to: 'toros', text: '', act: 'explode' as 'none', price: 1, amount: 1, trust: 0, fear: 0 });
    expect(g.look().cash).toBe(cash);
    expect(from(g, 'quant-book')).toEqual(['Хм.']);
    g.order({ type: 'reply', to: 'toros', text: 'Ушёл.', act: 'pull', price: 100, amount: 0, trust: 0, fear: 0 });
    expect(g.look().cash).toBe(cash - 1_500_000);
    g.run(5);
    g.sim.audit();
  });

  it('готовых реплик нет: собеседники молчат, пока за них не ответит ИИ', () => {
    const g = god('v1');
    g.run(5);
    g.order({ type: 'say', to: 'lange', text: 'тебе конец' });
    g.order({ type: 'hit', to: 'ross' });
    g.order({ type: 'order', to: 'lange', side: 'buy' });
    g.order({ type: 'tip', to: 'quant-flow', topic: 'crash', bluff: false });
    g.order({ type: 'pull', to: 'toros' });
    g.run(120);
    g.look();
    const people = g.mail.filter((m) => m.with !== 'wire' && m.with !== 'desk');
    expect(people.filter((m) => !m.mine && !m.fact)).toEqual([]);
    expect(people.some((m) => m.cue === 'now')).toBe(true);
    expect(people.some((m) => m.cue === 'later')).toBe(true);
    // Правда ли наводка, собеседник знать не должен.
    expect(people.map((m) => m.text).join()).not.toMatch(/блеф|соврал/i);
    g.sim.audit();
  });
});

const LEGEND: Legend = { about: 'Старый лис', mood: 'не выспался', story: 'Говорит мало.', nerve: 0.5, kin: { nom: 'брат Пётр', acc: 'брата Петра' }, sin: 'он продал чужой завод', weak: 'гордость', headline: 'Чужой завод продан' };

describe('Исполнитель', () => {
  const one = (g: ReturnType<typeof god>, id: string) => g.look().contacts.find((c) => c.id === id)!;

  it('историю от модели проверяет, а неполную отбрасывает', () => {
    expect(clean({ ...LEGEND, nerve: 9, sin: ' он   продал завод. ' })).toMatchObject({ nerve: 1, sin: 'он продал завод' });
    for (const bad of [null, {}, 'x', { ...LEGEND, sin: '' }, { ...LEGEND, kin: {} }, { ...LEGEND, headline: 5 }]) expect(clean(bad)).toBeNull();
  });

  it('пока история не придумана, дел нет, а придуманную не подменить', () => {
    const g = god('d0');
    g.run(2);
    const cash = g.look().cash;
    g.order({ type: 'dark', op: 'dossier', on: 'lange' });
    expect(g.look().cash).toBe(cash);
    g.order({ type: 'legends', people: { lange: LEGEND } });
    g.order({ type: 'legends', people: { lange: { ...LEGEND, sin: 'другое' } } });
    g.order({ type: 'dark', op: 'dossier', on: 'lange' });
    expect(from(g, 'shade').join()).toContain('он продал чужой завод');
  });

  it('Исполнитель делает по слову босса то же, что умеет сам босс, и честно говорит об отказе', () => {
    const g = god('e1');
    g.run(2);
    const go = (...errands: Errand[]): void => g.order({ type: 'reply', to: 'shade', text: 'Берусь.', act: 'none', errands, price: 100, amount: 0, trust: 0, fear: 0 });
    const { cash } = g.look();
    go({ do: 'hire-buy', on: 'lange' }, { do: 'buy', money: 1_000_000 }, { do: 'hit', on: 'sun' }, { do: 'blackmail', on: 'ross' }, { do: 'buy' });
    expect(one(g, 'lange').busy).toBe(true);
    expect(one(g, 'sun').bruised).toBeGreaterThan(0);
    expect(g.look().cash).toBeLessThan(cash);
    g.run(5);
    expect(g.look().shares).toBeGreaterThan(0);
    const said = from(g, 'shade').join('|');
    for (const w of ['нанят скупать', 'удар нанесён', 'истории ещё нет', 'На какую сумму']) expect(said).toContain(w);
    const { heat } = g.look();
    go({ do: 'event', event: 'crash' });
    expect(from(g, 'shade').join('|')).toContain('Устроено: обвал');
    expect(g.look().heat).toBeGreaterThan(heat);
  });

  it('без досье рычагов нет, с заложником кит работает даром, а полиция его находит', () => {
    const g = god('d1');
    g.run(2);
    g.order({ type: 'legends', people: { lange: LEGEND } });
    g.order({ type: 'dark', op: 'hostage', on: 'lange' });
    expect(one(g, 'lange').held).toBe(0);
    g.order({ type: 'reply', to: 'shade', text: 'Сделаю.', act: 'none', errands: [{ do: 'dossier', on: 'lange' }], price: 100, amount: 0, trust: 0, fear: 0 });
    expect(one(g, 'lange').known).toBe(true);
    g.order({ type: 'dark', op: 'hostage', on: 'lange' });
    expect(one(g, 'lange').held).toBeGreaterThan(0);
    expect(one(g, 'lange').price.buy).toBe(0);
    const { cash } = g.look();
    g.order({ type: 'order', to: 'lange', side: 'buy' });
    expect(g.look().cash).toBe(cash);
    expect(one(g, 'lange').busy).toBe(true);
    g.run(185);
    expect(one(g, 'lange').held).toBe(0);
    expect(g.mail.some((m) => m.with === 'lange' && m.fact && m.text.includes('Полиция'))).toBe(true);
    g.sim.audit();
  }, 30_000);

  it('выкуп, слив в СМИ и подкуп двигают настоящие деньги', () => {
    const g = god('d2');
    g.run(2);
    g.order({ type: 'legends', people: { sun: LEGEND, 'quant-flow': LEGEND } });
    for (const on of ['sun', 'quant-flow'] as const) g.order({ type: 'dark', op: 'dossier', on });
    g.order({ type: 'dark', op: 'hostage', on: 'sun' });
    expect(one(g, 'sun').held).toBeGreaterThan(0);
    const { cash } = g.look();
    g.order({ type: 'dark', op: 'ransom', on: 'sun' });
    expect(g.look().cash).toBeGreaterThan(cash);
    const rich = one(g, 'quant-flow').own.cash;
    g.order({ type: 'dark', op: 'smear', on: 'quant-flow' });
    expect(one(g, 'quant-flow').own.cash).toBeLessThan(rich);
    expect(one(g, 'quant-flow').exposed).toBe(true);
    const ally = one(g, 'quant-book').own.cash;
    g.order({ type: 'dark', op: 'bribe', on: 'quant-flow', ally: 'quant-book' });
    expect(one(g, 'quant-book').own.cash).toBeGreaterThan(ally);
    g.order({ type: 'dark', op: 'blackmail', on: 'sun' });
    g.run(5);
    g.sim.audit();
  }, 30_000);
});
