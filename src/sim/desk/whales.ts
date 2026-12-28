import type { Side } from '../../core/exchange';
import { Rng } from '../../core/rng';
import type { Simulation } from '../simulation';
import { type ChatId, type Line, LINES, lots, px, WHALES, type WhaleId, type WhaleSpec, whaleSpec } from './cast';
import { type Intent, parse } from './talk';

export interface ChatMsg {
  readonly id: number;
  /** Рыночное время, мс. */
  readonly t: number;
  readonly chat: ChatId;
  readonly from: WhaleId | 'me' | 'risk' | 'system';
  readonly text: string;
  readonly tone?: 'good' | 'bad';
}

/** Запрос котировки. Сторону кит не говорит: в этом и риск. */
export interface Rfq {
  readonly whale: WhaleId;
  readonly qty: number;
  readonly until: number;
  /** Цена, которую предлагают модели деска. */
  readonly bid: number;
  readonly ask: number;
}

/** Кит ждёт ответа «да» или «нет». */
export interface Pending {
  readonly whale: WhaleId;
  readonly kind: 'hold' | 'counter';
  readonly until: number;
  /** Для встречной цены: сторона деска. */
  readonly side: Side;
  readonly qty: number;
  readonly price: number;
  /** Насколько встречная цена была выгодна киту, когда он её назвал, тики. */
  readonly edge: number;
}

/** Память о слове кита. Переносится между днями. */
export interface Bond {
  readonly trust: number;
  readonly kept: number;
  readonly broken: number;
}
export type Bonds = Readonly<Partial<Record<WhaleId, Bond>>>;

export interface WhaleState extends Bond {
  readonly id: WhaleId;
  /** Прибыль деска от блоков с этим китом: по цене через минуту после каждой сделки. */
  readonly edge: number;
  readonly deals: number;
}

/** Что киты знают о деске и что могут с ним сделать. */
export interface DeskLink {
  /** Отклонение позиции деска от нейтральной, лоты. */
  position(): number;
  /** Больше этого деск держать не может. */
  hard(): number;
  /** Куплено минус продано деском на бирже с начала дня, лоты. */
  pressure(): number;
  /** Расчётная пара цен для блока. */
  suggest(qty: number): { bid: number; ask: number };
  /** Рассчитать блок: side — сторона деска. */
  settle(whale: WhaleId, side: Side, price: number, qty: number): boolean;
}

interface Plan {
  dir: 1 | -1;
  qty: number;
  startAt: number;
  secs: number;
  live: boolean;
  /** Кит обещал это направление вслух. */
  said: 1 | -1 | null;
  /** Акций у кита, когда он начал. */
  had: number;
}

interface Whale {
  readonly spec: WhaleSpec;
  readonly bot: number;
  trust: number;
  kept: number;
  broken: number;
  edge: number;
  deals: number;
  plan: Plan | null;
  /** Скрытая сторона открытого запроса. */
  hidden: { dir: 1 | -1; more: boolean } | null;
  busyUntil: number;
  /** Должен деску: следующая наводка будет честной. */
  owes: boolean;
  lastAnswer: number;
  lastPitch: number;
  /** Когда сделка в последний раз добавила доверия. */
  lastWarm: number;
  lastWait: number;
}

/** Отложенная проверка: что стало с ценой после сделки или совета. */
interface Review {
  readonly at: number;
  readonly run: () => void;
}

const RFQ_MS = 30_000;
const ASK_MS = 20_000;
const HOLD_MS = 40_000;
const round50 = (n: number): number => Math.max(50, Math.round(n / 50) * 50);

/** Пять китов: переписка с деском и настоящие заявки на бирже, которыми они двигают цену. */
export class WhaleDesk {
  readonly log: ChatMsg[] = [];
  rfq: Rfq | null = null;
  pending: Pending | null = null;
  private readonly whales: Whale[];
  private readonly reviews: Review[] = [];
  private hold: { whale: Whale; dir: 1 | -1; until: number; from: number } | null = null;
  private nextMove: number;
  private nextGossip = 0;
  private nextId = 1;
  private strikes = 0;
  /** До этого момента комплаенс не пропускает советы китам. */
  private muted = 0;

  constructor(
    private readonly sim: Simulation,
    bots: Readonly<Record<WhaleId, number>>,
    private readonly rng: Rng,
    private readonly link: DeskLink,
    bonds: Bonds = {},
  ) {
    this.whales = WHALES.map((spec) => ({
      spec,
      bot: bots[spec.id],
      trust: bonds[spec.id]?.trust ?? 50,
      kept: bonds[spec.id]?.kept ?? 0,
      broken: bonds[spec.id]?.broken ?? 0,
      edge: 0,
      deals: 0,
      plan: null,
      hidden: null,
      busyUntil: 0,
      owes: false,
      lastAnswer: -Infinity,
      lastPitch: -Infinity,
      lastWarm: -Infinity,
      lastWait: -Infinity,
    }));
    for (const w of this.whales) this.rest(w);
    this.nextMove = sim.now;
  }

  states(): WhaleState[] {
    return this.whales.map((w) => ({ id: w.spec.id, trust: Math.round(w.trust), kept: w.kept, broken: w.broken, edge: w.edge, deals: w.deals }));
  }

  /** Признак для модели «Слова китов»: обещания, которые ещё исполняются, с поправкой на честность. */
  words(): number {
    let x = 0;
    for (const w of this.whales) {
      const p = w.plan;
      if (!p || p.said === null) continue;
      const faith = (w.kept + 1.5) / (w.kept + w.broken + 2.5);
      x += p.said * Math.min(1, p.qty / 2000) * (2 * faith - 1);
    }
    return Math.max(-1, Math.min(1, x));
  }

  /** Открытие дня: деск подключился. */
  open(): void {
    this.nextMove = this.sim.now + 9000;
    const first = this.whales.find((w) => w.spec.id === 'sun') as Whale;
    this.say(first, 'hello');
    this.post('floor', 'system', 'Общий канал площадки: киты видят его все. Личные сообщения видит только адресат.');
  }

  // Рынок

  private get mid(): number {
    return this.sim.market.mid;
  }

  /** Средняя цена, по которой такой объём прошёл бы через стакан прямо сейчас. */
  sweep(dir: 1 | -1, qty: number): number {
    const levels = this.sim.exchange.depth(dir > 0 ? 'sell' : 'buy', 400);
    let left = qty;
    let sum = 0;
    let far = this.mid;
    for (const l of levels) {
      const q = Math.min(left, l.qty);
      sum += q * l.price;
      left -= q;
      far = l.price;
      if (left <= 0) break;
    }
    return (sum + left * far * (1 + dir * 0.01)) / qty;
  }

  private rest(w: Whale): void {
    w.plan = null;
    this.sim.desk.setDirective(w.bot, { kind: 'idle', side: 'buy', startAt: this.sim.now, until: Infinity, everyMs: 60_000, slice: 1, left: 1 });
  }

  private launch(w: Whale, dir: 1 | -1, qty: number, delaySec: number, said: 1 | -1 | null = null, secs = this.rng.range(...w.spec.secs)): void {
    w.plan = { dir, qty, startAt: this.sim.now + delaySec * 1000, secs, live: false, said, had: 0 };
  }

  private runPlans(): void {
    const { now } = this.sim;
    for (const w of this.whales) {
      const p = w.plan;
      if (!p) continue;
      if (!p.live && now >= p.startAt) {
        p.live = true;
        p.had = this.sim.exchange.account(w.bot).shares;
        this.sim.desk.setDirective(w.bot, {
          kind: 'whale',
          side: p.dir > 0 ? 'buy' : 'sell',
          startAt: now,
          until: now + p.secs * 1500,
          everyMs: 500,
          slice: Math.ceil(p.qty / (p.secs * 2)),
          left: p.qty,
        });
      } else if (p.live && !this.sim.desk.slot(w.bot)?.directive) {
        this.verdict(w, p);
        this.rest(w);
        w.busyUntil = now + this.rng.range(15_000, 40_000);
      }
    }
  }

  /** План исполнен: сверяем с тем, что кит говорил. */
  private verdict(w: Whale, p: Plan): void {
    const traded = (this.sim.exchange.account(w.bot).shares - p.had) * p.dir;
    if (p.said === null || traded < p.qty * 0.1) return;
    const done = `${w.spec.short} ${p.dir > 0 ? 'купил' : 'продал'}${this.fem(w)} на бирже ${lots(traded)} акций`;
    if (p.said === p.dir) {
      w.kept++;
      this.post(w.spec.id, 'system', `${done}. Слово сдержано.`, 'good');
    } else {
      w.broken++;
      this.post(w.spec.id, 'system', `${done}, хотя обещал${this.fem(w)} обратное.`, 'bad');
    }
  }

  private fem(w: Whale): string {
    return w.spec.id === 'sun' || w.spec.id === 'foss' ? 'а' : '';
  }

  // Ход времени

  /** Прогрев: киты торгуют молча, чтобы у моделей была история с их объёмами. */
  warm(): void {
    this.runPlans();
    if (this.sim.now < this.nextMove) return;
    this.nextMove = this.sim.now + this.rng.range(35_000, 80_000);
    const w = this.rng.pick(this.whales);
    if (!w.plan) this.launch(w, this.lean(w), round50(this.rng.range(...w.spec.size)), 0);
  }

  step(): void {
    const { now } = this.sim;
    this.runPlans();
    for (let i = this.reviews.length - 1; i >= 0; i--) {
      const r = this.reviews[i] as Review;
      if (now < r.at) continue;
      this.reviews.splice(i, 1);
      r.run();
    }
    if (this.rfq && now >= this.rfq.until) this.dropRfq('silent', -4, 1);
    if (this.pending && now >= this.pending.until) {
      const w = this.of(this.pending.whale);
      if (this.pending.kind === 'hold') this.say(w, 'holdNo');
      this.pending = null;
    }
    this.watchHold();
    if (now % 1000 === 0) this.gossip();
    if (now >= this.nextMove && !this.rfq && !this.pending) {
      this.nextMove = now + this.rng.range(16_000, 30_000);
      this.move();
    }
  }

  private of(id: WhaleId): Whale {
    return this.whales.find((w) => w.spec.id === id) as Whale;
  }

  /** Куда киту хочется: к равновесию между деньгами и акциями. */
  private lean(w: Whale): 1 | -1 {
    const a = this.sim.exchange.account(w.bot);
    const share = (a.shares * this.mid) / Math.max(1, a.cash + a.shares * this.mid);
    return this.rng.chance(Math.max(0.1, Math.min(0.9, 0.5 + (0.5 - share) * 3))) ? 1 : -1;
  }

  private move(): void {
    const free = this.whales.filter((w) => !w.plan && w.busyUntil <= this.sim.now);
    if (free.length === 0) return;
    const w = this.rng.pick(free);
    const dir = this.lean(w);
    const qty = round50(this.rng.range(...w.spec.size));
    const roll = this.rng.next();
    if (roll < 0.52) this.askQuote(w, dir, qty);
    else if (roll < 0.82) this.tip(w, dir, qty);
    else if (roll < 0.92) this.askHold(w, qty);
    // Молчаливый план: в чате ничего, на графике всё видно.
    else this.launch(w, dir, qty, 1);
  }

  private askQuote(w: Whale, dir: 1 | -1, raw: number): void {
    const room = this.link.hard() - Math.abs(this.link.position());
    const qty = round50(Math.min(raw * 0.7, room, 1500));
    if (room < 100) {
      this.launch(w, dir, raw, 1);
      return;
    }
    w.hidden = { dir, more: this.rng.chance((1 - w.spec.honesty) * 0.8) };
    this.rfq = { whale: w.spec.id, qty, until: this.sim.now + RFQ_MS, ...this.link.suggest(qty) };
    this.say(w, 'rfq', { q: qty });
  }

  private tip(w: Whale, dir: 1 | -1, qty: number): void {
    const honest = w.owes || this.rng.chance(Math.min(0.98, w.spec.honesty + (w.trust - 50) / 200));
    w.owes = false;
    const said = honest ? dir : ((-dir) as 1 | -1);
    this.launch(w, dir, qty, this.rng.range(12, 22), said);
    this.say(w, said > 0 ? 'tipBuy' : 'tipSell', { q: qty });
    this.watchFront(w, said);
  }

  private askHold(w: Whale, qty: number): void {
    this.launch(w, 1, qty, 6, 1);
    this.pending = { whale: w.spec.id, kind: 'hold', until: this.sim.now + ASK_MS, side: 'buy', qty, price: 0, edge: 0 };
    this.say(w, 'hold', { q: qty });
  }

  /** Деск узнал о чужой крупной заявке и сам влез вперёд. */
  private watchFront(w: Whale, said: 1 | -1): void {
    const before = this.link.pressure();
    this.reviews.push({
      at: this.sim.now + 11_000,
      run: () => {
        if ((this.link.pressure() - before) * said < 150 || !this.rng.chance(0.6)) return;
        w.trust = Math.max(0, w.trust - 6);
        this.say(w, 'front');
      },
    });
  }

  private watchHold(): void {
    const h = this.hold;
    if (!h) return;
    if ((this.link.pressure() - h.from) * h.dir < -100) {
      h.whale.trust = Math.max(0, h.whale.trust - 18);
      this.say(h.whale, 'holdBroken', {}, 'bad');
      this.hold = null;
    } else if (this.sim.now >= h.until) {
      h.whale.trust = Math.min(100, h.whale.trust + 12);
      h.whale.owes = true;
      this.say(h.whale, 'holdKept', {}, 'good');
      this.hold = null;
    }
  }

  // Котировка по запросу

  private dropRfq(line: 'silent' | 'pass' | 'dear' | 'wide', trust: number, delay: number): void {
    const r = this.rfq;
    if (!r) return;
    const w = this.of(r.whale);
    this.rfq = null;
    w.trust = Math.max(0, w.trust + trust);
    this.say(w, line);
    if (w.hidden) this.launch(w, w.hidden.dir, r.qty, delay);
    w.hidden = null;
  }

  quote(id: WhaleId, bid: number, ask: number): void {
    const r = this.rfq;
    if (!r || r.whale !== id) {
      this.post(id, 'system', 'Открытого запроса цены уже нет.');
      return;
    }
    const w = this.of(id);
    if (!(bid > 0 && ask > bid) || !Number.isSafeInteger(bid) || !Number.isSafeInteger(ask)) {
      this.post(id, 'system', 'Цена покупки должна быть ниже цены продажи.');
      return;
    }
    this.post(id, 'me', `${px(bid)} / ${px(ask)}`);
    const { mid } = this;
    if ((ask - bid) / mid > 0.012) {
      this.say(w, 'wide');
      w.trust = Math.max(0, w.trust - 2);
      return;
    }
    const { dir, more } = w.hidden ?? { dir: 1 as const, more: false };
    const alt = this.sweep(dir, r.qty);
    // За скорость и доверие кит готов заплатить чуть больше биржи.
    const slack = (w.trust - 50) * 0.16 + this.rng.range(-3, 5);
    const price = dir > 0 ? ask : bid;
    if (dir > 0 ? price > alt + slack : price < alt - slack) {
      this.dropRfq('dear', -1, 1);
      return;
    }
    this.rfq = null;
    w.hidden = null;
    if (!this.deal(w, dir, price, r.qty, 4)) return;
    if (more) {
      const extra = round50(r.qty * this.rng.range(0.8, 1.5));
      this.launch(w, dir, extra, this.rng.range(4, 10));
      this.reviews.push({
        at: this.sim.now + 25_000,
        run: () => this.post(id, 'system', `${w.spec.short} после сделки с тобой ${dir > 0 ? 'докупает' : 'допродаёт'} на бирже ещё ${lots(extra)} акций.`, 'bad'),
      });
    } else w.busyUntil = this.sim.now + 45_000;
  }

  /** Блок прошёл. dir — сторона кита. */
  private deal(w: Whale, dir: 1 | -1, price: number, qty: number, warmth: number): boolean {
    const side: Side = dir > 0 ? 'sell' : 'buy';
    if (!this.link.settle(w.spec.id, side, price, qty)) {
      this.post(w.spec.id, 'system', 'Сделка не прошла: не хватает лимита, свободных денег или акций. Сними часть заявок.', 'bad');
      return false;
    }
    this.say(w, 'deal', { q: qty, p: price });
    this.post(w.spec.id, 'system', `Ты ${side === 'buy' ? 'купил' : 'продал'} ${lots(qty)} акций по ${px(price)}.`);
    // Доверие растёт от службы киту, а не от россыпи мелких сделок подряд.
    if (this.sim.now - w.lastWarm >= 60_000) {
      w.lastWarm = this.sim.now;
      w.trust = Math.min(100, w.trust + warmth);
    }
    w.deals++;
    this.reviews.push({
      at: this.sim.now + 60_000,
      run: () => {
        const won = (price - this.mid) * dir * qty;
        w.edge += won;
        const usd = Math.round((Math.abs(won) * 10) / 1000);
        this.post(w.spec.id, 'system', `Минута после блока: он ${won >= 0 ? 'принёс' : 'стоил'} тебе ${usd.toLocaleString('ru-RU')} тыс. $.`, won >= 0 ? 'good' : 'bad');
        // Кит тоже считает: крупно проигранная сделка портит отношения.
        if (won > price * qty * 0.004) {
          w.trust = Math.max(0, w.trust - 9);
          this.say(w, 'burned');
        }
      },
    });
    return true;
  }

  /** Конец дня: проверки, до которых не дошло время, проводятся по последней цене. */
  close(): void {
    for (const r of this.reviews.splice(0)) r.run();
  }

  // Разговор

  /** Сообщение игрока. */
  chat(to: ChatId, raw: string): void {
    const text = raw.trim().slice(0, 240);
    if (!text) return;
    if (to === 'floor' || to === 'risk') {
      this.post(to, 'me', text);
      if (to === 'risk') this.post('risk', 'risk', 'Я слежу за лимитами. Торговые вопросы решай с китами.');
      else if (this.rng.chance(0.5)) {
        const w = this.rng.pick(this.whales);
        this.say(w, 'idle', {}, undefined, 'floor');
      }
      return;
    }
    const w = this.of(to);
    const intent = parse(text, this.rfq?.whale === to);
    if (intent.kind === 'quote') {
      this.quote(to, intent.bid, intent.ask);
      return;
    }
    this.post(to, 'me', text);
    this.answer(w, intent);
  }

  private answer(w: Whale, i: Exclude<Intent, { kind: 'quote' }>): void {
    const mine = this.pending?.whale === w.spec.id ? this.pending : null;
    switch (i.kind) {
      case 'yes':
        if (mine) this.accept(w, mine);
        else this.say(w, 'thanks');
        return;
      case 'no':
        if (this.rfq?.whale === w.spec.id) this.dropRfq('pass', -1, 1);
        else if (mine) {
          this.pending = null;
          if (mine.kind === 'hold') this.say(w, 'holdNo');
        } else this.say(w, 'thanks');
        return;
      case 'offer':
        this.offer(w, i.side, i.qty, i.price);
        return;
      case 'plans':
        this.plans(w);
        return;
      case 'whole':
        if (this.rfq?.whale === w.spec.id && w.hidden) {
          const truth = this.rng.chance(w.spec.honesty);
          this.say(w, w.hidden.more && truth ? 'more' : 'whole');
        } else this.say(w, 'huh');
        return;
      case 'wait':
        this.wait(w);
        return;
      case 'pitch':
        this.pitch(w, i.side);
        return;
      case 'hello':
        this.say(w, 'hello');
        return;
      case 'thanks':
        this.say(w, 'thanks');
        return;
      default:
        this.say(w, 'huh');
    }
  }

  private accept(w: Whale, p: Pending): void {
    this.pending = null;
    if (p.kind === 'counter') {
      const dir = p.side === 'buy' ? -1 : 1;
      // Встречная цена держится, пока рынок на месте: бесплатно ждать удобного момента кит не даст.
      if ((this.mid - p.price) * dir < p.edge * 0.5) {
        this.post(w.spec.id, 'system', 'Рынок ушёл, и кит снял свою цену. Предложи ещё раз.');
        return;
      }
      this.deal(w, dir, p.price, p.qty, 1);
      return;
    }
    this.hold = { whale: w, dir: 1, until: this.sim.now + HOLD_MS, from: this.link.pressure() };
    this.say(w, 'holdYes');
  }

  /** Деск сам предлагает блок. side — сторона деска. */
  private offer(w: Whale, side: Side, rawQty: number, price: number | null): void {
    const room = side === 'buy' ? this.link.hard() - this.link.position() : this.link.hard() + this.link.position();
    const qty = Math.min(rawQty, w.spec.size[1], room);
    if (qty < 50) {
      this.post(w.spec.id, 'system', room < 50 ? 'Лимит позиции не пускает дальше в эту сторону.' : 'Киты не торгуют меньше 50 тыс. акций.');
      return;
    }
    if (w.plan?.live || this.rfq?.whale === w.spec.id) {
      this.say(w, 'refuse');
      return;
    }
    const dir: 1 | -1 = side === 'sell' ? 1 : -1;
    // Кит хочет цену лучше середины: половина того, что стоил бы проход по стакану, и надбавка за недоверие.
    const cut = Math.abs(this.sweep(dir, qty) - this.mid) * 0.6 + (100 - w.trust) * 0.12 + this.rng.range(0, 4);
    const fair = Math.round(this.mid - dir * cut);
    if (price !== null && (dir > 0 ? price <= fair : price >= fair)) {
      this.deal(w, dir, price, qty, 1);
      return;
    }
    if (price !== null && Math.abs(price / this.mid - 1) > 0.02) {
      this.say(w, 'wide');
      return;
    }
    this.pending = { whale: w.spec.id, kind: 'counter', until: this.sim.now + ASK_MS, side, qty, price: fair, edge: cut };
    this.say(w, dir > 0 ? 'counterBuy' : 'counterSell', { q: qty, p: fair });
  }

  private plans(w: Whale): void {
    const { now } = this.sim;
    if (now - w.lastAnswer < 15_000) {
      this.say(w, 'again');
      return;
    }
    w.lastAnswer = now;
    const p = w.plan;
    if (!p) {
      this.say(w, 'idle');
      return;
    }
    if (p.said === null && this.rng.chance(w.trust / 100)) {
      const honest = this.rng.chance(w.spec.honesty);
      p.said = honest ? p.dir : ((-p.dir) as 1 | -1);
    }
    if (p.said === null) this.say(w, 'evade');
    else this.say(w, p.said > 0 ? 'tipBuy' : 'tipSell', { q: p.qty });
  }

  private wait(w: Whale): void {
    const p = w.plan;
    if (!p) {
      this.say(w, 'idle');
      return;
    }
    if (this.sim.now - w.lastWait < 60_000 || !this.rng.chance(w.trust / 130)) {
      this.say(w, 'waitNo');
      return;
    }
    const left = p.live ? (this.sim.desk.slot(w.bot)?.directive?.left ?? 0) : p.qty;
    const { said } = p;
    w.lastWait = this.sim.now;
    this.rest(w);
    if (left > 0) this.launch(w, p.dir, left, 20, said, p.secs);
    this.say(w, 'waitYes');
  }

  /** Идея от деска: кит может вложиться своими деньгами, и тогда рынок пойдёт. */
  private pitch(w: Whale, side: Side): void {
    const { now } = this.sim;
    if (now < this.muted) {
      this.post('risk', 'risk', 'Комплаенс: советы китам для тебя пока закрыты.', 'bad');
      return;
    }
    const dir: 1 | -1 = side === 'buy' ? 1 : -1;
    if (this.link.position() * dir > this.link.hard() * 0.25) {
      this.strikes++;
      if (this.strikes >= 2) {
        this.muted = now + 120_000;
        this.post('risk', 'risk', 'Комплаенс: ты снова толкаешь клиента в сторону своей позиции. Советы закрыты на две минуты.', 'bad');
        return;
      }
      this.post('risk', 'risk', 'Комплаенс: ты советуешь киту то, на чём сам сидишь крупной позицией. Ещё раз, и советы закрою.', 'bad');
    }
    if (w.plan || now - w.lastPitch < 90_000 || !this.rng.chance(0.15 + (w.trust / 100) * 0.7)) {
      this.say(w, 'pitchNo');
      return;
    }
    w.lastPitch = now;
    const qty = round50(this.rng.range(...w.spec.size) * 0.7);
    const from = this.mid;
    this.launch(w, dir, qty, 3, dir);
    this.say(w, 'pitchYes', { q: qty });
    this.reviews.push({
      at: now + 90_000,
      run: () => {
        const win = (this.mid - from) * dir > 0;
        w.trust = Math.max(0, Math.min(100, w.trust + (win ? 9 : -9)));
        this.say(w, win ? 'pitchWin' : 'pitchLose', {}, win ? 'good' : 'bad');
      },
    });
  }

  /** Общий канал: киты обсуждают то, что правда случилось с ценой. */
  private gossip(): void {
    const { now, data } = this.sim;
    if (now < this.nextGossip) return;
    const past = data.bars.at(-30)?.close;
    if (!past) return;
    const move = this.mid / past - 1;
    if (Math.abs(move) < 0.004) return;
    this.nextGossip = now + 35_000;
    const m = `${move > 0 ? '+' : '−'}${(Math.abs(move) * 100).toFixed(2).replace('.', ',')}\u00a0%`;
    const [a, b] = this.rng.shuffle([...this.whales]) as [Whale, Whale];
    for (const w of this.rng.chance(0.5) ? [a, b] : [a]) this.say(w, move > 0 ? 'up' : 'down', { m }, undefined, 'floor');
  }

  private say(w: Whale, line: Line, v: { q?: number; p?: number; m?: string } = {}, tone?: 'good' | 'bad', chat: ChatId = w.spec.id): void {
    const text = this.rng
      .pick(LINES[w.spec.id][line])
      .replace('{q}', v.q === undefined ? '' : `${lots(v.q)} акций`)
      .replace('{p}', v.p === undefined ? '' : px(v.p))
      .replace('{m}', v.m ?? '');
    this.post(chat, w.spec.id, text, tone);
  }

  post(chat: ChatId, from: ChatMsg['from'], text: string, tone?: 'good' | 'bad'): void {
    this.log.push({ id: this.nextId++, t: this.sim.now, chat, from, text, ...(tone ? { tone } : {}) });
    if (this.log.length > 400) this.log.splice(0, 100);
  }

  bonds(): Bonds {
    return Object.fromEntries(this.whales.map((w) => [w.spec.id, { trust: Math.round(w.trust), kept: w.kept, broken: w.broken }]));
  }

  nameOf(id: WhaleId): string {
    return whaleSpec(id).name;
  }
}
