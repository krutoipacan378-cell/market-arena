import { isFund } from '../bots/quant-watch';
import { freeCash, freeShares } from '../core/account';
import type { Rng } from '../core/rng';
import { type BotSlot, QUOTERS } from './bot-desk';
import type { Simulation } from './simulation';

/** Какую долю капитала толпы в секунду несёт волна обычной силы. */
const PUSH = 0.0011;

/**
 * Приливы капитала: толпа волнами то заходит в акции, то выходит из них.
 * Цену никто не назначает: каждую секунду несколько ботов шлют рыночные заявки со своих счетов.
 */
export class Tides {
  /** 0 — волн нет, 1 — живой рынок, 3 — безумие. */
  power = 1;
  private side: 'buy' | 'sell' = 'buy';
  private force = 0;
  private until = 0;

  constructor(
    private readonly sim: Simulation,
    private readonly rng: Rng,
  ) {}

  /** Раз в секунду рынка. */
  second(): void {
    if (this.power <= 0 || this.sim.exchange.halted) return;
    const { exchange, now, desk, config } = this.sim;
    const price = exchange.lastPrice;
    const crowd = desk.slots.filter((s) => !s.out && !s.directive && !QUOTERS.has(s.def.id) && !isFund(s.def.id) && s.def.id !== 'whale');
    if (crowd.length === 0) return;
    let cash = 0;
    let held = 0;
    for (const { account } of crowd) {
      cash += account.cash;
      held += account.shares * price;
    }
    if (now >= this.until) this.turn(held / Math.max(1, cash + held), price / config.startPrice);
    let left = (cash + held) * PUSH * this.power * this.force * this.rng.range(0.4, 1.6);
    const able = (s: BotSlot): number => (this.side === 'sell' ? freeShares(s.account) : Math.floor((freeCash(s.account) * 0.98) / price));
    for (let i = 0; i < 6 && left > price; i++) {
      const s = this.rng.pick(crowd);
      const qty = Math.min(Math.ceil(left / price / 3), Math.floor(able(s) * 0.5));
      if (qty < 1) continue;
      exchange.market(s.id, this.side, qty);
      left -= qty * price;
    }
  }

  /** Новая волна. Чем больше у толпы акций и чем дальше цена ушла, тем вероятнее разворот. */
  private turn(exposure: number, away: number): void {
    const { rng } = this;
    const pull = (0.5 - exposure) * 1.2 - Math.log(away) * 0.25;
    this.side = rng.chance(Math.min(0.92, Math.max(0.08, 0.5 + pull))) ? 'buy' : 'sell';
    // Большинство волн слабые, а изредка приходит большая.
    this.force = rng.chance(0.2) ? 0 : Math.min(2.5, Math.exp(rng.gauss() * 0.7));
    this.until = this.sim.now + rng.range(6_000, 45_000);
  }
}
