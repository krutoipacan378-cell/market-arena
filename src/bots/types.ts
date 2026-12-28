import type { Rng } from '../core/rng';
import type { DepthLevel, Fees, PlaceResult, Side, LimitOptions } from '../core/exchange';
import type { Bar } from '../core/market-data';

export type { Side, DepthLevel, Fees, PlaceResult, LimitOptions, Bar };

export type NewsCategory =
  | 'report'
  | 'hack'
  | 'regulator'
  | 'rumor'
  | 'tweet'
  | 'analyst'
  | 'scandal'
  | 'economy'
  | 'market'
  | 'tech'
  | 'absurd';

/** fact — сообщение, rumor — непроверенное, denial — опровержение, confirm — подтверждение слуха. */
export type NewsKind = 'fact' | 'rumor' | 'denial' | 'confirm';

/** Публичная новость. Правда ли слух, до опровержения или подтверждения не знает никто. */
export interface NewsItem {
  readonly id: number;
  /** Рыночное время публикации, мс. */
  readonly time: number;
  /** −1 (очень плохо) … +1 (очень хорошо). */
  readonly sentiment: number;
  readonly headline: string;
  readonly category: NewsCategory;
  readonly kind: NewsKind;
  /** Вымышленный источник: агентство, блог, соцсеть. */
  readonly source: string;
  /** 1 — мелкая, 2 — заметная, 3 — срочная. */
  readonly importance: 1 | 2 | 3;
  /** Для denial и confirm: id новости, о которой речь. */
  readonly about?: number;
}

export interface PublicTrade {
  readonly time: number;
  readonly price: number;
  readonly qty: number;
  readonly taker: Side;
}

/**
 * Всё, что бот знает о рынке. Чужих счетов, имён и будущего здесь нет.
 * Цены — целые тики (в симуляции: центы). Бар — 1 секунда рынка (в реплее: 1 свеча).
 * Все окна n считаются в барах.
 */
export interface MarketView {
  /** Рыночное время, мс. */
  readonly now: number;
  readonly last: number;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
  /** Середина спреда; если стороны нет — лучшая известная цена. */
  readonly mid: number;
  /** Спред в долях от цены; null, если нет одной из сторон. */
  readonly spread: number | null;
  readonly fees: Readonly<Fees>;
  /** Число закрытых баров в истории. */
  readonly barCount: number;
  /** Новости, опубликованные за последние 2 минуты, новые в конце. */
  readonly news: readonly NewsItem[];

  /** До n последних закрытых баров, старые в начале. */
  bars(n: number): readonly Readonly<Bar>[];
  /** Простая средняя цен закрытия. */
  sma(n: number): number;
  /** Экспоненциальная средняя с периодом n. */
  ema(n: number): number;
  /** Стандартное отклонение цен закрытия, в тиках. */
  std(n: number): number;
  /** Волатильность: ст. отклонение доходности за 1 бар (доля, например 0.0005). Никогда не меньше 0.00005. */
  vol(n: number): number;
  /** Доходность за n баров: last / close[n назад] − 1. */
  ret(n: number): number;
  /** Максимум и минимум закрытых баров. */
  high(n: number): number;
  low(n: number): number;
  volume(n: number): number;
  /** Дисбаланс инициативы за n баров: (покупки − продажи) / всё, от −1 до 1. */
  flow(n: number): number;
  /** Лучшие уровни стакана. side = 'buy' — биды. */
  depth(side: Side, levels: number): readonly DepthLevel[];
  /** Дисбаланс стакана: (биды − аски) / всё, от −1 до 1. */
  imbalance(levels: number): number;
  /** До n последних сделок, новые в конце. Без имён участников. */
  trades(n: number): readonly PublicTrade[];
}

export interface OwnOrder {
  readonly id: number;
  readonly side: Side;
  readonly price: number;
  readonly remaining: number;
  readonly time: number;
}

/** Собственный счёт бота. */
export interface OwnAccount {
  readonly cash: number;
  readonly shares: number;
  readonly freeCash: number;
  readonly freeShares: number;
  /** Деньги + акции по последней цене. */
  readonly equity: number;
  readonly startEquity: number;
  /** Доля акций в капитале, 0…1. */
  readonly exposure: number;
  /** Средняя цена покупки имеющихся акций, тики. */
  readonly avgCost: number;
  readonly orders: readonly OwnOrder[];
}

export interface Fill {
  readonly time: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  /** true — исполнилась заявка бота, стоявшая в стакане. */
  readonly maker: boolean;
}

/**
 * Действия бота. Объёмы и цены можно передавать дробными: они округляются,
 * объём обрезается до того, что реально доступно на счёте. Если после обрезки
 * остаётся 0, ничего не происходит. Методы возвращают PlaceResult.
 */
export interface BotContext {
  readonly market: MarketView;
  readonly me: OwnAccount;
  readonly rng: Rng;
  buyLimit(price: number, qty: number, opts?: LimitOptions): PlaceResult;
  sellLimit(price: number, qty: number, opts?: LimitOptions): PlaceResult;
  buyMarket(qty: number): PlaceResult;
  sellMarket(qty: number): PlaceResult;
  cancel(orderId: number): boolean;
  /** Снять все свои заявки (или только одну сторону). */
  cancelAll(side?: Side): number;
  /** Количество лотов на долю своего капитала по текущей цене (минимум 1). */
  size(fractionOfEquity: number): number;
}

export type Params = Readonly<Record<string, number>>;

export interface ParamSpec {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly def: number;
  readonly int?: boolean;
}

export interface Bot {
  /** Вызывается, когда бот «просыпается». Новости смотреть в market.news. */
  think(ctx: BotContext): void;
  /** Сделка прошла. Вызывается прямо перед следующим think. */
  onFill?(fill: Fill, ctx: BotContext): void;
}

export interface StrategyDef {
  readonly id: string;
  /** Имя на русском, 1–2 слова. */
  readonly name: string;
  /** Цвет #rrggbb. */
  readonly color: string;
  /** Одна фраза простым языком. */
  readonly description: string;
  readonly params: Readonly<Record<string, ParamSpec>>;
  /** Капитал относительно среднего бота. */
  readonly capital: number;
  /** Доля капитала в акциях на старте, 0…1. */
  readonly startExposure: number;
  /** Пауза между think, мс рыночного времени [min, max]. */
  readonly thinkMs: readonly [number, number];
  /** Склонность поддаться общей панике, 0…1. */
  readonly panicProne: number;
  create(params: Params, rng: Rng): Bot;
}
