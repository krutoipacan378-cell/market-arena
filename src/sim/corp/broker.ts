import type { Exchange } from '../../core/exchange';
import { freeShares } from '../../core/account';

/**
 * Брокер даёт акции в долг под шорт. Акции настоящие: они переходят со счёта брокера, продаются в стакан,
 * а потом их надо выкупить и вернуть. Поэтому в сумме на рынке ничего не появляется и не пропадает.
 */
export class Broker {
  private readonly debts = new Map<number, number>();

  constructor(
    private readonly exchange: Exchange,
    private readonly id: number,
  ) {}

  owed(who: number): number {
    return this.debts.get(who) ?? 0;
  }

  /** Своё минус занятое: меньше нуля, если участник в шорте. */
  net(who: number): number {
    return this.exchange.account(who).shares - this.owed(who);
  }

  /** Занять столько, чтобы свободных акций хватило на продажу qty. */
  borrow(who: number, qty: number): boolean {
    const lack = qty - freeShares(this.exchange.account(who));
    if (lack <= 0) return true;
    if (!this.exchange.lend(this.id, who, lack)) return false;
    this.debts.set(who, this.owed(who) + lack);
    return true;
  }

  /** Свободные акции сразу идут в счёт долга. */
  settle(who: number): void {
    const back = Math.min(this.owed(who), freeShares(this.exchange.account(who)));
    if (back > 0 && this.exchange.lend(who, this.id, back)) this.debts.set(who, this.owed(who) - back);
  }
}
