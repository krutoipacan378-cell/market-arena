/**
 * Счёт участника. Все величины — целые числа.
 * Деньги хранятся в минимальных единицах инструмента: цена (в тиках) × количество (в лотах).
 * Для живого рынка это центы. Для реплея — доли цента (см. Instrument).
 */
export interface Account {
  readonly id: number;
  cash: number;
  shares: number;
  /** Деньги, занятые заявками на покупку (вместе с возможной комиссией). */
  reservedCash: number;
  /** Акции, занятые заявками на продажу. */
  reservedShares: number;
  feesPaid: number;
  tradeCount: number;
  volume: number;
}

export function createAccount(id: number, cash: number, shares: number): Account {
  if (!Number.isSafeInteger(cash) || !Number.isSafeInteger(shares) || cash < 0 || shares < 0) {
    throw new Error(`Некорректный стартовый баланс: ${cash}/${shares}`);
  }
  return { id, cash, shares, reservedCash: 0, reservedShares: 0, feesPaid: 0, tradeCount: 0, volume: 0 };
}

export const freeCash = (a: Account): number => a.cash - a.reservedCash;
export const freeShares = (a: Account): number => a.shares - a.reservedShares;

/** Ставка в ppm: 100 ppm = 1 базисный пункт = 0,01 %. */
export const PPM = 1_000_000;

/** Комиссия округляется вниз, поэтому сумма комиссий по частям не превышает комиссию за целое. */
export const feeOf = (notional: number, ppm: number): number => {
  // Умножение по частям: notional × ppm может превысить 2^53.
  const whole = Math.floor(notional / PPM);
  const rest = notional - whole * PPM;
  return whole * ppm + Math.floor((rest * ppm) / PPM);
};

/** Сколько лотов по цене price можно купить на budget с учётом комиссии. */
export function maxAffordable(budget: number, price: number, ppm: number): number {
  if (budget <= 0 || price <= 0) return 0;
  let q = Math.floor(budget / (price * (1 + ppm / PPM)));
  while (q > 0 && price * q + feeOf(price * q, ppm) > budget) q--;
  while (price * (q + 1) + feeOf(price * (q + 1), ppm) <= budget) q++;
  return q;
}
