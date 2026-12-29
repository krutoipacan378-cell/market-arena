import { stock, usd } from '../../core/money';
import { type FundId, isFund } from '../../bots/quant-watch';
import type { Params } from '../../bots/types';
import { freeCash } from '../../core/account';
import type { Side } from '../../core/exchange';
import { Rng } from '../../core/rng';
import type { BotSlot } from '../bot-desk';
import { type EventId, EVENTS, eventSpec } from '../events/catalog';
import type { Simulation } from '../simulation';
import { CONTACTS, contact, type ContactId, CORP_NAME, isContact, isStaff, type MakerContact, type Role, type WhaleContact } from './cast';
import { appraise, Contract, type ContractState, draw, KINDS, type Offer, OFFER_LIMITS, OFFER_SECONDS } from './contracts';
import { Broker } from './broker';
import { type DealState, Trader } from './trader';
import { type Deal, wish } from './wish';
import type { League, LeagueNews, LeagueState } from './league';
import { isTopic, type Topic, TOPICS } from './words';
import { BLACKMAIL_MS, clean, DARK_FEE, DARK_OPS, type DarkOp, HOLD_MS, type Legend, type Legends, SMEAR_MS, type Target } from './dark';

export type CorpCommand =
  /** Наводка. bluff: событие не будет запущено, собеседник об этом не знает. */
  | { readonly type: 'tip'; readonly to: FundId | WhaleContact; readonly topic: Topic; readonly bluff: boolean }
  /** Нанять кита: он двигает рынок своими деньгами за гонорар. */
  | { readonly type: 'order'; readonly to: WhaleContact; readonly side: Side }
  /** Маркет-мейкер уходит из стакана или, наоборот, держит цену плотно. */
  | { readonly type: 'pull' | 'tight'; readonly to: MakerContact }
  /** Показать фирме настоящую позицию конкурента. */
  | { readonly type: 'leak'; readonly to: FundId; readonly about: FundId }
  /** Дело для Исполнителя против on. ally: кого подкупить. */
  | { readonly type: 'dark'; readonly op: DarkOp; readonly on: ContactId; readonly ally?: ContactId }
  /** Слова босса ложатся в переписку. Отвечает на них ИИ. */
  | { readonly type: 'say'; readonly to: ContactId; readonly text: string; /** ИИ не подключён, ответить словами некому. */ readonly alone?: boolean }
  /** Приказ личному кванту. */
  | ({ readonly type: 'deal' } & Deal)
  /** Закрыть его сделку по рынку; null: все сразу. */
  | { readonly type: 'quit'; readonly id: number | null }
  /** Исполнить угрозу. */
  | { readonly type: 'hit'; readonly to: ContactId }
  /** Истории людей, которые ИИ придумал для этого рынка. */
  | { readonly type: 'legends'; readonly people: Legends }
  /** Ответ, который за собеседника придумал ИИ. */
  | ReplyCommand
  | { readonly type: 'accept' | 'decline'; readonly id: number }
  /** Предложить свою услугу за свою цену. Заказчик согласится, поторгуется или откажет. */
  | ({ readonly type: 'offer' } & Offer)
  /** Своя сделка корпорации на бирже, центы. Продажа сверх своих акций открывает шорт. */
  | { readonly type: 'trade'; readonly side: Side; readonly money: number }
  | { readonly type: 'flat' }
  | { readonly type: 'lobby' };

/** Что собеседник решил сделать. up и down: поверить и поставить свои деньги на рост или падение. */
export const ACTS = ['none', 'buy', 'sell', 'up', 'down', 'pull', 'tight', 'pay', 'raise', 'snitch', 'strike'] as const;
export type Act = (typeof ACTS)[number];
export const ACTS_OF: Readonly<Record<Role, readonly Act[]>> = {
  whale: ['none', 'buy', 'sell', 'up', 'down', 'pay', 'snitch', 'strike'],
  maker: ['none', 'pull', 'tight', 'pay', 'snitch'],
  fund: ['none', 'up', 'down', 'pay', 'snitch'],
  client: ['none', 'raise', 'pay', 'snitch'],
  fixer: ['none'],
  trader: ['none'],
};

/** Что Исполнитель делает по слову босса: всё, что босс может сам, и свои тёмные дела. */
export const DEEDS = [...DARK_OPS, 'hit', 'hire-buy', 'hire-sell', 'pull', 'tight', 'tip', 'bluff', 'leak', 'accept', 'decline', 'buy', 'sell', 'flat', 'lobby', 'event'] as const;
export type Deed = (typeof DEEDS)[number];
export interface Errand {
  readonly do: Deed;
  /** С кем или против кого. Для accept и decline: чей заказ. */
  readonly on?: ContactId;
  /** Кого подкупить или чью позицию слить. */
  readonly ally?: ContactId;
  readonly event?: EventId;
  /** Сумма своей сделки, центы движка. */
  readonly money?: number;
}
const MAX_ERRANDS = 5;
export interface ReplyCommand {
  readonly type: 'reply';
  readonly to: ContactId;
  readonly text: string;
  readonly act: Act;
  /** Только у Исполнителя: что он делает по этому приказу. */
  readonly errands?: readonly Errand[];
  /** Только у личного кванта: какую сделку он открывает или что закрывает все. */
  readonly deal?: Deal | 'close';
  /** Сколько процентов обычной цены он берёт за работу. */
  readonly price: number;
  /** Сколько отдаёт тебе или насколько поднимает гонорар, центы. */
  readonly amount: number;
  /** Как разговор изменил доверие и страх, пункты из ста. */
  readonly trust: number;
  readonly fear: number;
}

/** Строка переписки. wire — это знают все, desk — только ты. */
export interface MailLine {
  readonly id: number;
  readonly time: number;
  readonly with: ContactId | 'wire' | 'desk';
  readonly mine: boolean;
  readonly text: string;
  readonly tone: 'info' | 'good' | 'bad';
  /** Не слова, а то, что произошло. */
  readonly fact?: boolean;
  /** Собеседнику есть что на это сказать. now: дело рук босса, later: случилось само. */
  readonly cue?: 'now' | 'later';
}

export interface ContactState {
  readonly id: ContactId;
  /** Доверие к тебе, 0…1. У заказчиков его нет. */
  readonly trust: number | null;
  /** Занят твоим поручением или наводкой. */
  readonly busy: boolean;
  /** Страх перед тобой, 0…1. */
  readonly fear: number;
  /** Сколько он отдаст прямо сейчас, если надавить, центы. */
  readonly yields: number;
  /** Ниже какого процента обычной цены работать не станет. */
  readonly floor: number;
  /** Сколько мс нельзя наказать его снова. */
  readonly bruised: number;
  /** Рычаги: есть ли досье, слита ли тайна в СМИ, сколько мс ещё держат близкого человека. */
  readonly known: boolean;
  readonly exposed: boolean;
  readonly held: number;
  /** Своя позиция собеседника; цель есть только у квант-фирм, доля капитала. */
  readonly own: { readonly cash: number; readonly shares: number; readonly goal: number | null };
  /** Во что обойдётся работа, центы: покупка, продажа, уйти, держать. */
  readonly price: Readonly<Record<string, number>>;
}

export interface CorpState {
  /** Свободные деньги: залог под шорт сюда не входит. */
  readonly cash: number;
  /** Своя позиция; меньше нуля, если корпорация в шорте. */
  readonly shares: number;
  /** Сделки личного кванта. */
  readonly deals: readonly DealState[];
  readonly equity: number;
  /** Капитал на старте, центы. */
  readonly start: number;
  /** Гонорары и откаты за всё время. */
  readonly earned: number;
  /** Своя позиция: средняя цена и прибыль по ней. */
  readonly avg: number;
  readonly open: number;
  /** Идёт ли своя заявка. */
  readonly working: { readonly side: Side; readonly left: number } | null;
  /** Подозрения надзора и репутация у заказчиков, 0…100. */
  readonly heat: number;
  readonly rep: number;
  readonly lobby: number;
  /** Сколько стоит исполнить угрозу, центы. */
  readonly hit: number;
  readonly contracts: readonly ContractState[];
  /** Своё предложение, над которым думает заказчик. */
  readonly pitch: { readonly client: ContactId; readonly title: string } | null;
  /** На сколько цена обычно ходит за секунду, доля: от этого зависит, сколько стоит услуга. */
  readonly swing: number;
  readonly done: number;
  readonly failed: number;
  readonly contacts: readonly ContactState[];
  /** Обещанные события, которые корпорация запустит сама. */
  readonly planned: readonly { readonly event: EventId; readonly left: number }[];
  readonly league: LeagueState;
}

const START_CASH = 25_000_000;
const CLIENT_CASH = 400_000_000;
const FIRST_CLIENT = 1100;
const REGULATOR = 1200;
const FIXERS = 1201;
const LENDER = 1202;
const WAGES = 1203;
const DEALS = 1210;
/** Акции брокера: на рынок они выходят, только когда кто-то открывает шорт. */
const LENDER_SHARES = 10_000_000;
/** Столько от цены занятых акций заперто в залоге. */
const COLLATERAL = 1.3;
/** Меньше этого своих денег на доллар шорта, и брокер закрывает его сам. */
const CALL = 0.15;
const LEAD_MS = 20_000;
/** Через сколько после наводки собеседник сверяет её с ценой. */
const CHECK_MS = 55_000;
const TIP_MS = 45_000;
const LEAK_MS = 35_000;
const PULL_MS = 40_000;
const TIGHT_MS = 60_000;
const MAX_ACTIVE = 3;
/** Столько заказчик думает над предложением босса. */
const PITCH_MS = 3000;
/** Доля прибыли по наводке, которую приносит благодарный собеседник. */
const KICKBACK = 0.2;
const PULL_FEE = 1_500_000;
const TIGHT_FEE = 1_000_000;
const HIT_FEE = 1_000_000;
const HIT_MS = 60_000;
const FREEZE_MS = 40_000;
/** Больше этого за раз не вытрясти, центы. */
const YIELD_MAX = 5_000_000;
const PAY_MS = 60_000;
const SNITCH_MS = 60_000;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const share = (v: number, d = 1): string => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(d).replace('.', ',')} %`;

interface Bet {
  readonly to: FundId | WhaleContact;
  readonly dir: 1 | -1;
  readonly price: number;
  readonly until: number;
  readonly checkAt: number;
  readonly weight: number;
  /** Сколько акций собеседник поставил на эту наводку. */
  readonly stake: () => number;
  readonly kind: 'tip' | 'leak';
}

/** Корпорация за кулисами рынка: заказы, связи, своя позиция и надзор. Рынок двигают только заявки. */
export class Corp {
  private readonly rng: Rng;
  private readonly seats = new Map<ContactId, BotSlot>();
  private readonly trust = new Map<ContactId, number>();
  private readonly fear = new Map<ContactId, number>();
  private readonly bruised = new Map<ContactId, number>();
  private readonly legends = new Map<ContactId, Legend>();
  /** Идёт ли сейчас приказ босса: на него отзываются сразу. */
  private bossActs = false;
  private readonly known = new Set<Target>();
  private readonly exposed = new Set<Target>();
  /** Чьи близкие у нас и до какого времени. */
  private readonly held = new Map<Target, number>();
  private readonly pressedAt = new Map<Target, number>();
  private readonly smearedAt = new Map<Target, number>();
  private readonly paidAt = new Map<ContactId, number>();
  private readonly toldAt = new Map<ContactId, number>();
  private readonly wallets = new Map<ContactId, number>();
  private contracts: Contract[] = [];
  private pitch: { readonly at: number; readonly deal: Contract; readonly budget: number } | null = null;
  private nextContract = 1;
  private nextOffer: number;
  private heat = 0;
  private rep = 40;
  private earned = 0;
  private done = 0;
  private failed = 0;
  private warned = false;
  private avg = 0;
  private pos = 0;
  private calledAt = -Infinity;
  private readonly broker: Broker;
  private readonly trader: Trader;
  private work: { forced?: boolean; side: Side; left: number; slice: number; until: number } | null = null;
  private bets: Bet[] = [];
  private planned: { at: number; event: EventId }[] = [];
  private leases: { until: number; slots: { slot: BotSlot; old: Params; now: Params }[]; to: MakerContact }[] = [];
  private readonly away = new Map<MakerContact, number>();
  private mail: MailLine[] = [];
  private nextMail = 1;

  constructor(
    private readonly sim: Simulation,
    private readonly league: League,
    private readonly me: number,
    seed: string,
    private readonly fire: (id: EventId, power?: number) => void,
  ) {
    this.rng = new Rng(`${seed}:corp`);
    sim.join(me, START_CASH, 0);
    sim.join(REGULATOR, 0, 0);
    sim.join(FIXERS, 0, 0);
    sim.join(LENDER, 0, LENDER_SHARES);
    sim.join(WAGES, 0, 0);
    this.broker = new Broker(sim.exchange, LENDER);
    this.trader = new Trader(
      sim,
      this.broker,
      {
        purse: () => this.purse,
        take: (account, money) => this.pay(me, account, money),
        give: (account, money, wage) => {
          this.pay(account, me, money);
          this.pay(account, WAGES, wage);
        },
        say: (text, tone) => this.stir('ace', text, tone),
      },
      DEALS,
    );
    CONTACTS.filter((c) => c.role === 'client').forEach((c, i) => {
      sim.join(FIRST_CLIENT + i, CLIENT_CASH, 0);
      this.wallets.set(c.id, FIRST_CLIENT + i);
    });
    for (const c of CONTACTS) if (isFund(c.id)) this.sit(c.id, sim.desk.slots.find((s) => s.def.id === c.id));
    const rich = (id: string): BotSlot[] => sim.desk.slots.filter((s) => s.def.id === id && !s.out).sort((a, b) => b.startEquity - a.startEquity || a.id - b.id);
    const whales = rich('whale');
    (['lange', 'sun', 'ross'] as const).forEach((id, i) => this.sit(id, whales[i], true));
    const makers = rich('maker');
    (['toros', 'lattice'] as const).forEach((id, i) => this.sit(id, makers[i], true));
    sim.exchange.onTrade((t) => {
      if (t.buyer === t.seller || (t.buyer !== me && t.seller !== me)) return;
      const d = t.buyer === me ? t.qty : -t.qty;
      const was = this.pos;
      this.pos += d;
      // Средняя цена меняется, когда позиция растёт; перевернулась, значит началась заново.
      if (this.pos === 0) this.avg = 0;
      else if (was * d >= 0) this.avg = (this.avg * Math.abs(was) + t.price * t.qty) / Math.abs(this.pos);
      else if (was * this.pos < 0) this.avg = t.price;
    });
    this.nextOffer = sim.now + 4000;
    this.post('desk', `Ты во главе корпорации «${CORP_NAME}». На счету ${usd(START_CASH)}. Заказчики уже звонят.`);
  }

  /** Боты, за которыми стоят люди: их стратегию нельзя менять. */
  get named(): ReadonlySet<number> {
    return new Set([...this.seats.values()].map((s) => s.id));
  }

  private sit(id: ContactId, slot: BotSlot | undefined, rename = false): void {
    if (!slot) return;
    if (rename) slot.name = contact(id).role === 'whale' ? contact(id).name : contact(id).firm;
    this.seats.set(id, slot);
    this.wallets.set(id, slot.id);
    this.trust.set(id, 0.5);
  }

  private get account() {
    return this.sim.exchange.account(this.me);
  }

  /** Что можно тратить. Выручка от шорта и залог под него заперты, пока акции не вернулись брокеру. */
  private get purse(): number {
    return Math.max(0, freeCash(this.account) - Math.ceil(this.broker.owed(this.me) * this.sim.exchange.lastPrice * COLLATERAL));
  }

  private post(who: MailLine['with'], text: string, tone: MailLine['tone'] = 'info', mine = false): void {
    this.mail.push({ id: this.nextMail++, time: this.sim.now, with: who, mine, text, tone });
  }

  /** Что вышло на деле: игрок и ИИ видят это в той же переписке. */
  private fact(who: ContactId, text: string, tone: MailLine['tone'] = 'info', cue = false): void {
    this.mail.push({ id: this.nextMail++, time: this.sim.now, with: who, mine: false, text, tone, fact: true, ...(cue ? { cue: this.bossActs ? 'now' as const : 'later' as const } : {}) });
  }

  /** То же, но собеседник на это отзовётся. */
  private stir(who: ContactId, text: string, tone: MailLine['tone'] = 'info'): void {
    this.fact(who, text, tone, true);
  }

  drain(): MailLine[] {
    const { mail } = this;
    this.mail = [];
    return mail;
  }

  // Деньги и последствия

  /** Перевод между участниками. Гонка квант-фирм не считает его прибылью. */
  private pay(from: number, to: number, money: number): boolean {
    const sum = Math.floor(money);
    if (from === this.me && sum > this.purse) return false;
    if (!this.sim.exchange.transfer(from, to, sum)) return false;
    this.league.moved(from, -sum);
    this.league.moved(to, sum);
    return true;
  }

  private wallet(id: ContactId): number {
    return this.wallets.get(id) as number;
  }

  private believe(id: ContactId, d: number): void {
    this.trust.set(id, clamp((this.trust.get(id) ?? 0.5) + d, 0, 1));
  }

  private scare(id: ContactId, d: number): void {
    this.fear.set(id, clamp((this.fear.get(id) ?? 0) + d, 0, 1));
  }

  /** Дань: чем страшнее, тем больше. Раз в минуту. */
  private yields(id: ContactId): number {
    if ((this.paidAt.get(id) ?? -Infinity) + PAY_MS > this.sim.now || !this.wallets.has(id)) return 0;
    const free = freeCash(this.sim.exchange.account(this.wallet(id)));
    return Math.floor(Math.min(YIELD_MAX, free * 0.1) * (this.fear.get(id) ?? 0));
  }

  private captive(id: ContactId): boolean {
    return !isStaff(id) && this.held.has(id);
  }

  private floor(id: ContactId): number {
    const f = this.fear.get(id) ?? 0;
    return f >= 0.6 ? 0 : Math.round(100 - 100 * f);
  }

  private suspect(v: number): void {
    this.heat = clamp(this.heat + v, 0, 100);
  }

  /** Событие запущено руками. Чем оно громче, тем внимательнее надзор. */
  noticed(id: EventId, power: number): void {
    const spec = eventSpec(id);
    this.suspect((spec.major ? 13 : 6) * power);
    const stake = this.pos * this.sim.exchange.lastPrice;
    if ((stake > 5_000_000 && spec.tone === 'good') || (stake < -5_000_000 && spec.tone === 'bad')) {
      this.suspect(5);
      this.post('desk', stake > 0 ? 'Надзор заметил: корпорация держала акции перед хорошей новостью.' : 'Надзор заметил: корпорация стояла в шорте перед плохой новостью.', 'bad');
    }
  }

  private raid(): void {
    const fine = Math.floor(this.purse * 0.35);
    this.pay(this.me, REGULATOR, fine);
    const broken = this.contracts.filter((c) => c.active);
    for (const c of broken) {
      this.failed++;
      this.stir(c.terms.client, `К тебе пришёл надзор, и ${contact(c.terms.client).firm} разрывает заказ.`, 'bad');
    }
    this.contracts = this.contracts.filter((c) => !c.active);
    this.rep = clamp(this.rep - 12, 0, 100);
    this.heat = 45;
    this.warned = false;
    this.post('desk', `Обыск в «${CORP_NAME}»: штраф ${usd(fine)}${broken.length > 0 ? ', активные заказы сорваны' : ''}.`, 'bad');
    this.stir('shade', `Надзор пришёл с обыском. Штраф ${usd(fine)}.`, 'bad');
    this.sim.publish({ headline: 'Финансовый надзор ищет тех, кто двигал цену Авроры', sentiment: -0.25, category: 'regulator', kind: 'fact', source: 'Финансовый надзор', importance: 2 });
  }

  private get lobbyPrice(): number {
    return Math.max(2_000_000, Math.floor(this.purse * 0.08));
  }

  // Каждую секунду

  second(): void {
    const { now } = this.sim;
    if (this.heat < 60) this.warned = false;
    if (this.heat >= 75 && !this.warned) {
      this.warned = true;
      this.post('desk', 'Надзор близко. Затаись или заплати лоббистам.', 'bad');
      this.stir('shade', `Надзор близко: подозрений ${Math.round(this.heat)} из 100.`, 'bad');
    }
    if (this.heat >= 100) this.raid();
    this.heat = Math.max(0, this.heat - 0.12);
    for (const [id, f] of this.fear) this.fear.set(id, Math.max(this.captive(id) ? 0.8 : 0, f - 0.001));
    this.guard();
    this.margin();
    this.trade();
    this.trader.second();
    for (const p of this.planned.filter((x) => x.at <= now)) this.fire(p.event);
    this.planned = this.planned.filter((x) => x.at > now);
    this.settle();
    this.relax();
    this.answer();
    this.orders();
    for (const n of this.league.drain()) this.gossip(n);
  }

  private offer(o: Offer): string | null {
    const fits = (v: unknown, [lo, hi]: readonly [number, number]): boolean => typeof v === 'number' && v >= lo * 0.999 && v <= hi * 1.001;
    if (!Object.hasOwn(OFFER_LIMITS, o.kind) || !fits(o.size, OFFER_LIMITS[o.kind]) || !fits(o.seconds, OFFER_SECONDS)) return 'Таких условий никто не примет: проверь размер и срок.';
    if (!Number.isFinite(o.reward) || o.reward < 1) return 'Назови свою цену.';
    if (this.pitch) return 'Заказчик ещё думает над прошлым предложением.';
    if (this.contracts.some((c) => c.terms.kind === o.kind)) return 'Такой заказ уже есть в списке. Сначала разберись с ним.';
    if (this.contracts.filter((c) => c.active).length >= MAX_ACTIVE) return `Больше ${MAX_ACTIVE} заказов сразу не вытянуть.`;
    const { market, now } = this.sim;
    const client = o.kind === 'sink' && this.rng.chance(0.5) ? 'orion' : KINDS[o.kind];
    const { hard, pay } = appraise(o, market.vol(300), this.rep);
    // За то, что случится и само, никто не платит.
    const budget = hard < 0.8 ? 0 : Math.min(pay * this.rng.range(0.9, 1.35), freeCash(this.sim.exchange.account(this.wallet(client))));
    const seconds = Math.round(o.seconds);
    const deal = new Contract(this.nextContract++, { kind: o.kind, client, size: Math.round(o.size * 1e4) / 1e4, seconds, reward: Math.floor(o.reward), own: true }, now);
    this.pitch = { at: now + PITCH_MS, deal, budget };
    this.suspect(2);
    this.fact(client, `Ты предложил: ${deal.title.replace(/^./, (x) => x.toLowerCase())}. Твоя цена ${usd(deal.reward)}.`);
    return null;
  }

  /** Заказчик решил, что делать с предложением босса. */
  private answer(): void {
    const p = this.pitch;
    const { now, market } = this.sim;
    if (!p || now < p.at) return;
    this.pitch = null;
    const { terms, title } = p.deal;
    const { firm } = contact(terms.client);
    const no = (text: string): void => {
      this.stir(terms.client, text, 'bad');
      this.post('desk', `${firm}: ${text.replace(/^./, (x) => x.toLowerCase())}`, 'bad');
    };
    // Больше этого не дадут; ровные суммы проще обсуждать.
    const most = Math.floor(p.budget / 100_000) * 100_000;
    if (most < 1) return no('Отказ: цена и сама столько ходит, платить не за что.');
    if (terms.reward <= p.budget) {
      this.contracts.push(p.deal);
      p.deal.accept(market, this.league);
      this.stir(terms.client, `Сделка: ${title}. Гонорар ${usd(terms.reward)}, время пошло.`, 'good');
      this.post('desk', `${firm} берёт твою услугу за ${usd(terms.reward)}. Время пошло.`, 'good');
      return;
    }
    if (terms.reward > p.budget * 2.5) return no(`Отказ: ${usd(terms.reward)} за такую работу слишком дорого.`);
    this.contracts.push(new Contract(p.deal.id, { ...terms, reward: most }, now));
    this.stir(terms.client, `Встречная цена: ${usd(most)} вместо ${usd(terms.reward)}. ${title}.`);
    this.post('desk', `${firm} торгуется и даёт ${usd(most)}. Ответ ждут в заказах.`);
  }

  private orders(): void {
    const { market, now } = this.sim;
    const keep: Contract[] = [];
    for (const c of this.contracts) {
      if (c.stale(now)) continue;
      const end = c.active ? c.second(market, this.league) : null;
      if (end === null) {
        keep.push(c);
        continue;
      }
      const who = c.terms.client;
      if (end === 'done') {
        // Щедрый заказчик за долгую игру может и обеднеть: платит, сколько есть.
        const fee = Math.min(c.reward, freeCash(this.sim.exchange.account(this.wallet(who))));
        this.pay(this.wallet(who), this.me, fee);
        this.earned += fee;
        this.done++;
        this.rep = clamp(this.rep + 7, 0, 100);
        this.stir(who, `Заказ выполнен. Гонорар ${usd(fee)} пришёл на счёт корпорации.`, 'good');
        this.post('desk', `${contact(who).firm}: заказ выполнен, ${usd(fee)} на счету.`, 'good');
      } else {
        const fine = Math.min(c.forfeit, this.purse);
        if (fine > 0) this.pay(this.me, this.wallet(who), fine);
        this.failed++;
        this.rep = clamp(this.rep - 9, 0, 100);
        this.stir(who, `Заказ сорван. Неустойка ${usd(fine)} списана со счёта корпорации.`, 'bad');
        this.post('desk', `${contact(who).firm}: заказ сорван, неустойка ${usd(fine)}.`, 'bad');
        this.stir('shade', `${contact(who).firm}: заказ сорван, неустойка ${usd(fine)}.`, 'bad');
      }
    }
    this.contracts = keep;
    if (now < this.nextOffer) return;
    this.nextOffer = now + this.rng.range(25_000, 50_000);
    if (keep.filter((c) => !c.active).length >= 2) return;
    const c = draw(this.nextContract++, market, this.rng, this.rep, new Set([...keep, ...(this.pitch ? [this.pitch.deal] : [])].map((x) => x.terms.kind)));
    if (freeCash(this.sim.exchange.account(this.wallet(c.terms.client))) < c.reward) return;
    this.contracts.push(c);
    const s = c.state(market, this.league);
    this.stir(s.client, `Новый заказ: ${s.title}. Гонорар ${usd(s.reward)}.`);
  }

  /** Собеседники сверяют наводки с ценой. */
  private settle(): void {
    const { now, exchange, quant } = this.sim;
    const price = exchange.lastPrice;
    if (quant) {
      for (const c of CONTACTS) {
        if (!isFund(c.id)) continue;
        quant.tilts[c.id] = clamp(this.bets.filter((b) => b.to === c.id && b.until > now).reduce((s, b) => s + b.dir * b.weight, 0), -1, 1);
      }
    }
    for (const b of this.bets) {
      if (b.checkAt > now) continue;
      const move = (price / b.price - 1) * b.dir;
      const made = Math.floor(b.stake() * Math.abs(price - b.price) * Math.sign(move));
      if (b.kind === 'leak') {
        this.believe(b.to, move > 0 ? 0.05 : -0.03);
        this.stir(b.to, move > 0 ? `Данные о конкуренте помогли: цена ушла на ${share(move)} в нужную сторону.` : 'Данные о конкуренте были настоящими, но заработать на них не вышло.');
      } else if (move > 0.002) {
        const cut = Math.min(Math.floor(Math.max(0, made) * KICKBACK), freeCash(exchange.account(this.wallet(b.to))));
        const paid = cut > 0 && b.weight > 0 && this.pay(this.wallet(b.to), this.me, cut);
        if (paid) this.earned += cut;
        this.believe(b.to, 0.12);
        this.stir(b.to, `Наводка сработала: ${share(move)} в обещанную сторону.${paid ? ` Твоя доля ${usd(cut)} пришла на счёт.` : ''}`, 'good');
      } else if (move < -0.001) {
        this.believe(b.to, -0.2);
        this.stir(b.to, `Наводка обманула: цена ушла на ${share(-move).replace('+', '')} в другую сторону.`, 'bad');
      } else {
        this.believe(b.to, -0.07);
        this.stir(b.to, 'По наводке ничего не случилось, цена стоит на месте.', 'bad');
      }
    }
    this.bets = this.bets.filter((b) => b.checkAt > now);
  }

  /** Плотный стакан кончился: маркет-мейкеры возвращаются к своим обычным настройкам. */
  private relax(): void {
    const { now } = this.sim;
    for (const l of this.leases) {
      if (l.until > now) continue;
      for (const { slot, old, now: set } of l.slots) {
        if (slot.params === set) this.sim.desk.convert(slot.id, { strategyId: 'maker', params: old }, slot.name);
      }
      this.fact(l.to, 'Минута вышла, заявки снова обычные.');
    }
    this.leases = this.leases.filter((l) => l.until > now);
  }

  private gossip(n: LeagueNews): void {
    if (n.kind === 'flow') this.post('wire', `Вкладчики забрали ${usd(n.money)} у ${contact(n.from).firm} и отнесли в ${contact(n.to).firm}`);
    if (n.kind === 'lead') {
      this.post('wire', `${contact(n.who).firm} обошла ${contact(n.past).firm} и выиграла минуту`);
      this.stir(n.who, `${contact(n.who).firm} обошла ${contact(n.past).firm} и выиграла минуту.`, 'good');
    }
    if (n.kind === 'poach') {
      this.post('wire', `${contact(n.who).firm} за ${usd(n.money)} перекупила модель ${contact(n.from).firm}`);
      this.stir(n.from, `${contact(n.who).firm} перекупила модель ${contact(n.from).firm} и теперь торгует так же.`, 'bad');
    }
    if (n.kind === 'back') this.post('wire', `${contact(n.who).firm} вернулась к собственной модели`);
  }

  /** Шорт ушёл так далеко против босса, что своих денег почти не осталось: брокер выкупает акции сам. */
  private margin(): void {
    const debt = this.broker.owed(this.me) * this.sim.exchange.lastPrice;
    if (debt === 0 || this.work?.forced || this.account.cash - debt > debt * CALL) return;
    const qty = this.broker.owed(this.me);
    this.work = { side: 'buy', left: qty, slice: Math.max(1, Math.ceil(qty / 5)), until: this.sim.now + 25_000, forced: true };
    if (this.sim.now - this.calledAt < 60_000) return;
    this.calledAt = this.sim.now;
    this.post('desk', 'Шорт ушёл в большой минус. Брокер закрывает его и выкупает акции.', 'bad');
    this.stir('shade', 'Брокер принудительно закрывает шорт корпорации: цена ушла против нас.', 'bad');
  }

  private trade(): void {
    const w = this.work;
    if (!w) return;
    const { exchange, now } = this.sim;
    const lots = Math.min(w.slice, w.left);
    // Своих акций не хватает: остальное занимаем у брокера, это и есть шорт.
    if (w.side === 'sell') this.broker.borrow(this.me, lots);
    const r = exchange.market(this.me, w.side, lots);
    this.broker.settle(this.me);
    w.left -= r.filled;
    if (w.left > 0 && now < w.until && r.reason !== 'no-cash' && r.reason !== 'no-shares') return;
    this.work = null;
    if (w.left > 0) this.post('desk', `Заявка снята, не исполнено ${stock(w.left)}.`);
  }

  // Приказы босса

  /** Возвращает отказ, если приказ невыполним; ответы собеседников приходят в переписку. */
  command(c: CorpCommand): string | null {
    this.bossActs = true;
    try {
      return this.obey(c);
    } finally {
      this.bossActs = false;
    }
  }

  private obey(c: CorpCommand): string | null {
    switch (c.type) {
      case 'legends':
        for (const { id } of CONTACTS) {
          const x = clean(c.people[id]);
          // Историю нельзя подменить, когда часть её уже всплыла.
          if (x && !this.legends.has(id)) this.legends.set(id, x);
        }
        return null;
      case 'offer':
        return this.offer(c);
      case 'accept':
        return this.accept(c.id);
      case 'decline': {
        const x = this.contracts.find((k) => k.id === c.id && !k.active);
        this.contracts = this.contracts.filter((k) => k !== x);
        if (x) this.stir(x.terms.client, 'Ты отказался от заказа.', 'bad');
        return null;
      }
      case 'trade':
        return this.start(c.side, c.money);
      case 'flat':
        return this.pos === 0 ? 'Закрывать нечего: своей позиции у корпорации нет.' : this.start(this.pos > 0 ? 'sell' : 'buy', Infinity);
      case 'deal':
        return this.trader.start(c);
      case 'quit':
        return this.trader.quit(c.id);
      case 'lobby': {
        const cost = this.lobbyPrice;
        if (this.heat < 5) return 'Надзор и так смотрит в другую сторону.';
        if (!this.pay(this.me, REGULATOR, cost)) return `Лоббистам нужно ${usd(cost)}, столько на счету нет.`;
        this.heat = Math.max(0, this.heat - 35);
        this.post('desk', `Лоббисты получили ${usd(cost)}, подозрений стало меньше.`, 'good');
        return null;
      }
      case 'dark':
        return this.dark(c);
      default:
        return isContact(c.to) ? this.talk(c) : 'Такого собеседника нет.';
    }
  }

  // Тёмные дела

  /** Заложник: пока он у нас, надзор ищет. Время вышло, полиция его находит. */
  private guard(): void {
    for (const [id, until] of this.held) {
      this.suspect(0.3);
      if (this.sim.now < until) continue;
      this.held.delete(id);
      this.suspect(12);
      this.fear.set(id, 0.4);
      this.believe(id, -0.5);
      const { kin } = this.legends.get(id) as Legend;
      this.stir(id, `Полиция нашла ${kin.acc}. Рычага больше нет.`, 'bad');
      this.stir('shade', `Полиция нашла ${kin.acc}. Рычага больше нет.`, 'bad');
    }
  }

  /** quiet: Исполнитель уже ответил словами, второй раз отзываться ему незачем. */
  private dark(c: Extract<CorpCommand, { type: 'dark' }>, quiet = false): string | null {
    const { on, op } = c;
    if (!isContact(on) || isStaff(on)) return 'Скажи, против кого работать.';
    const { now } = this.sim;
    const { name, firm, role } = contact(on);
    const who = role === 'client' ? firm : name;
    const legend = this.legends.get(on);
    if (!legend) return `${who}: истории ещё нет. Её придумывает ИИ, подключи его или подожди.`;
    const { kin, sin, weak, headline } = legend;
    const tell = (text: string, tone: MailLine['tone'] = 'info'): void => this.fact('shade', text, tone, !quiet);
    const hurt = (text: string, tone: MailLine['tone'] = 'bad'): void => this.stir(on, text, tone);
    if (op !== 'dossier' && !this.known.has(on)) return `Сначала досье: про ${who} мы ничего не знаем.`;
    const fee = op === 'dossier' || op === 'hostage' || op === 'smear' || op === 'bribe' ? DARK_FEE[op] : 0;
    if (this.purse < fee) return `Исполнитель берёт ${usd(fee)} вперёд, столько на счету нет.`;
    const charge = (): boolean => this.pay(this.me, FIXERS, fee);

    if (op === 'dossier') {
      if (this.known.has(on)) return 'Это досье уже у тебя.';
      charge();
      this.known.add(on);
      this.suspect(2);
      tell(`${who}. Тайна: ${sin}. Близкий человек: ${kin.nom}. Слабое место: ${weak}.`, 'good');
      return null;
    }
    if (op === 'blackmail') {
      if (this.exposed.has(on)) return 'Тайна уже в газетах, шантажировать нечем.';
      if ((this.pressedAt.get(on) ?? -Infinity) + BLACKMAIL_MS > now) return 'Он ещё не отошёл от прошлого раза. Подожди минуту.';
      this.pressedAt.set(on, now);
      this.suspect(6);
      this.scare(on, 0.35 - 0.12 * legend.nerve);
      this.believe(on, -0.15);
      hurt(`Ты показал, что знаешь тайну: ${sin}.`);
      return null;
    }
    if (op === 'hostage') {
      if (this.held.has(on)) return `${kin.nom.replace(/^./, (x) => x.toUpperCase())} уже у нас.`;
      if (this.held.size >= 2) return 'Больше двоих сразу не удержать. Отпусти кого-нибудь.';
      charge();
      // Чем внимательнее надзор, тем чаще рядом охрана.
      if (this.rng.chance(this.heat / 250)) {
        this.suspect(14);
        this.scare(on, 0.1);
        this.believe(on, -0.3);
        tell(`Похищение сорвалось: охрана отбила ${kin.acc}. Надзор насторожился.`, 'bad');
        hurt(`Охрана отбила ${kin.acc}. Все догадываются, кто за этим стоял.`);
        return null;
      }
      this.held.set(on, now + HOLD_MS);
      this.fear.set(on, Math.max(0.85, this.fear.get(on) ?? 0));
      this.believe(on, -0.4);
      this.suspect(16);
      for (const x of CONTACTS) if (x.id !== on && !isStaff(x.id)) this.scare(x.id, 0.05);
      tell(`${kin.nom} у твоих людей (${who}). Держать можно ${HOLD_MS / 60_000} минуты.`);
      hurt(`Твои люди забрали ${kin.acc}. Держать можно ${HOLD_MS / 60_000} минуты.`);
      return null;
    }
    if (op === 'release' || op === 'ransom') {
      if (!this.held.has(on)) return 'У нас никого из его близких нет.';
      const sum = op === 'ransom' ? Math.floor(freeCash(this.sim.exchange.account(this.wallet(on))) * 0.15) : 0;
      const paid = sum > 0 && this.pay(this.wallet(on), this.me, Math.min(sum, 15_000_000));
      if (op === 'ransom' && !paid) return 'У него нет денег на выкуп.';
      this.held.delete(on);
      if (paid) this.earned += Math.min(sum, 15_000_000);
      this.fear.set(on, paid ? 0.55 : 0.4);
      this.believe(on, paid ? -0.1 : 0.15);
      this.suspect(paid ? 5 : 0);
      tell(paid ? `Выкуп за ${kin.acc} получен, человек вернулся домой.` : `Ты приказал отпустить ${kin.acc}.`);
      hurt(paid ? `Выкуп ${usd(Math.min(sum, 15_000_000))} на счету. Ты вернул ${kin.acc}.` : `Ты отпустил ${kin.acc}, ничего не взяв.`, 'good');
      return null;
    }
    if (op === 'smear') {
      if ((this.smearedAt.get(on) ?? -Infinity) + SMEAR_MS > now) return 'Пресса ещё не дожевала прошлую историю. Подожди.';
      charge();
      this.smearedAt.set(on, now);
      this.exposed.add(on);
      this.suspect(8);
      this.sim.publish({ headline, sentiment: on === 'aurora' ? -0.65 : on === 'orion' ? 0.25 : -0.12, category: 'scandal', kind: 'fact', source: 'Источник в редакции', importance: on === 'aurora' ? 3 : 2 });
      this.scare(on, 0.12);
      this.believe(on, -0.35);
      tell(`Тайна (${who}) ушла в редакции: «${headline}».`);
      hurt(`Тайна в газетах: «${headline}». ${this.disgrace(on)}`);
      return null;
    }
    const { ally } = c;
    const slot = ally ? this.seats.get(ally) : undefined;
    if (!ally || ally === on || !slot || (contact(ally).role !== 'whale' && !isFund(ally))) return 'Подкупить можно кита или квант-фирму.';
    const friend = contact(ally).role === 'whale' ? contact(ally).name : contact(ally).firm;
    if (slot.out) return `${friend} больше не торгует.`;
    const purse = this.wallet(on);
    const theirs = this.sim.exchange.account(purse);
    const side: Side = theirs.shares > 0 ? 'sell' : 'buy';
    const whale = contact(ally).role === 'whale';
    if (whale && (slot.directive || (side === 'sell' && slot.account.shares === 0))) return `${friend} сейчас занят или не готов.`;
    if (!this.pay(this.me, this.wallet(ally), fee)) return 'Деньги не прошли.';
    this.suspect(8);
    this.believe(ally, 0.08);
    this.scare(on, 0.1);
    tell(`${friend} берёт ${usd(fee)} и работает против ${firm}.`);
    this.stir(ally, `Ты заплатил ${usd(fee)}, чтобы работать против ${firm}.`);
    if (whale) {
      this.send(slot, side, 0.5, 30_000);
      hurt(`${friend} за деньги босса ${side === 'sell' ? `сбрасывает акции, позиция ${firm} дешевеет` : `скупает акции против ${firm}`}.`);
    } else {
      const loot = Math.floor(freeCash(theirs) * 0.08);
      const moved = loot > 0 && this.pay(purse, this.wallet(ally), loot);
      hurt(moved ? `${friend} за твои деньги увела у ${firm} клиентов на ${usd(loot)}.` : `${friend} подкуплена, но уводить у ${firm} нечего.`);
    }
    return null;
  }

  /** Чем огласка бьёт по человеку: деньги уходят, а не исчезают. */
  private disgrace(on: Target): string {
    const { role, firm } = contact(on);
    const slot = this.seats.get(on);
    const free = freeCash(this.sim.exchange.account(this.wallet(on)));
    if (role === 'fund') {
      const heir = this.league.state().rows.find((r) => r.id !== on);
      const sum = Math.floor(free * 0.12);
      if (heir && this.pay(this.wallet(on), this.wallet(heir.id), sum)) return `Вкладчики унесли ${usd(sum)} в ${contact(heir.id).firm}.`;
      return 'Вкладчики нервничают.';
    }
    if (role === 'whale' && slot && !slot.directive && slot.account.shares > 0) {
      this.send(slot, 'sell', 0.4, 40_000);
      return `Кредиторы требуют денег: ${firm} распродаёт акции.`;
    }
    const fine = Math.floor(free * 0.05);
    return this.pay(this.wallet(on), REGULATOR, fine) ? `Надзор выписал ${firm} штраф ${usd(fine)}.` : `${firm} под проверкой.`;
  }

  private accept(id: number): string | null {
    const c = this.contracts.find((k) => k.id === id && !k.active);
    if (!c) return 'Этот заказ уже ушёл к другим.';
    if (this.contracts.filter((k) => k.active).length >= MAX_ACTIVE) return `Больше ${MAX_ACTIVE} заказов сразу не вытянуть.`;
    c.accept(this.sim.market, this.league);
    this.stir(c.terms.client, `Ты взялся за заказ. На него ${c.terms.seconds} с.`);
    return null;
  }

  private start(side: Side, money: number): string | null {
    const { exchange, now } = this.sim;
    const price = exchange.lastPrice;
    if (this.work?.forced) return 'Брокер ещё закрывает шорт. Подожди.';
    const own = Math.max(0, this.pos);
    const owed = Math.max(0, -this.pos);
    const want = Number.isFinite(money) ? Math.floor(Math.max(0, money) / price) : money === Infinity ? own + owed : 0;
    // Шорт не больше своих денег: иначе первый же рост цены нечем было бы оплатить.
    const room = Math.max(0, Math.floor((freeCash(this.account) - 2 * owed * price) / price));
    const have = side === 'buy' ? Math.min(Math.floor((freeCash(this.account) * 0.97) / price), owed + Math.floor((this.purse * 0.97) / price)) : own + room;
    const qty = Math.min(want, have);
    if (qty < 1) return side === 'buy' ? 'На покупку не хватает денег.' : 'Больше в шорт не дадут: на залог не хватает денег.';
    this.work = { side, left: qty, slice: Math.max(1, Math.ceil(qty / 10)), until: now + 25_000 };
    return null;
  }

  private talk(c: Extract<CorpCommand, { to: unknown }>): string | null {
    if (c.type === 'say') {
      const text = c.text.trim().slice(0, 500);
      if (!text) return null;
      this.post(c.to, text, 'info', true);
      if (c.to === 'ace') this.dictate(text, c.alone === true);
      return null;
    }
    if (c.type === 'reply') return this.reply(c);
    if (c.type === 'hit') return this.hit(c.to);
    if (c.type === 'tip') return this.tip(c);
    if (c.type === 'leak') return this.leak(c);
    if (c.type === 'order') return this.hire(c);
    return this.quotes(c);
  }

  /** Цены в приказе понятны и без ИИ, поэтому квант берётся за дело сразу. */
  private dictate(text: string, alone: boolean): void {
    const w = wish(text, this.sim.exchange.lastPrice);
    if (w === null) {
      if (alone) this.fact('ace', 'Не понял приказ. Напиши обе цены, например: «купи по 100 и продай по 110 на 20 млн, 3 процента твои». Для шорта: «шорт по 110, откупи по 100».');
      return;
    }
    const no = w === 'close' ? this.trader.quit(null) : this.trader.start(w);
    if (no) this.stir('ace', no, 'bad');
  }

  private tip(c: Extract<CorpCommand, { type: 'tip' }>): string | null {
    const slot = this.seats.get(c.to);
    const role = contact(c.to).role;
    if (!slot || !isTopic(c.topic) || (role !== 'fund' && role !== 'whale')) return 'Этому собеседнику наводки не нужны.';
    if (this.bets.some((b) => b.to === c.to)) return 'Он ещё проверяет прошлую наводку.';
    const topic = TOPICS.find((t) => t.id === c.topic) as (typeof TOPICS)[number];
    const { now } = this.sim;
    const trust = this.trust.get(c.to) ?? 0.5;
    const said = `Ты предупредил: ${topic.say.replace(/^./, (x) => x.toLowerCase())}`;
    // Правдивая наводка про один и тот же выпуск не должна запускать его дважды.
    if (!c.bluff && !this.planned.some((p) => p.event === topic.event)) this.planned.push({ at: now + LEAD_MS, event: topic.event });
    this.suspect(c.bluff ? 5 : 3);
    if (slot.out) {
      this.fact(c.to, `${said} Но этот счёт уже закрыт.`);
      return null;
    }
    const weight = trust < 0.2 ? -0.35 : clamp(trust * 1.1 - 0.1, 0.1, 0.9);
    this.bet(c.to, slot, topic.dir, weight, trust);
    const firm = role === 'whale' ? contact(c.to).name : contact(c.to).firm;
    const act = topic.dir > 0 === weight > 0 ? 'набирает акции' : 'сокращает акции';
    this.stir(c.to, `${said} ${weight < 0 ? `${firm} не верит и делает наоборот` : `${firm} ${act}${trust < 0.45 ? ' понемногу' : trust < 0.75 ? '' : ' по полной'}`}.`);
    return null;
  }

  /** Собеседник ставит на твои слова свои деньги, а потом сверит их с ценой. */
  private bet(to: FundId | WhaleContact, slot: BotSlot, dir: 1 | -1, weight: number, trust: number): void {
    const { now, exchange } = this.sim;
    const price = exchange.lastPrice;
    let stake: () => number;
    if (isFund(to)) {
      const size = Math.floor((Math.max(0, weight) * 0.5 * (slot.account.cash + slot.account.shares * price)) / price);
      stake = () => size;
    } else if (weight < 0) {
      stake = () => 0;
    } else {
      stake = this.send(slot, dir > 0 ? 'buy' : 'sell', trust * 0.4, 25_000);
    }
    this.bets.push({ to, dir, price, until: now + TIP_MS, checkAt: now + CHECK_MS, weight, stake, kind: 'tip' });
  }

  /** Обычные рыночные заявки со счёта участника, частями. Возвращает счётчик исполненного. */
  private send(slot: BotSlot, side: Side, part: number, ms: number): () => number {
    const { desk, exchange, now } = this.sim;
    if (slot.directive || slot.out) return () => 0;
    const total = Math.floor((side === 'sell' ? slot.account.shares : slot.account.cash / exchange.lastPrice) * clamp(part, 0, 0.95));
    if (total < 1) return () => 0;
    const before = slot.account.shares;
    exchange.cancelAll(slot.id);
    desk.setDirective(slot.id, { kind: 'whale', side, startAt: now, until: now + ms * 1.25, everyMs: ms / 25, slice: Math.ceil(total / 25), left: total });
    return () => Math.max(0, (slot.account.shares - before) * (side === 'buy' ? 1 : -1));
  }

  private leak(c: Extract<CorpCommand, { type: 'leak' }>): string | null {
    const rival = this.seats.get(c.about);
    const { quant, exchange, now } = this.sim;
    if (!isFund(c.to) || !isFund(c.about) || c.to === c.about || !rival || !quant) return 'Слить можно только позицию другой квант-фирмы.';
    if (this.bets.some((b) => b.to === c.to)) return 'Фирма ещё занята прошлой наводкой.';
    const price = exchange.lastPrice;
    const equity = rival.account.cash + rival.account.shares * price;
    const held = equity > 0 ? (rival.account.shares * price) / equity : 0;
    const goal = rival.directive?.kind === 'forced' ? 0 : quant.target(c.about);
    const dir = goal >= held ? 1 : -1;
    const firm = contact(c.about).firm;
    this.suspect(7);
    this.believe(c.about, -0.04);
    const weight = 0.35 + 0.3 * (this.trust.get(c.to) ?? 0.5);
    this.bets.push({ to: c.to, dir, price, until: now + LEAK_MS, checkAt: now + LEAK_MS + 5000, weight, stake: () => 0, kind: 'leak' });
    this.stir(c.to, `Ты слил позицию: ${firm} держит ${stock(rival.account.shares)}, это ${Math.round(held * 100)} % капитала, и хочет ${Math.round(goal * 100)} %. ${contact(c.to).firm} спешит ${dir > 0 ? 'купить' : 'продать'} раньше.`);
    return null;
  }

  /** Напуганный берёт за ту же работу меньше. */
  private meek(id: ContactId): number {
    return 1 - 0.5 * (this.fear.get(id) ?? 0);
  }

  private orderPrice(id: ContactId, side: Side): number {
    const s = this.seats.get(id);
    if (!s || this.captive(id)) return 0;
    const value = (side === 'sell' ? s.account.shares * this.sim.exchange.lastPrice : s.account.cash) * 0.6;
    return Math.max(500_000, Math.floor(value * (0.06 - 0.03 * (this.trust.get(id) ?? 0.5)) * this.meek(id)));
  }

  private hire(c: Extract<CorpCommand, { type: 'order' }>): string | null {
    const slot = this.seats.get(c.to);
    if (!slot || contact(c.to).role !== 'whale' || (c.side !== 'buy' && c.side !== 'sell')) return 'Такую работу берут только киты.';
    if (slot.directive || slot.out) return 'Кит сейчас занят.';
    const fee = this.orderPrice(c.to, c.side);
    if (this.purse < fee) return `Кит просит ${usd(fee)}, столько на счету нет.`;
    const part = c.side === 'sell' ? slot.account.shares : slot.account.cash / this.sim.exchange.lastPrice;
    if (part * 0.6 < 1) {
      return c.side === 'sell' ? 'Ему нечего продавать.' : 'Он весь в акциях, денег нет.';
    }
    this.pay(this.me, slot.id, fee);
    this.job(slot, c.side);
    this.stir(c.to, `Ты нанял: ${contact(c.to).name} полминуты ${c.side === 'buy' ? 'скупает' : 'сбрасывает'} акции. ${fee > 0 ? `Заплачено ${usd(fee)}` : 'Бесплатно'}.`);
    return null;
  }

  private job(slot: BotSlot, side: Side): void {
    this.suspect(8);
    this.send(slot, side, 0.6, 30_000);
  }

  private quotePrice(id: ContactId, type: 'pull' | 'tight'): number {
    return this.captive(id) ? 0 : Math.floor((type === 'pull' ? PULL_FEE : TIGHT_FEE) * this.meek(id));
  }

  /** Счета маркет-мейкера: рынок поделён между двумя фирмами пополам. */
  private team(id: MakerContact): BotSlot[] {
    const half = id === 'toros' ? 0 : 1;
    return this.sim.desk.slots.filter((s) => s.def.id === 'maker').filter((s, i) => i % 2 === half && !s.out && !s.directive);
  }

  /** Исполнить угрозу: фирма теряет вкладчиков, а киту и маркет-мейкеру замораживают счёт. */
  private hit(to: ContactId): string | null {
    const { now, desk, exchange } = this.sim;
    const { role, firm } = contact(to);
    const slot = this.seats.get(to);
    if (role === 'client' || !slot) return role === 'trader' ? 'Своих не трогают.' : role === 'fixer' ? 'Его самого трогать некому.' : 'Заказчиков не трогают: они платят.';
    if (slot.out) return 'Там уже некого наказывать.';
    if ((this.bruised.get(to) ?? 0) > now) return 'Он ещё не отошёл от прошлого раза.';
    const frozen = role === 'maker' ? this.team(to as MakerContact) : [slot];
    if (role !== 'fund' && (frozen.length === 0 || frozen.some((s) => s.directive))) return 'Он сейчас занят твоей же работой. Подожди.';
    if (!this.pay(this.me, FIXERS, HIT_FEE)) return `Такая работа стоит ${usd(HIT_FEE)}, столько на счету нет.`;
    this.bruised.set(to, now + HIT_MS);
    if (role === 'fund') {
      const heir = this.league.state().rows.find((r) => r.id !== to);
      const money = Math.floor(freeCash(slot.account) * 0.1);
      const moved = heir !== undefined && this.pay(slot.id, this.wallet(heir.id), money);
      this.stir(to, moved ? `Ты исполнил угрозу: вкладчики унесли ${usd(money)} из ${firm} в ${contact(heir.id).firm}.` : `Ты исполнил угрозу, но забирать у ${firm} уже нечего.`, 'bad');
    } else {
      for (const s of frozen) {
        exchange.cancelAll(s.id);
        desk.setDirective(s.id, { kind: 'idle', side: 'random', startAt: now, until: now + FREEZE_MS, everyMs: 1000, slice: 0, left: 1 });
      }
      if (role === 'maker') this.away.set(to as MakerContact, now + FREEZE_MS);
      this.stir(to, `Ты исполнил угрозу: счета ${firm} заморожены на ${FREEZE_MS / 1000} с.`, 'bad');
    }
    this.suspect(14);
    this.believe(to, -0.25);
    this.scare(to, 0.3);
    for (const c of CONTACTS) if (c.id !== to) this.scare(c.id, 0.06);
    this.post('wire', `У ${firm} внезапные неприятности. На рынке шепчутся, чьих это рук дело`);
    return null;
  }

  /** ИИ решает, что собеседник скажет и сделает, а движок следит, чтобы это было ему по силам. */
  private reply(c: ReplyCommand): string | null {
    const { to } = c;
    const { role } = contact(to);
    const fin = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : 0);
    const text = String(c.text).trim().slice(0, 700);
    if (text) this.post(to, text);
    // Пока близкий человек в заложниках, доносить и бить в ответ никто не рискнёт.
    const tied = this.captive(to) && (c.act === 'snitch' || c.act === 'strike');
    const act: Act = ACTS_OF[role].includes(c.act) && !tied ? c.act : 'none';
    const rate = Math.max(fin(c.price, 0, 150), this.floor(to));
    // Пределы считаются по страху до этого разговора: именно их видел ИИ.
    if (to === 'shade') {
      // На отказ он отзовётся сам: босс должен знать, что дело не сделано.
      for (const e of (Array.isArray(c.errands) ? c.errands : []).slice(0, MAX_ERRANDS)) {
        const no = this.errand(e);
        if (no) this.stir(to, no, 'bad');
      }
    } else if (to === 'ace') {
      const no = c.deal === undefined ? null : c.deal === 'close' ? this.trader.quit(null) : this.trader.start(c.deal);
      if (no) this.fact(to, no, 'bad');
    } else {
      this.perform(to, act, rate, Math.floor(fin(c.amount, 0, 1e9)));
    }
    const trust = Math.round(fin(c.trust, -20, 20));
    const fear = Math.round(fin(c.fear, -20, 20));
    if (role !== 'client' && !isStaff(to)) this.believe(to, trust / 100);
    this.scare(to, fear / 100);
    if (fear > 0) this.suspect(fear * 0.2);
    const parts = [...(fear !== 0 ? [`страх ${fear > 0 ? '+' : '−'}${Math.abs(fear)}`] : []), ...(trust !== 0 && role !== 'client' && !isStaff(to) ? [`доверие ${trust > 0 ? '+' : '−'}${Math.abs(trust)}`] : [])];
    if (parts.length > 0) this.fact(to, parts.join(', ').replace(/^./, (x) => x.toUpperCase()));
    return null;
  }

  /** Одно поручение. Исполнитель не умеет ничего сверх того, что босс мог бы нажать сам. */
  private errand(e: Errand): string | null {
    const { on, ally } = e;
    const did = (text: string, no: string | null): string | null => {
      if (no === null) this.fact('shade', text);
      return no;
    };
    if ((DARK_OPS as readonly string[]).includes(e.do)) return on ? this.dark({ type: 'dark', op: e.do as DarkOp, on, ...(ally ? { ally } : {}) }, true) : 'Против кого работать, не сказано.';
    if (e.do === 'buy' || e.do === 'sell') {
      const money = typeof e.money === 'number' && e.money > 0 ? e.money : 0;
      return money > 0 ? did(`Заявка корпорации: ${e.do === 'buy' ? 'купить' : 'продать'} акций на ${usd(money)}.`, this.obey({ type: 'trade', side: e.do, money })) : 'На какую сумму, не сказано.';
    }
    if (e.do === 'flat') return did('Корпорация закрывает свою позицию.', this.obey({ type: 'flat' }));
    if (e.do === 'lobby') return did('Лоббистам заплачено.', this.obey({ type: 'lobby' }));
    if (e.do === 'event') {
      const spec = EVENTS.find((x) => x.id === e.event);
      if (!spec) return 'Какое событие устроить, не сказано.';
      this.fire(spec.id, spec.power);
      this.noticed(spec.id, spec.power);
      this.fact('shade', `Устроено: ${spec.name.replace(/^./, (x) => x.toLowerCase())}.`);
      return null;
    }
    if (!on || !isContact(on) || isStaff(on)) return 'С кем работать, не сказано.';
    const { name, firm, role } = contact(on);
    const who = role === 'whale' ? name : firm;
    if (e.do === 'accept' || e.do === 'decline') {
      const deal = this.contracts.find((k) => k.terms.client === on && !k.active);
      return deal ? did(`${who}: заказ ${e.do === 'accept' ? 'принят' : 'отклонён'}.`, this.obey({ type: e.do, id: deal.id })) : `${who}: свободного заказа нет.`;
    }
    if (e.do === 'hit') return did(`${who}: удар нанесён.`, this.obey({ type: 'hit', to: on }));
    if (e.do === 'hire-buy' || e.do === 'hire-sell') return did(`${who}: нанят ${e.do === 'hire-buy' ? 'скупать' : 'сбрасывать'} акции.`, this.obey({ type: 'order', to: on as WhaleContact, side: e.do === 'hire-buy' ? 'buy' : 'sell' }));
    if (e.do === 'pull' || e.do === 'tight') return did(`${who}: ${e.do === 'pull' ? 'уходит из стакана' : 'держит стакан плотно'}.`, this.obey({ type: e.do, to: on as MakerContact }));
    if (e.do === 'leak') return ally ? did(`${who}: передана позиция ${contact(ally).firm}.`, this.obey({ type: 'leak', to: on as FundId, about: ally as FundId })) : 'Чью позицию слить, не сказано.';
    if (e.do === 'tip' || e.do === 'bluff') return isTopic(e.event) ? did(`${who}: ${e.do === 'tip' ? 'предупреждён о том, что будет' : 'скормлена ложь'}.`, this.obey({ type: 'tip', to: on as FundId, topic: e.event, bluff: e.do === 'bluff' })) : 'О чём сказать, непонятно.';
    return 'Такого я не умею.';
  }

  private perform(to: ContactId, act: Act, rate: number, amount: number): void {
    const { now } = this.sim;
    const { name, firm, role } = contact(to);
    const who = role === 'whale' ? name : firm;
    const slot = this.seats.get(to);
    if (act === 'none') return;
    if (role !== 'client' && (!slot || slot.out)) return this.fact(to, `${who} больше не торгует.`);
    if (act === 'snitch') {
      if ((this.toldAt.get(to) ?? -Infinity) + SNITCH_MS > now) return;
      this.toldAt.set(to, now);
      this.suspect(15);
      this.fact(to, `${who} сообщает о тебе в надзор. Подозрения выросли на 15.`, 'bad');
      this.stir('shade', `${who} доносит на тебя в надзор.`, 'bad');
      return;
    }
    if (act === 'pay') {
      const sum = Math.min(amount, this.yields(to));
      if (sum < 1 || !this.pay(this.wallet(to), this.me, sum)) return this.fact(to, 'Денег не пришло.');
      this.paidAt.set(to, now);
      this.earned += sum;
      this.suspect(4);
      this.fact(to, `На счёт корпорации пришло ${usd(sum)}.`, 'good');
      return;
    }
    if (act === 'raise') {
      const deal = this.contracts.find((k) => k.terms.client === to);
      const add = deal?.raise(amount) ?? 0;
      this.fact(to, add > 0 ? `Гонорар вырос на ${usd(add)} и теперь ${usd((deal as Contract).reward)}.` : 'Гонорар остался прежним.', add > 0 ? 'good' : 'info');
      return;
    }
    if (act === 'pull' || act === 'tight') {
      const fee = Math.floor((this.quotePrice(to, act) * rate) / 100);
      const no = this.quotes({ type: act, to: to as MakerContact }, rate, true);
      this.fact(to, no ?? `${firm} ${act === 'pull' ? `уходит из стакана на ${PULL_MS / 1000} с` : 'минуту держит стакан плотно'}. ${fee > 0 ? `Списано ${usd(fee)}` : 'Бесплатно'}.`, no ? 'bad' : 'info');
      return;
    }
    if (!slot) return;
    if (this.bets.some((b) => b.to === to) || slot.directive) return this.fact(to, `${who} ещё занят прошлым делом.`);
    if (act === 'up' || act === 'down') {
      // Поверить можно и от страха.
      const faith = clamp(Math.max(this.trust.get(to) ?? 0.5, this.fear.get(to) ?? 0), 0.2, 1);
      this.bet(to as FundId | WhaleContact, slot, act === 'up' ? 1 : -1, clamp(faith * 1.1 - 0.1, 0.1, 0.9), faith);
      this.suspect(3);
      this.fact(to, `${who} ставит свои деньги на ${act === 'up' ? 'рост' : 'падение'}. Через минуту сверит с ценой.`);
      return;
    }
    const side: Side = act === 'strike' ? (this.pos > 0 ? 'sell' : 'buy') : (act as Side);
    if ((side === 'sell' ? slot.account.shares : slot.account.cash / this.sim.exchange.lastPrice) * 0.6 < 1) return this.fact(to, side === 'sell' ? `${name}: продавать нечего.` : `${name}: покупать не на что.`);
    if (act === 'strike') {
      this.send(slot, side, 0.5, 30_000);
      this.fact(to, `${name} идёт против тебя: ${side === 'sell' ? 'сбрасывает акции' : 'скупает акции'} на свои деньги.`, 'bad');
      this.stir('shade', `${name} идёт против тебя на свои деньги.`, 'bad');
      return;
    }
    const fee = Math.floor((this.orderPrice(to, side) * rate) / 100);
    if (fee > 0 && !this.pay(this.me, slot.id, fee)) return this.fact(to, `Нужно ${usd(fee)}, столько на счету нет. ${name} не работает.`, 'bad');
    this.job(slot, side);
    this.fact(to, `${name} полминуты ${side === 'buy' ? 'скупает' : 'сбрасывает'} акции. ${fee > 0 ? `Списано ${usd(fee)}` : 'Бесплатно'}.`);
  }

  private quotes(c: Extract<CorpCommand, { type: 'pull' | 'tight' }>, rate = 100, mute = false): string | null {
    const { desk, exchange, now } = this.sim;
    if (contact(c.to).role !== 'maker') return 'Это умеют только маркет-мейкеры.';
    if ((this.away.get(c.to) ?? 0) > now) return 'Маркет-мейкер ещё выполняет прошлую просьбу.';
    const team = this.team(c.to);
    if (team.length === 0) return 'Маркет-мейкеров на рынке сейчас нет.';
    const fee = Math.floor((this.quotePrice(c.to, c.type) * rate) / 100);
    if (fee > 0 && !this.pay(this.me, this.wallet(c.to), fee)) return `Он просит ${usd(fee)}, столько на счету нет.`;
    if (c.type === 'pull') {
      this.suspect(8);
      for (const s of team) {
        exchange.cancelAll(s.id);
        desk.setDirective(s.id, { kind: 'idle', side: 'random', startAt: now, until: now + PULL_MS, everyMs: 1000, slice: 0, left: 1 });
      }
      this.away.set(c.to, now + PULL_MS);
      if (!mute) this.stir(c.to, `Ты попросил уйти: ${contact(c.to).firm} снимает заявки на ${PULL_MS / 1000} с. ${fee > 0 ? `Заплачено ${usd(fee)}` : 'Бесплатно'}.`);
      return null;
    }
    this.suspect(2);
    const slots = team.map((slot) => {
      const old = slot.params;
      const p = { ...old, width: Math.max(5, (old.width ?? 14) * 0.5), volMult: Math.max(0.3, (old.volMult ?? 1.6) * 0.5), size: Math.min(0.1, (old.size ?? 0.02) * 2.5), layers: 5 };
      desk.convert(slot.id, { strategyId: 'maker', params: p }, slot.name);
      return { slot, old, now: slot.params };
    });
    this.leases.push({ until: now + TIGHT_MS, slots, to: c.to });
    this.away.set(c.to, now + TIGHT_MS);
    if (!mute) this.stir(c.to, `Ты попросил успокоить цену: ${contact(c.to).firm} минуту ставит заявки вдвое ближе и крупнее. ${fee > 0 ? `Заплачено ${usd(fee)}` : 'Бесплатно'}.`);
    return null;
  }

  private own(id: ContactId): ContactState['own'] {
    if (!this.wallets.has(id)) return { cash: 0, shares: 0, goal: null };
    const a = this.sim.exchange.account(this.wallet(id));
    return { cash: a.cash, shares: a.shares, goal: isFund(id) && this.sim.quant ? this.sim.quant.target(id) : null };
  }

  state(): CorpState {
    const { now, market, exchange } = this.sim;
    const a = this.account;
    const price = exchange.lastPrice;
    return {
      cash: this.purse,
      shares: this.pos,
      deals: this.trader.state(),
      equity: a.cash + this.pos * price + this.trader.worth(),
      start: START_CASH,
      earned: this.earned,
      avg: this.avg,
      open: Math.round((price - this.avg) * this.pos),
      working: this.work ? { side: this.work.side, left: this.work.left } : null,
      heat: this.heat,
      rep: this.rep,
      lobby: this.lobbyPrice,
      hit: HIT_FEE,
      contracts: this.contracts.map((c) => c.state(market, this.league)),
      pitch: this.pitch ? { client: this.pitch.deal.terms.client, title: this.pitch.deal.title } : null,
      swing: market.vol(300),
      done: this.done,
      failed: this.failed,
      contacts: CONTACTS.map(({ id, role }) => ({
        id,
        trust: role === 'client' || isStaff(id) ? null : (this.trust.get(id) ?? 0),
        busy: this.bets.some((b) => b.to === id) || (this.away.get(id as MakerContact) ?? 0) > now || (role === 'whale' && this.seats.get(id)?.directive != null),
        price: role === 'whale' ? { buy: this.orderPrice(id, 'buy'), sell: this.orderPrice(id, 'sell') } : role === 'maker' ? { pull: this.quotePrice(id, 'pull'), tight: this.quotePrice(id, 'tight') } : ({} as Record<string, number>),
        fear: this.fear.get(id) ?? 0,
        yields: this.yields(id),
        floor: this.floor(id),
        bruised: Math.max(0, (this.bruised.get(id) ?? 0) - now),
        known: !isStaff(id) && this.known.has(id),
        exposed: !isStaff(id) && this.exposed.has(id),
        held: Math.max(0, (isStaff(id) ? 0 : (this.held.get(id) ?? 0)) - now),
        own: this.own(id),
      })),
      planned: this.planned.map((p) => ({ event: p.event, left: p.at - now })),
      league: this.league.state(),
    };
  }
}
