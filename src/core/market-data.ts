import type { Side } from './exchange';

/** Бар: одна секунда рынка в симуляции или одна свеча в реплее. */
export interface Bar {
  /** Номер бара. */
  readonly i: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** Объём сделок по инициативе покупателей. */
  buyVolume: number;
}

export const BAR_MS = 1000;
const KEEP = 4000;

/** Публичная история. В симуляции строится только из сделок. */
export class MarketData {
  /** Закрытые бары, старые в начале. */
  readonly bars: Bar[] = [];
  current: Bar;
  /** Меняется при закрытии бара: ключ для кэшей. */
  version = 0;

  constructor(startPrice: number, firstIndex = 0) {
    this.current = MarketData.empty(firstIndex, startPrice);
  }

  private static empty(i: number, price: number): Bar {
    return { i, open: price, high: price, low: price, close: price, volume: 0, buyVolume: 0 };
  }

  trade(price: number, qty: number, taker: Side): void {
    const b = this.current;
    if (b.volume === 0) {
      b.open = b.high = b.low = price;
    } else {
      if (price > b.high) b.high = price;
      if (price < b.low) b.low = price;
    }
    b.close = price;
    b.volume += qty;
    if (taker === 'buy') b.buyVolume += qty;
  }

  /** Закрывает текущий бар и открывает следующий по последней цене сделки. */
  roll(): Bar {
    const done = this.current;
    this.push(done);
    this.current = MarketData.empty(done.i + 1, done.close);
    return done;
  }

  /** Реплей: добавить уже закрытую историческую свечу. */
  append(bar: Bar): void {
    this.push(bar);
    this.current = MarketData.empty(bar.i + 1, bar.close);
  }

  private push(bar: Bar): void {
    this.bars.push(bar);
    if (this.bars.length > KEEP + 500) this.bars.splice(0, 500);
    this.version++;
  }
}
