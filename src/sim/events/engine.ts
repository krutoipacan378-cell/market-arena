import type { Line } from '../news/press';
import type { NewsItem, Side } from '../../bots/types';
import type { Rng } from '../../core/rng';
import { type BotSlot, NORMAL, QUOTERS } from '../bot-desk';
import type { Simulation } from '../simulation';
import { type EventId, eventSpec } from './catalog';

/** Поправки к условиям рынка, пока событие действует. */
interface Mod {
  fear?: number;
  greed?: number;
  liquidity?: number;
  spread?: number;
  moon?: number;
  /** Потери и задержка приказов ботов. */
  loss?: number;
  delay?: number;
  /** Полуширина ценового коридора, доля. */
  band?: number;
  /** Надбавка к комиссии, ppm. */
  fee?: number;
  halt?: boolean;
}

export interface RunningEvent {
  readonly uid: number;
  readonly id: EventId;
  readonly power: number;
  readonly startedAt: number;
  readonly until: number;
}

interface Live extends RunningEvent {
  mod: Mod;
  onEnd?: () => void;
}

const S = 1000;
const REOPEN_MS = 180 * S;

/**
 * События «Бога». Цену никто не назначает: событие публикует новости, отдаёт приказы
 * конкретным ботам (они шлют обычные заявки со своих счетов) или меняет правила биржи.
 */
export class EventEngine {
  private readonly live: Live[] = [];
  private agenda: { at: number; run: () => void }[] = [];
  private nextUid = 1;
  /** Все запущенные события, старые в начале. */
  readonly history: RunningEvent[] = [];

  constructor(
    private readonly sim: Simulation,
    private readonly rng: Rng,
  ) {}

  get active(): readonly RunningEvent[] {
    return this.live;
  }

  step(): void {
    const { now } = this.sim;
    if (this.agenda.length > 0) {
      const due = this.agenda.filter((a) => a.at <= now);
      if (due.length > 0) {
        this.agenda = this.agenda.filter((a) => a.at > now);
        for (const a of due) a.run();
      }
    }
    let ended = false;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const e = this.live[i] as Live;
      if (now < e.until) continue;
      this.live.splice(i, 1);
      e.onEnd?.();
      ended = true;
    }
    if (ended) this.apply();
  }

  /** Складывает ползунки и все действующие события. */
  apply(): void {
    const { base, desk, exchange, gate } = this.sim;
    const m = { ...NORMAL, ...base };
    let loss = 0;
    let delay = 0;
    let band = 0.08;
    let fee = 0;
    let halt = false;
    for (const { mod } of this.live) {
      m.fear += mod.fear ?? 0;
      m.greed += mod.greed ?? 0;
      m.liquidity *= mod.liquidity ?? 1;
      m.spread = Math.max(m.spread, mod.spread ?? 1);
      m.moon = Math.max(m.moon, mod.moon ?? 1);
      loss = Math.max(loss, mod.loss ?? 0);
      delay = Math.max(delay, mod.delay ?? 0);
      band = Math.min(band, mod.band ?? band);
      fee += mod.fee ?? 0;
      halt ||= mod.halt ?? false;
    }
    m.fear = Math.min(1, m.fear);
    m.greed = Math.min(1, m.greed);
    m.liquidity = Math.max(0.05, m.liquidity);
    Object.assign(desk.mood, m);
    gate.loss = loss;
    gate.delay = delay;
    exchange.halted = halt;
    this.sim.bandWidth = band;
    this.sim.surcharge(fee);
  }

  trigger(id: EventId, power: number, seconds: number): string {
    const { now } = this.sim;
    const spec = eventSpec(id);
    const p = Math.min(1, Math.max(0.1, power));
    const t = Math.min(spec.range[1], Math.max(spec.range[0], seconds)) * S;
    const e: Live = { uid: this.nextUid++, id, power: p, startedAt: now, until: now + t, mod: {} };
    this.live.push(e);
    this.history.push({ uid: e.uid, id, power: p, startedAt: now, until: e.until });
    const say = this.run(e, p, t);
    this.apply();
    return say;
  }

  // Приёмы, из которых собраны события

  private after(ms: number, run: () => void): void {
    this.agenda.push({ at: this.sim.now + ms, run });
  }

  private news(line: Line | readonly [Line, Readonly<Record<string, string>>], sentiment: number, category: NewsItem['category'], source: string, importance: 1 | 2 | 3 = 3, kind: NewsItem['kind'] = 'fact', about?: number): NewsItem {
    const headline = typeof line === 'string' ? this.sim.words.say(line) : this.sim.words.say(line[0], line[1]);
    return this.sim.publish({ headline, sentiment, category, kind, source, importance }, about);
  }

  /** Свободные боты: без чужого приказа и не вышедшие из игры. */
  private free(test: (s: BotSlot) => boolean = () => true): BotSlot[] {
    return this.sim.desk.slots.filter((s) => !s.directive && !s.out && test(s));
  }

  private equity(s: BotSlot): number {
    return s.account.cash + s.account.shares * this.sim.exchange.lastPrice;
  }

  /** Приказ набрать или сбросить долю средств частями за время ms. */
  private order(s: BotSlot, side: Side, share: number, ms: number, kind: 'panic' | 'forced' | 'whale' | 'greed' | 'close', parts = 12, lag = 0): void {
    const have = side === 'sell' ? s.account.shares : s.account.cash / this.sim.exchange.lastPrice;
    const total = Math.floor(have * Math.min(1, share));
    if (total < 1) return;
    const startAt = this.sim.now + lag;
    this.sim.desk.setDirective(s.id, {
      kind,
      side,
      startAt,
      until: startAt + ms * 1.25,
      everyMs: Math.max(200, ms / parts),
      slice: Math.max(1, Math.ceil(total / parts)),
      left: total,
    });
  }

  private hush(list: readonly BotSlot[], ms: number, kind: 'idle' | 'hacked' | 'cat' = 'idle', slice = 0, everyMs = 1000): void {
    for (const s of list) {
      this.sim.desk.setDirective(s.id, {
        kind,
        side: 'random',
        startAt: this.sim.now,
        until: this.sim.now + ms,
        everyMs,
        slice: slice > 0 ? Math.max(1, Math.round((this.equity(s) * slice) / this.sim.exchange.lastPrice)) : 0,
        left: 1,
      });
    }
  }

  /** Принудительные продажи крупнейших держателей. */
  private forced(count: number, lo: number, hi: number, ms: number, spread = 2500): number {
    const list = this.free((s) => s.def.id !== 'maker')
      .sort((a, b) => b.account.shares - a.account.shares || a.id - b.id)
      .slice(0, count);
    for (const s of list) this.order(s, 'sell', this.rng.range(lo, hi), ms * 0.36, 'forced', 16, this.rng.range(0, spread));
    return list.length;
  }

  private scare(severity: number, ms: number): number {
    let n = 0;
    for (const s of this.free((b) => b.account.shares > 0)) {
      if (!this.rng.chance(s.def.panicProne * severity)) continue;
      this.order(s, 'sell', this.rng.range(0.45, 1), Math.min(4000, ms * 0.2), 'panic', 4, this.rng.exp(2500));
      n++;
    }
    return n;
  }

  /** Постепенно меняют долю акций n ботов с самым большим запасом нужного рода. */
  private drift(side: Side, n: number, share: number, ms: number): number {
    const power = (s: BotSlot): number => (side === 'sell' ? s.account.shares : s.account.cash);
    const list = this.free((s) => !QUOTERS.has(s.def.id))
      .sort((a, b) => power(b) - power(a) || a.id - b.id)
      .slice(0, n);
    for (const s of list) this.order(s, side, share * this.rng.range(0.6, 1.4), ms * 0.75, side === 'sell' ? 'forced' : 'whale', 14, this.rng.range(0, ms * 0.12));
    return list.length;
  }

  private crowd(ids: readonly string[], side: Side, chance: number, share: number, ms: number): number {
    let n = 0;
    for (const s of this.free((b) => ids.includes(b.def.id))) {
      if (!this.rng.chance(chance)) continue;
      this.order(s, side, share * this.rng.range(0.5, 1.5), ms * 0.5, side === 'buy' ? 'greed' : 'panic', 8, this.rng.range(0, ms * 0.4));
      n++;
    }
    return n;
  }

  private whale(side: Side, share: number, ms: number): BotSlot | null {
    const p = this.sim.exchange.lastPrice;
    const power = (s: BotSlot): number => (side === 'buy' ? s.account.cash : s.account.shares * p);
    const free = this.free((s) => s.def.id !== 'maker');
    const whales = free.filter((s) => s.def.id === 'whale');
    const best = (whales.length > 0 ? whales : free).sort((a, b) => power(b) - power(a) || a.id - b.id)[0];
    if (!best || power(best) < p) return null;
    this.order(best, side, share, ms * 0.6, 'whale', 40);
    return best;
  }

  // Сами события

  private run(e: Live, p: number, t: number): string {
    const { sim, rng } = this;
    switch (e.id) {
      case 'rate-up': {
        e.mod = { fear: 0.05 * p };
        this.news('Банк Аркадии неожиданно повысил ставку', -0.3 - 0.35 * p, 'economy', 'Центральный банк Аркадии');
        return `Ставка выше: ${this.drift('sell', Math.round(10 + 30 * p), 0.05 + 0.12 * p, t)} фондов понемногу продают акции`;
      }
      case 'rate-down': {
        e.mod = { greed: 0.05 * p };
        this.news('Банк Аркадии неожиданно снизил ставку', 0.3 + 0.35 * p, 'economy', 'Центральный банк Аркадии');
        return `Ставка ниже: ${this.drift('buy', Math.round(10 + 30 * p), 0.05 + 0.12 * p, t)} фондов понемногу покупают акции`;
      }
      case 'inflation': {
        e.mod = { greed: 0.25 * p, fear: 0.1 * p };
        this.news('Цены в Аркадии растут быстрее, чем ждали', 0.2 * p, 'economy', 'Экономический час');
        return `Инфляция: ${this.drift('buy', Math.round(10 + 25 * p), 0.05 + 0.1 * p, t)} ботов перекладывают деньги в акции`;
      }
      case 'recession': {
        e.mod = { fear: 0.12 + 0.2 * p, liquidity: 1 - 0.35 * p };
        const lines = ['Экономика Аркадии сокращается', 'Заводы Аркадии урезают заказы', 'Банки Аркадии перестали давать кредиты', 'Безработица в Аркадии растёт третий месяц'] as const;
        this.news(lines[0], -0.35 - 0.35 * p, 'economy', 'Экономический час');
        for (let i = 1; i < 4; i++) this.after((t * i) / 4, () => this.news(lines[i] as Line, -0.25 - 0.3 * p, 'economy', 'Экономический час', 2));
        return `Рецессия: ${this.drift('sell', Math.round(15 + 40 * p), 0.08 + 0.18 * p, t)} ботов сокращают акции`;
      }
      case 'stimulus': {
        this.news('Правительство Аркадии начинает скупать акции', 0.4 + 0.4 * p, 'economy', 'Агентство «Курс»');
        const rich = this.free((s) => s.def.id !== 'maker').sort((a, b) => b.account.cash - a.account.cash || a.id - b.id).slice(0, 2 + Math.round(4 * p));
        for (const s of rich) this.order(s, 'buy', 0.4 + 0.5 * p, t * 0.75, 'whale', 40);
        return `Госпрограмма: ${rich.length} крупных фондов ровно скупают акции по поручению`;
      }
      case 'tax': {
        e.mod = { fee: Math.round(12_000 * p) };
        this.news('В Аркадии ввели налог на срочные сделки', -0.15 - 0.2 * p, 'regulator', 'Финансовый надзор');
        return 'Комиссия выросла: спешить стало дорого, боты торгуют реже';
      }
      case 'good-news':
      case 'bad-news': {
        const n = sim.report(e.id === 'good-news' ? 1 : -1, 0.4 + 0.55 * p);
        return n.headline;
      }
      case 'crash': {
        const n = this.news(rng.pick(['Аврора признала дыру в отчётности', 'Банки требуют от фондов срочно закрыть позиции в Авроре', 'Завод Авроры остановлен на неопределённый срок'] as const), -1, 'scandal', 'Агентство «Курс»');
        const k = p / 0.7;
        const sellers = this.forced(Math.round(14 * k), Math.min(0.8, 0.45 * k), Math.min(1, 0.7 * k), t);
        return `${n.headline}. Срочно продают ${sellers} фондов, запаниковали ${this.scare(p, t)} ботов`;
      }
      case 'flash-crash': {
        e.mod = { liquidity: 1 - 0.5 * p };
        this.hush(this.free((s) => QUOTERS.has(s.def.id) && rng.chance(0.4 + 0.6 * p)), t * 0.55);
        const n = this.forced(Math.round(3 + 9 * p), 0.4 + 0.3 * p, 0.6 + 0.4 * p, t * 0.8, 800);
        this.after(t * 0.8, () => this.news('Биржа: падение вызвал сбой торгового робота, с Авророй всё в порядке', 0.35 + 0.3 * p, 'tech', 'Биржа, служба поддержки'));
        return `Робот сошёл с ума: ${n} крупных счетов продают без остановки, маркет-мейкеры ушли`;
      }
      case 'bubble': {
        e.mod = { greed: 0.3 + 0.5 * p };
        this.news('Все говорят: Аврора будет расти вечно', 0.35 + 0.3 * p, 'tweet', 'Соцсеть «Чик»');
        this.after(t * 0.35, () => this.news('Таксисты советуют пассажирам Аврору', 0.25 + 0.3 * p, 'absurd', 'Газета «Не может быть»', 2));
        this.after(t * 0.72, () => {
          e.mod = { fear: 0.25 + 0.45 * p };
          this.apply();
          this.news('Пузырь лопнул: первые продавцы забирают прибыль', -0.5 - 0.4 * p, 'market', 'Биржевой вестник');
          this.scare(0.5 + 0.6 * p, t);
        });
        return 'Пузырь надувается: никто не хочет продавать, все хотят купить';
      }
      case 'drought': {
        e.mod = { liquidity: 1 - 0.75 * p };
        const list = this.free((s) => QUOTERS.has(s.def.id) && rng.chance(0.3 + 0.65 * p));
        this.hush(list, t);
        return `Засуха: ${list.length} ботов убрали свои заявки, цена ходит рывками`;
      }
      case 'panic':
        return `Запаниковали ${this.scare(p / 0.7, t)} ботов: снимают заявки и продают`;
      case 'whale-buy':
      case 'whale-sell': {
        const side = e.id === 'whale-buy' ? 'buy' : 'sell';
        const w = this.whale(side, p * 1.07, t);
        if (!w) return 'Все крупные игроки уже заняты';
        return `${w.name} ${side === 'buy' ? 'скупает' : 'распродаёт'} крупный пакет`;
      }
      case 'pump-dump': {
        const gang = this.free((s) => !QUOTERS.has(s.def.id) && s.def.id !== 'whale' && s.account.cash > sim.exchange.lastPrice * 50)
          .sort((a, b) => b.account.cash - a.account.cash || a.id - b.id)
          .slice(0, Math.round(8 + 14 * p));
        for (const s of gang) this.order(s, 'buy', 0.5 + 0.4 * p, t * 0.28, 'greed', 10, rng.range(0, t * 0.05));
        let rumor = 0;
        this.after(t * 0.22, () => {
          rumor = this.news('Инсайд: завтра Аврору купят втрое дороже, успей', 0.45 + 0.4 * p, 'rumor', 'Канал «Инсайд на обед»', 3, 'rumor').id;
          this.crowd(['herd', 'noise', 'newbie', 'momentum'], 'buy', 0.35 + 0.4 * p, 0.35, t * 0.35);
        });
        this.after(t * 0.52, () => {
          for (const s of gang) {
            sim.desk.setDirective(s.id, null);
            this.order(s, 'sell', 0.95, t * 0.22, 'forced', 8, rng.range(0, t * 0.04));
          }
        });
        this.after(t * 0.82, () => {
          e.mod = { fear: 0.3 * p };
          this.apply();
          this.news('Никакой сделки по Авроре нет: слух запустили сами продавцы', -0.4 - 0.4 * p, 'rumor', 'Финансовый надзор', 3, 'denial', rumor);
        });
        return `${gang.length} сговорившихся ботов тихо набирают акции, скоро пустят слух`;
      }
      case 'collusion': {
        e.mod = { spread: 1 + 3.5 * p };
        this.after(t * 0.8, () => this.news('Надзор заметил сговор маркет-мейкеров и начал проверку', -0.15, 'regulator', 'Финансовый надзор', 2));
        return 'Маркет-мейкеры договорились: спред раздвинут, каждая сделка дороже';
      }
      case 'bankruptcy': {
        const s = this.free((b) => !QUOTERS.has(b.def.id)).sort((a, b) => this.equity(b) - this.equity(a) || a.id - b.id)[Math.round((1 - p) * 12)];
        if (!s) return 'Свободных фондов для банкротства не осталось';
        this.news(['Фонд «{name}» разорён и распродаёт всё', { name: s.name }], -0.35 - 0.4 * p, 'scandal', 'Агентство «Курс»');
        this.order(s, 'sell', 1, t * 0.6, 'close', 24);
        if (s.account.shares === 0) s.out = 'closed';
        this.scare(0.25 * p, t);
        this.after(t + REOPEN_MS, () => {
          s.out = null;
          if (s.directive?.kind === 'close') s.directive = null;
        });
        return `${s.name} разорился: продаёт все акции и закрывается`;
      }
      case 'newbies': {
        const guests = sim.desk.slots.filter((s) => s.out === 'dormant').slice(0, Math.max(3, Math.round(40 * p)));
        if (guests.length === 0) return 'Все зрители уже на рынке';
        for (const s of guests) s.out = null;
        e.mod = { greed: 0.08 * p };
        this.news('Толпы новичков открывают счета на бирже', 0.2 + 0.25 * p, 'market', 'Сводка торгов', 2);
        e.onEnd = () => {
          for (const s of guests) this.leave(s);
        };
        return `На рынок вышли ${guests.length} новичков со своими деньгами`;
      }
      case 'outage': {
        e.mod = { loss: 0.25 + 0.65 * p };
        this.news('Биржа сообщает о сбое: часть заявок теряется', -0.1 - 0.2 * p, 'tech', 'Биржа, служба поддержки', 2);
        return `Сбой биржи: теряется ${Math.round((0.25 + 0.65 * p) * 100)} % приказов`;
      }
      case 'latency': {
        const ms = Math.round(400 + 3600 * p);
        e.mod = { delay: ms };
        return `Приказы ботов опаздывают на ${(ms / 1000).toFixed(1).replace('.', ',')} с: они торгуют по старой картине`;
      }
      case 'hackers': {
        e.mod = { fear: 0.12 * p };
        const list = rng.shuffle(this.free((s) => s.def.id !== 'whale')).slice(0, Math.round(10 + 40 * p));
        this.hush(list, t, 'hacked', 0.05 + 0.1 * p, 900);
        this.news('Хакеры захватили торговые счета, биржа разбирается', -0.35 - 0.3 * p, 'hack', 'Киберсводка');
        return `Взломано ${list.length} счетов: они торгуют как попало`;
      }
      case 'halt': {
        e.mod = { halt: true };
        this.news('Торги Авророй остановлены', -0.05, 'tech', 'Биржа, служба поддержки');
        e.onEnd = () => void this.news('Торги Авророй возобновлены', 0.05, 'tech', 'Биржа, служба поддержки', 2);
        return `Биржа закрыта на ${Math.round(t / S)} с`;
      }
      case 'narrow-band': {
        const band = 0.03 - 0.026 * p;
        e.mod = { band };
        return `Сделки разрешены не дальше ${(band * 100).toFixed(1).replace('.', ',')} % от средней цены`;
      }
      case 'aliens': {
        const taken = rng.shuffle(this.free()).slice(0, Math.round(20 + 70 * p));
        this.hush(taken, t * 0.45);
        this.news('Над биржей завис светящийся диск, часть трейдеров исчезла', -0.1 - 0.2 * p, 'absurd', 'Газета «Не может быть»');
        this.after(t * 0.5, () => {
          for (const s of taken) {
            if (s.out) continue;
            sim.desk.setDirective(s.id, null);
            this.order(s, 'buy', 0.2 + 0.3 * p, t * 0.35, 'greed', 10, rng.range(0, t * 0.1));
          }
          this.news('Трейдеры вернулись и скупают Аврору, объяснить ничего не могут', 0.25 + 0.2 * p, 'absurd', 'Газета «Не может быть»', 2);
        });
        return `Похищено ${taken.length} ботов. Скоро вернут`;
      }
      case 'meme': {
        e.mod = { greed: 0.15 + 0.2 * p };
        this.news('Мем про Аврору посмотрели миллионы, её покупают ради шутки', 0.3 + 0.35 * p, 'tweet', 'Соцсеть «Чик»');
        return `Мем-мания: ${this.crowd(['herd', 'noise', 'newbie', 'martingale', 'panic'], 'buy', 0.3 + 0.5 * p, 0.3, t)} ботов покупают ради шутки`;
      }
      case 'prophet': {
        const s = this.free((b) => b.def.id === 'noise')[0] ?? this.free()[0];
        if (!s) return 'Пророков сегодня нет';
        const up = rng.chance(0.5);
        const from = sim.exchange.lastPrice;
        const id = this.news([up ? '{name} видел сон: Аврора пойдёт вверх' : '{name} видел сон: Аврора пойдёт вниз', { name: s.name }], (up ? 1 : -1) * (0.36 + 0.3 * p), 'absurd', 'Канал «Шёпот рынка»', 3, 'rumor').id;
        const n = this.crowd(['herd', 'noise', 'newbie', 'panic', 'martingale'], up ? 'buy' : 'sell', 0.25 + 0.5 * p, 0.3, t * 0.7);
        this.after(t * 0.9, () => {
          const move = sim.exchange.lastPrice / from - 1;
          const right = move !== 0 && move > 0 === up;
          this.news(right ? 'Пророк угадал: у него просят автограф' : 'Пророк ошибся: сон был про другую компанию', (up ? 1 : -1) * (right ? 0.15 : -0.35), 'absurd', 'Канал «Шёпот рынка»', 2, right ? 'confirm' : 'denial', id);
        });
        return `${s.name} вещает, ему поверили ${n} ботов`;
      }
      case 'greed':
        e.mod = { greed: 0.25 + 0.7 * p };
        this.news('Опрос: все трейдеры хотят ещё', 0.2 + 0.2 * p, 'absurd', 'Сводка торгов', 2);
        return 'Всеобщая жадность: продавать никто не хочет';
      case 'full-moon':
        e.mod = { moon: 1 + 3 * p };
        this.news('Полнолуние: трейдеры не спят и нажимают всё подряд', 0.02, 'absurd', 'Газета «Не может быть»', 1);
        return 'Полнолуние: случайные трейдеры торгуют в несколько раз чаще';
      case 'cat': {
        const s = this.free((b) => !QUOTERS.has(b.def.id)).sort((a, b) => this.equity(b) - this.equity(a) || a.id - b.id)[0];
        if (!s) return 'Все клавиатуры заняты';
        this.hush([s], t, 'cat', 0.012 + 0.03 * p, 500);
        this.news(['На клавиатуру фонда «{name}» лёг кот', { name: s.name }], -0.02, 'absurd', 'Соцсеть «Чик»', 2);
        return `${s.name}: по клавишам ходит кот`;
      }
    }
  }

  /** Новичок уходит: продаёт свои акции и возвращается на трибуну. */
  private leave(s: BotSlot): void {
    if (s.out) return;
    this.sim.exchange.cancelAll(s.id);
    if (s.account.shares === 0) {
      s.directive = null;
      s.out = 'dormant';
      return;
    }
    this.sim.desk.setDirective(s.id, null);
    this.order(s, 'sell', 1, 6000, 'panic', 4, this.rng.range(0, 6000));
    this.after(15_000, () => this.leave(s));
  }
}
