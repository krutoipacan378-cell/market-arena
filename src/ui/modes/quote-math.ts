import type { FrameMsg, PlayerOrder } from '../../worker/protocol';

export interface Draft {
  bid: number;
  ask: number;
  size: number;
}

/** Лучшие цены рынка без заявок самого игрока. */
export function outsideBest(f: FrameMsg): { bid: number | null; ask: number | null } {
  const own = (side: 'buy' | 'sell', price: number): number =>
    (f.player?.orders ?? []).reduce((s: number, o: PlayerOrder) => s + (o.side === side && o.price === price ? o.remaining : 0), 0);
  return {
    bid: f.bids.find((l) => l.qty > own('buy', l.price))?.price ?? null,
    ask: f.asks.find((l) => l.qty > own('sell', l.price))?.price ?? null,
  };
}

/** Прибыль с пары «купил и продал» после комиссии за обе заявки. */
export const pairProfit = (q: Draft, makerPpm: number): number =>
  (q.ask - q.bid) * q.size - Math.floor((q.bid * q.size * makerPpm) / 1e6) - Math.floor((q.ask * q.size * makerPpm) / 1e6);

/** Разумные цены от рынка: у лучших цен, но не уже, чем нужно для прибыли. */
export function suggest(f: FrameMsg, makerPpm: number, size: number): Draft {
  const best = outsideBest(f);
  const bid0 = best.bid ?? f.last - 5;
  const ask0 = best.ask ?? f.last + 5;
  const min = Math.ceil((f.last * makerPpm * 2) / 1e6) + Math.max(2, Math.round(f.last * 0.0008));
  const short = Math.max(0, min - (ask0 - bid0));
  return { bid: bid0 - Math.floor(short / 2), ask: ask0 + Math.ceil(short / 2), size };
}

export interface Verdict {
  readonly tone: 'ok' | 'warn' | 'bad';
  readonly text: string;
}

/** Коротко: что не так с этими ценами. */
export function judge(q: Draft, f: FrameMsg, makerPpm: number): Verdict {
  if (q.bid >= q.ask) return { tone: 'bad', text: 'Покупка должна быть дешевле продажи.' };
  const m = outsideBest(f);
  if (m.ask !== null && q.bid >= m.ask) return { tone: 'warn', text: 'Покупка дороже рынка. Биржа её подвинет.' };
  if (m.bid !== null && q.ask <= m.bid) return { tone: 'warn', text: 'Продажа дешевле рынка. Биржа её подвинет.' };
  if (pairProfit(q, makerPpm) <= 0) return { tone: 'warn', text: 'Комиссия съест прибыль. Поставь цены шире.' };
  if (m.bid === null || m.ask === null) return { tone: 'warn', text: 'В стакане пусто с одной стороны. Осторожно.' };
  const farBid = m.bid - q.bid;
  const farAsk = q.ask - m.ask;
  const far = Math.max(6, (m.ask - m.bid) * 1.5);
  if (farBid > far && farAsk > far) return { tone: 'warn', text: 'Шире рынка: сделок будет мало.' };
  if (farBid > far) return { tone: 'warn', text: 'Покупка далеко от рынка: купишь редко.' };
  if (farAsk > far) return { tone: 'warn', text: 'Продажа далеко от рынка: продашь редко.' };
  if (farBid < 0 && farAsk < 0) return { tone: 'ok', text: 'Уже рынка: ты первый в очереди, но прибыль меньше.' };
  return { tone: 'ok', text: 'Цены рядом с рынком.' };
}
