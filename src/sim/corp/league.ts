import { type FundId, isFund, modelOf, QUANT_FUNDS, type OpenModel, type QuantWatch } from '../../bots/quant-watch';
import { freeCash } from '../../core/account';
import type { BotSlot } from '../bot-desk';
import type { Simulation } from '../simulation';

/** Раунд гонки: раз в минуту вкладчики смотрят на результат и переносят деньги. */
export const ROUND_MS = 60_000;
/** Сколько раундов подряд нужно проиграть, чтобы перекупить чужую модель, и на сколько раундов её хватает. */
const LOSSES = 2;
const LEASE = 4;
/** Меньше этой доли стартового капитала вкладчики фирму не разоряют. */
const FLOOR = 0.4;

export interface LeagueRow {
  readonly id: FundId;
  readonly place: number;
  readonly equity: number;
  /** Доходность торговли с начала раунда, доля капитала; деньги вкладчиков не в счёт. */
  readonly round: number;
  /** Заработано торговлей с открытия рынка, центы. */
  readonly gain: number;
  /** Сколько денег вкладчики принесли (+) или унесли (−) за всё время. */
  readonly flow: number;
  readonly wins: number;
  /** Чужая модель, по которой фирма торгует сейчас; null — своя. */
  readonly copied: FundId | null;
}

export interface LeagueState {
  readonly rows: readonly LeagueRow[];
  /** До конца раунда, мс. */
  readonly left: number;
  readonly round: number;
}

export type LeagueNews =
  | { readonly kind: 'flow'; readonly from: FundId; readonly to: FundId; readonly money: number; readonly best: number; readonly worst: number }
  | { readonly kind: 'poach'; readonly who: FundId; readonly from: FundId; readonly money: number }
  | { readonly kind: 'lead'; readonly who: FundId; readonly past: FundId }
  | { readonly kind: 'back'; readonly who: FundId };

interface Firm {
  readonly id: FundId;
  readonly slot: BotSlot;
  cash0: number;
  shares0: number;
  flow: number;
  gain0: number;
  equity0: number;
  wins: number;
  losses: number;
  copied: FundId | null;
  lease: number;
}

/**
 * Гонка квант-фирм. Вкладчики забирают деньги у проигравшего раунд и несут победителю: это перевод
 * со счёта на счёт. Кто проигрывает подряд, платит лидеру за его модель и встаёт с ним в одну очередь.
 */
export class League {
  readonly firms: readonly Firm[];
  private endsAt = Infinity;
  private round = 0;
  private leader: FundId | null = null;
  private out: LeagueNews[] = [];

  constructor(
    private readonly sim: Simulation,
    private readonly watch: QuantWatch,
  ) {
    this.firms = QUANT_FUNDS.flatMap((id) => {
      const slot = sim.desk.slots.find((s) => s.def.id === id);
      return slot && isFund(id) ? [{ id, slot, cash0: 0, shares0: 0, flow: 0, gain0: 0, equity0: 1, wins: 0, losses: 0, copied: null, lease: 0 }] : [];
    });
  }

  /** Начать гонку с этой минуты: прошлое фирмам не засчитывается. */
  open(): void {
    for (const f of this.firms) {
      f.cash0 = f.slot.account.cash;
      f.shares0 = f.slot.account.shares;
    }
    this.next();
  }

  /** Заработано торговлей сверх стартового набора денег и акций. Переводы не прибыль. */
  gain(id: FundId): number {
    const f = this.firms.find((x) => x.id === id);
    return f ? this.gainOf(f) : 0;
  }

  private gainOf(f: Firm): number {
    const { cash, shares } = f.slot.account;
    return cash - f.cash0 - f.flow + (shares - f.shares0) * this.sim.exchange.lastPrice;
  }

  private equity(f: Firm): number {
    return f.slot.account.cash + f.slot.account.shares * this.sim.exchange.lastPrice;
  }

  private result(f: Firm): number {
    return (this.gainOf(f) - f.gain0) / Math.max(1, f.equity0);
  }

  private ranked(): Firm[] {
    return [...this.firms].sort((a, b) => this.result(b) - this.result(a) || a.id.localeCompare(b.id));
  }

  /** Перевод вне гонки (гонорар, откат): в результат торговли не входит. */
  moved(id: number, money: number): void {
    const f = this.firms.find((x) => x.slot.id === id);
    if (f) f.flow += money;
  }

  private next(): void {
    this.round++;
    this.endsAt = this.sim.now + ROUND_MS;
    for (const f of this.firms) {
      f.gain0 = this.gainOf(f);
      f.equity0 = this.equity(f);
    }
  }

  private pay(from: Firm, to: Firm, want: number): number {
    const money = Math.floor(Math.min(want, freeCash(from.slot.account)));
    if (!this.sim.exchange.transfer(from.slot.id, to.slot.id, money)) return 0;
    from.flow -= money;
    to.flow += money;
    return money;
  }

  second(): void {
    if (this.sim.now < this.endsAt) return;
    const alive = this.ranked().filter((f) => !f.slot.out);
    const best = alive[0];
    const worst = alive.at(-1);
    if (best && worst && best !== worst) {
      const gap = this.result(best) - this.result(worst);
      best.wins++;
      for (const f of alive) f.losses = f === worst ? f.losses + 1 : 0;
      // Чем больше отрыв, тем охотнее вкладчики переходят: от 2 до 8 процентов капитала.
      const start = worst.cash0 + worst.shares0 * this.sim.exchange.lastPrice;
      const spare = Math.max(0, this.equity(worst) - start * FLOOR);
      const money = this.pay(worst, best, Math.min(spare, this.equity(worst) * Math.min(0.08, 0.02 + gap * 4)));
      if (money > 0) this.out.push({ kind: 'flow', from: worst.id, to: best.id, money, best: this.result(best), worst: this.result(worst) });
      this.lead(best);
      this.models(best, worst);
    }
    this.next();
  }

  private lead(best: Firm): void {
    if (this.leader !== null && this.leader !== best.id) this.out.push({ kind: 'lead', who: best.id, past: this.leader });
    this.leader = best.id;
  }

  private models(best: Firm, worst: Firm): void {
    for (const f of this.firms) {
      if (f.copied === null || --f.lease > 0) continue;
      f.copied = null;
      this.watch.models[f.id] = modelOf(f.id);
      this.out.push({ kind: 'back', who: f.id });
    }
    // Копировать копию бессмысленно: перекупают только собственную модель победителя.
    if (worst.losses < LOSSES || worst.copied !== null || best.copied !== null) return;
    const money = this.pay(worst, best, this.equity(worst) * 0.02);
    if (money === 0) return;
    worst.copied = best.id;
    worst.lease = LEASE;
    worst.losses = 0;
    const model: OpenModel | null = modelOf(best.id);
    this.watch.models[worst.id] = model;
    this.out.push({ kind: 'poach', who: worst.id, from: best.id, money });
  }

  drain(): LeagueNews[] {
    const { out } = this;
    this.out = [];
    return out;
  }

  state(): LeagueState {
    return {
      round: this.round,
      left: Math.max(0, this.endsAt - this.sim.now),
      rows: this.ranked().map((f, i) => ({
        id: f.id,
        place: i + 1,
        equity: this.equity(f),
        round: this.result(f),
        gain: this.gainOf(f),
        flow: f.flow,
        wins: f.wins,
        copied: f.copied,
      })),
    };
  }
}
