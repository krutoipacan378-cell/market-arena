import { LOT, short, stock, usd } from '../../core/money';
import { type FundId, QUANT_FUNDS } from '../../bots/quant-watch';
import type { MarketView } from '../../bots/types';
import type { Rng } from '../../core/rng';
import { type ClientId, contact } from './cast';
import type { League } from './league';

export type ContractKind = 'raise' | 'sink' | 'calm' | 'volume' | 'lift' | 'ruin';

/** Что показывает интерфейс: условия, срок и как заказ идёт прямо сейчас. */
export interface ContractState {
  readonly id: number;
  readonly client: ClientId;
  readonly kind: ContractKind;
  readonly title: string;
  readonly why: string;
  /** Гонорар и неустойка, центы. */
  readonly reward: number;
  readonly forfeit: number;
  readonly active: boolean;
  /** Осталось: на раздумья или на выполнение, мс. */
  readonly left: number;
  readonly seconds: number;
  /** 0…1. */
  readonly progress: number;
  readonly status: string;
  /** Цена, которую надо отметить на экране; null — у заказа её нет. */
  readonly level: number | null;
}

export interface Terms {
  readonly kind: ContractKind;
  readonly client: ClientId;
  /** raise/sink: ход цены; calm: полуширина коридора; volume: во сколько раз больше обычного. */
  readonly size: number;
  readonly seconds: number;
  readonly fund?: FundId;
  readonly reward: number;
  /** Услугу предложил сам босс. */
  readonly own?: boolean;
}

/** Сколько секунд подряд цена должна продержаться за отметкой. */
const HOLD = 5;
const THINK_MS = 75_000;
const price = (c: number): string => (c / 100).toFixed(2).replace('.', ',');
const share = (v: number, d = 1): string => `${(v * 100).toFixed(d).replace('.', ',')} %`;

export const KINDS: Readonly<Record<ContractKind, ClientId>> = { raise: 'aurora', sink: 'blackmoor', calm: 'northbridge', volume: 'larsen', lift: 'vesper', ruin: 'vesper' };

/** Один заказ. Всё измеряется по настоящему рынку: цене, объёму и результатам фирм. */
export class Contract {
  active = false;
  private readonly expires: number;
  private endsAt = 0;
  private from = 0;
  private held = 0;
  private lo = 0;
  private hi = Infinity;
  private traded = 0;
  private need = 0;
  private readonly gains = new Map<FundId, number>();
  /** Надбавка, которую заказчик согласился доплатить, центы. */
  private bonus = 0;

  constructor(
    readonly id: number,
    readonly terms: Terms,
    now: number,
  ) {
    this.expires = now + THINK_MS;
  }

  get reward(): number {
    return this.terms.reward + this.bonus;
  }
  /** Поднять гонорар; больше чем в полтора раза заказчик не заплатит. */
  raise(money: number): number {
    const add = Math.max(0, Math.min(Math.floor(money), Math.floor(this.terms.reward * 0.5) - this.bonus));
    this.bonus += add;
    return add;
  }
  get forfeit(): number {
    return Math.round(this.terms.reward * 0.25);
  }

  stale(now: number): boolean {
    return !this.active && now >= this.expires;
  }

  accept(m: MarketView, league: League): void {
    const { kind, size, seconds } = this.terms;
    this.active = true;
    this.from = m.last;
    this.endsAt = m.now + seconds * 1000;
    if (kind === 'raise') this.lo = Math.ceil(m.last * (1 + size));
    if (kind === 'sink') this.hi = Math.floor(m.last * (1 - size));
    if (kind === 'calm') [this.lo, this.hi] = [Math.floor(m.last * (1 - size)), Math.ceil(m.last * (1 + size))];
    if (kind === 'volume') this.need = Math.ceil((m.volume(120) / Math.min(120, Math.max(1, m.barCount))) * seconds * size);
    for (const id of QUANT_FUNDS) this.gains.set(id, league.gain(id));
  }

  /** Раз в секунду: null — заказ ещё идёт. */
  second(m: MarketView, league: League): 'done' | 'failed' | null {
    const { kind } = this.terms;
    const over = m.now >= this.endsAt;
    if (kind === 'raise' || kind === 'sink') {
      this.held = (kind === 'raise' ? m.last >= this.lo : m.last <= this.hi) ? this.held + 1 : 0;
      if (this.held >= HOLD) return 'done';
    }
    if (kind === 'calm') {
      if (m.last < this.lo || m.last > this.hi) return 'failed';
      if (over) return 'done';
    }
    if (kind === 'volume') {
      this.traded += m.volume(1);
      if (this.traded >= this.need) return 'done';
    }
    if ((kind === 'lift' || kind === 'ruin') && over) {
      const place = this.place(league);
      return (kind === 'lift' ? place === 1 : place === QUANT_FUNDS.length) ? 'done' : 'failed';
    }
    return over ? 'failed' : null;
  }

  private place(league: League): number {
    const made = (id: FundId): number => league.gain(id) - (this.gains.get(id) ?? 0);
    const mine = made(this.terms.fund as FundId);
    return 1 + QUANT_FUNDS.filter((id) => id !== this.terms.fund && made(id) > mine).length;
  }

  get title(): string {
    const { kind, size, seconds, fund } = this.terms;
    const t = `за ${seconds} с`;
    const firm = fund ? contact(fund).firm : '';
    if (kind === 'raise') return `Поднять цену на ${share(size)} ${t}`;
    if (kind === 'sink') return `Опустить цену на ${share(size)} ${t}`;
    if (kind === 'calm') return `Держать цену в пределах ${share(size, 2)} ${seconds} с`;
    if (kind === 'volume') return `Оборот в ${size.toFixed(1).replace('.', ',')} раза больше обычного ${t}`;
    return kind === 'lift' ? `${firm} должна стать первой ${t}` : `${firm} должна стать последней ${t}`;
  }

  private get why(): string {
    const { kind, fund } = this.terms;
    const firm = fund ? contact(fund).firm : '';
    if (this.terms.own) return 'Эту услугу предложил ты сам.';
    if (kind === 'raise') return 'Совет директоров продаёт пакет акций и хочет показать красивую цену.';
    if (kind === 'sink') return this.terms.client === 'orion' ? 'Концерну нужен скандал вокруг конкурента.' : 'Семья собирает пакет и не хочет платить дорого.';
    if (kind === 'calm') return 'Банк продал опционы. Любое резкое движение ему дорого стоит.';
    if (kind === 'volume') return 'Дом живёт с комиссий, а рынок спит.';
    return kind === 'lift' ? `Партнёр поставил деньги на победу ${firm}.` : `Партнёр поставил деньги против ${firm}.`;
  }

  state(m: MarketView, league: League): ContractState {
    const { kind, client, seconds, size } = this.terms;
    const left = Math.max(0, (this.active ? this.endsAt : this.expires) - m.now);
    const spent = 1 - left / (seconds * 1000);
    let progress = 0;
    let status = '';
    let level: number | null = null;
    if (this.active) {
      const move = m.last / this.from - 1;
      if (kind === 'raise' || kind === 'sink') {
        level = kind === 'raise' ? this.lo : this.hi;
        progress = Math.min(1, Math.max(0, (kind === 'raise' ? move : -move) / size));
        status = this.held > 0 ? `Держится ${this.held} из ${HOLD} с` : `Нужно ${price(level)}, сейчас ${price(m.last)}`;
      } else if (kind === 'calm') {
        progress = spent;
        status = `Коридор ${price(this.lo)}…${price(this.hi)}, сейчас ${price(m.last)}`;
      } else if (kind === 'volume') {
        progress = Math.min(1, this.traded / this.need);
        status = `Прошло ${short(this.traded * LOT)} из ${stock(this.need)}`;
      } else {
        const place = this.place(league);
        progress = kind === 'lift' ? 1 - (place - 1) / 4 : (place - 1) / 4;
        status = `Сейчас ${place}-е место из ${QUANT_FUNDS.length}`;
      }
    } else status = `Гонорар ${usd(this.reward)}, при провале вернёшь ${usd(this.forfeit)}`;
    return { id: this.id, client, kind, title: this.title, why: this.why, reward: this.reward, forfeit: this.forfeit, active: this.active, left, seconds, progress, status, level };
  }
}

/** Что босс может предложить сам: пределы хода, доля, и срока, секунды. */
export type OfferKind = 'raise' | 'sink' | 'calm' | 'volume';
export const OFFER_LIMITS: Readonly<Record<OfferKind, readonly [number, number]>> = { raise: [0.005, 0.3], sink: [0.005, 0.3], calm: [0.001, 0.05], volume: [1.2, 6] };
export const OFFER_SECONDS: readonly [number, number] = [30, 300];
export interface Offer {
  readonly kind: OfferKind;
  readonly size: number;
  readonly seconds: number;
  /** Сколько босс просит, центы. */
  readonly reward: number;
}

const BASE: Readonly<Record<ContractKind, number>> = { raise: 45_000, sink: 45_000, calm: 40_000, volume: 35_000, lift: 60_000, ruin: 60_000 };
/** Сколько платят за работу такой трудности, центы. */
const worth = (kind: ContractKind, hard: number, rep: number): number => Math.round((BASE[kind] * (0.6 + hard * 0.35) * (0.6 + rep / 100)) / 1000) * 100_000;

/**
 * Во что рынок оценит услугу. calm: цена за секунду обычно ходит на столько, доля.
 * hard около единицы значит, что цена и сама столько проходит за этот срок.
 */
export function appraise(o: Omit<Offer, 'reward'>, calm: number, rep: number): { readonly hard: number; readonly pay: number } {
  const natural = Math.max(1e-6, calm * Math.sqrt(o.seconds));
  const hard = o.kind === 'volume' ? o.size : o.kind === 'calm' ? (1.4 * natural) / o.size : o.size / natural;
  return { hard, pay: worth(o.kind, Math.min(6, hard), rep) };
}

/** Заказ под нынешний рынок: цель всегда дальше, чем цена обычно уходит сама. */
export function draw(id: number, m: MarketView, rng: Rng, rep: number, busy: ReadonlySet<ContractKind>): Contract {
  const free = (Object.keys(KINDS) as ContractKind[]).filter((k) => !busy.has(k));
  const kind = rng.pick(free);
  const seconds = rng.pick(kind === 'calm' ? [40, 60, 80] : kind === 'volume' ? [40, 60] : [60, 90, 120]);
  const natural = m.vol(300) * Math.sqrt(seconds);
  const hard = rng.range(1.2, 2.2);
  const size = kind === 'volume' ? hard : kind === 'calm' ? Math.max(0.002, natural * 0.8) : Math.max(0.008, natural * hard);
  const reward = worth(kind, hard, rep);
  return new Contract(
    id,
    { kind, client: kind === 'sink' && rng.chance(0.5) ? 'orion' : KINDS[kind], size: Math.round(size * 1e4) / 1e4, seconds, reward, ...(kind === 'lift' || kind === 'ruin' ? { fund: rng.pick(QUANT_FUNDS) } : {}) },
    m.now,
  );
}
