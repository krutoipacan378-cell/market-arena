import type { DepthLevel, Side } from '../core/exchange';
import type { Bar } from '../core/market-data';
import type { NewsCategory, NewsItem, NewsKind } from '../bots/types';
import type { EventId } from '../sim/events/catalog';
import type { Scenario } from '../sim/events/scenarios';
import type { GodEvent } from '../sim/simulation';
import type { DirectiveKind } from '../sim/bot-desk';
import type { Debrief, RoundReplay } from '../sim/debrief';
import type { GoalState } from '../sim/rounds';
import type { DeskCommand, DeskReport, DeskState } from '../sim/desk/quant-desk';
import type { FundId, Lever } from '../bots/quant-watch';
import type { Backtest, BacktestSpec } from '../sim/desk/signals';
import type { QuantState } from '../sim/quant-funds';
import type { Bonds, ChatMsg } from '../sim/desk/whales';
import type { Press, PressStock } from '../sim/news/press';
import type { CorpCommand, CorpState, MailLine, ReplyCommand } from '../sim/corp/corp';
import type { EvolutionState } from '../sim/evolution';

export type { RoundReplay, GoalState };
export type { EventId, Scenario, NewsCategory, NewsKind };
export type { Bar, DepthLevel, Side, NewsItem, GodEvent, Debrief, EvolutionState };

export type { Backtest, BacktestSpec, FundId, Lever, QuantState, Bonds, ChatMsg, DeskCommand, DeskReport, DeskState };

export type { CorpCommand, CorpState, MailLine, ReplyCommand };

export type Mode = 'desk' | 'god' | 'player' | 'evolution' | 'replay';
export type Level = 'easy' | 'normal' | 'hard';
/** 0 — пауза. */
export type Speed = 0 | 1 | 5 | 20;

export const PLAYER_ID = 1000;

/** Описание файла истории: public/data/index.json — массив таких записей. */
export interface HistoryMeta {
  readonly file: string;
  readonly coin: string;
  readonly symbol: string;
  readonly episode: string;
  readonly title: string;
  readonly interval: '15m' | '1h' | '4h' | '1d';
  readonly from: string;
  readonly to: string;
  readonly candles: number;
  readonly gaps: number;
  readonly lotsPerCoin: number;
  readonly source: string;
  readonly downloaded: string;
}

export type ToWorker =
  | {
      readonly type: 'start';
      readonly mode: 'god';
      readonly seed: string;
      /** «Что если»: рядом идёт копия с тем же seed, но без событий. */
      readonly twin?: boolean;
      readonly scenario?: Scenario;
    }
  /** Рабочий день кванта. bonds — чем кончились прошлые дни с китами. */
  | { readonly type: 'start'; readonly mode: 'desk'; readonly seed: string; readonly bonds?: Bonds }
  | { readonly type: 'desk'; readonly cmd: DeskCommand }
  | { readonly type: 'start'; readonly mode: 'evolution'; readonly seed: string }
  | { readonly type: 'start'; readonly mode: 'player'; readonly seed: string; readonly level: Level; /** Карьера, босс или испытание дня: id из sim/rounds.ts. */ readonly round?: string }
  | { readonly type: 'start'; readonly mode: 'replay'; readonly seed: string; readonly url: string }
  | { readonly type: 'speed'; readonly value: Speed }
  | { readonly type: 'event'; readonly event: GodEvent }
  | { readonly type: 'climate'; readonly climate: Partial<Climate> }
  /** «Бог»: доли стратегий, веса ≥ 0. Боты меняют стратегию, счета остаются прежними. */
  | { readonly type: 'mix'; readonly mix: Readonly<Record<string, number>> }
  /** «Бог»: приказ корпорации — связи, заказы, своя сделка, лоббисты. */
  | { readonly type: 'corp'; readonly cmd: CorpCommand }
  /** «Бог»: новости и слова для событий пишет ИИ. on: false возвращает шаблоны. */
  | { readonly type: 'press'; readonly on: boolean; readonly press: Press }
  /** «Бог»: сила ставки квант-фонда и сломана ли его модель. */
  | { readonly type: 'quant'; readonly fund: FundId; readonly lever: Partial<Lever> }
  /** «Бог»: все квант-фонды разом распродают акции. */
  | { readonly type: 'quant-run' }
  /** «Бог»: проверка модели на записи этого рынка; ответ придёт сообщением backtest. */
  | { readonly type: 'quant-test'; readonly spec: BacktestSpec }
  /** Открыта ли 3D-лаборатория: от этого зависит, шлёт ли воркер FrameMsg.lab. */
  | { readonly type: 'lab'; readonly on: boolean }
  /** Комиссия taker в ppm (100 ppm = 0,01 %); maker всегда в 5 раз ниже. */
  | { readonly type: 'fee'; readonly takerPpm: number }
  /** Игрок: выставить обе котировки (цены в тиках, объём в лотах). Старые снимаются. */
  | { readonly type: 'quote'; readonly bid: number; readonly ask: number; readonly size: number }
  | { readonly type: 'quote-cancel' }
  /** Автоследование: держать заданные отступы от середины рынка. */
  | { readonly type: 'follow'; readonly on: boolean }
  /** Игрок: рыночной заявкой вернуть запас акций к стартовому. */
  | { readonly type: 'flatten' }
  /** Реплей: заявка игрока. qty в лотах; price в тиках только для лимитной. */
  | { readonly type: 'order'; readonly side: Side; readonly qty: number; readonly price?: number }
  | { readonly type: 'orders-cancel' }
  | { readonly type: 'select'; readonly id: number | null }
  /** Закончить раунд или реплей досрочно. */
  | { readonly type: 'finish' }
  | { readonly type: 'stop' };

export interface RosterItem {
  readonly id: number;
  readonly name: string;
  readonly strategyId: string;
}

/**
 * Единицы. Цена: тики, priceScale тиков = 1 $. Объём: лоты, qtyScale лотов = 1 акция или монета.
 * Деньги: priceScale × qtyScale единиц = 1 $. В симуляции qtyScale = 1, деньги — центы.
 */
export interface Scale {
  readonly price: number;
  readonly qty: number;
}

export interface InitMsg {
  readonly type: 'init';
  readonly mode: Mode;
  /** true — реальная история, false — симуляция. */
  readonly real: boolean;
  readonly seed: string;
  readonly scale: Scale;
  readonly roster: readonly RosterItem[];
  /** История до старта: бары прогрева. */
  readonly bars: readonly Bar[];
  /** Рыночное время старта, мс. Часы на экране = now − t0. */
  readonly t0: number;
  readonly takerPpm: number;
  readonly makerPpm: number;
  readonly level?: Level;
  /** Особый раунд: id из sim/rounds.ts. */
  readonly round?: string;
  readonly history?: HistoryMeta;
  /** Реплей: unix-время (с) уже показанных баров; дальше время приходит в кадрах (closedTimes). */
  readonly times?: readonly number[];
  readonly durationMs?: number;
  /** Идёт ли рядом копия рынка без событий. */
  readonly twin?: boolean;
  readonly scenario?: Scenario;
}

export interface TradeMsg {
  readonly id: number;
  readonly time: number;
  readonly price: number;
  readonly qty: number;
  readonly buyer: number;
  readonly seller: number;
  readonly taker: Side;
}

export interface LeaderRow {
  readonly id: number;
  readonly name: string;
  readonly strategyId: string;
  readonly equity: number;
  /** Доходность со старта, доля. */
  readonly ret: number;
}

export interface StrategyRow {
  readonly strategyId: string;
  readonly count: number;
  readonly avgRet: number;
}

export interface PlayerOrder {
  readonly id: number;
  readonly side: Side;
  readonly price: number;
  readonly remaining: number;
  readonly qty: number;
  /** Рыночное время постановки, мс. */
  readonly time: number;
}

export interface PlayerFill {
  readonly id: number;
  readonly time: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  readonly fee: number;
  readonly counterparty: string;
  /** Бар, в котором прошла сделка: для метки на графике. */
  readonly bar: number;
}

export interface PlayerState {
  readonly cash: number;
  readonly shares: number;
  readonly freeCash: number;
  readonly freeShares: number;
  readonly equity: number;
  readonly startEquity: number;
  readonly startShares: number;
  /** Изменение всего счёта. */
  readonly pnl: number;
  /** «Игрок»: заработано игрой = spread + inventory − fees; pnl = result + hold. В реплее равно pnl. */
  readonly result: number;
  readonly spread: number;
  readonly inventory: number;
  /** Переоценка стартового запаса («если бы ничего не делал»). */
  readonly hold: number;
  readonly fees: number;
  readonly exposure: number;
  /** Сколько потеряешь, если цена упадёт на 1 %. */
  readonly lossAt1pct: number;
  readonly orders: readonly PlayerOrder[];
  readonly follow: boolean;
  readonly followMs: number;
  readonly fillCount: number;
  readonly fills: readonly PlayerFill[];
  /** Место среди всех участников по доходности, 1 — лучший. */
  readonly rank: number;
}

export interface BotDetail {
  readonly id: number;
  readonly name: string;
  readonly strategyId: string;
  readonly cash: number;
  readonly shares: number;
  readonly equity: number;
  readonly startEquity: number;
  readonly avgCost: number;
  readonly tradeCount: number;
  readonly feesPaid: number;
  readonly state: 'normal' | 'dormant' | 'closed' | DirectiveKind;
  readonly params: readonly { readonly label: string; readonly value: number }[];
  readonly orders: readonly { readonly side: Side; readonly price: number; readonly qty: number }[];
  /** Последние сделки, новые первыми. */
  readonly fills: readonly {
    readonly time: number;
    readonly side: Side;
    readonly price: number;
    readonly qty: number;
    readonly maker: boolean;
  }[];
}

/** Событие, которое сейчас действует. */
export interface ActiveEvent {
  /** Номер запуска: одно событие можно запустить много раз. */
  readonly uid: number;
  readonly id: EventId;
  /** 0.1…1 */
  readonly power: number;
  /** Рыночное время, мс. */
  readonly startedAt: number;
  readonly until: number;
}

/** Погода рынка: считается по реальной волатильности, падению и росту. */
export interface Weather {
  readonly kind: 'calm' | 'tense' | 'storm' | 'euphoria';
  /** Насколько выражена, 0…1. */
  readonly level: number;
}

/** Настроение рынка, которым управляют ползунки «Бога». */
export interface Climate {
  /** 0…1, обычно 0. */
  readonly fear: number;
  readonly greed: number;
  /** Множитель объёма стоящих заявок, 0…2, обычно 1. */
  readonly liquidity: number;
  /** Сила приливов капитала: 0 — тишина, 1 — обычная, 3 — предел. */
  readonly volatility: number;
}

/** Снимок стакана: объём заявок в корзинах по step тиков, первая корзина начинается с цены lo. */
export interface BookRow {
  readonly time: number;
  readonly mid: number;
  readonly lo: number;
  readonly step: number;
  readonly bids: readonly number[];
  readonly asks: readonly number[];
}

export interface LabStrategy {
  readonly strategyId: string;
  readonly count: number;
  /** Средняя доходность со старта, доля. */
  readonly ret: number;
  /** Риск: стандартное отклонение доходности стратегии за 5 секунд, доля. */
  readonly risk: number;
  /** Сделок с открытия рынка. */
  readonly trades: number;
  /** Средний капитал, $. */
  readonly equity: number;
}

/** Данные 3D-лаборатории. Всё посчитано из настоящих сделок, счетов и заявок. */
export interface LabData {
  /** Новые снимки стакана, раз в секунду рынка. При открытии лаборатории приходит вся история (до 120). */
  readonly book: readonly BookRow[];
  /** Самые крупные пары ботов за последнюю минуту рынка: сколько денег прошло между ними, $. */
  readonly pairs: readonly { readonly a: number; readonly b: number; readonly money: number }[];
  /** Поток денег между стратегиями за последнюю минуту: flow[i * n + j] — сколько $ стратегия ids[i] заплатила стратегии ids[j] за акции. */
  readonly ids: readonly string[];
  readonly flow: readonly number[];
  readonly strategies: readonly LabStrategy[];
}

export interface FrameMsg {
  readonly type: 'frame';
  /** Рыночное время, мс. */
  readonly now: number;
  readonly speed: Speed;
  readonly last: number;
  readonly bid: number | null;
  readonly ask: number | null;
  readonly bids: readonly DepthLevel[];
  readonly asks: readonly DepthLevel[];
  /** Новые сделки с прошлого кадра (не больше 80 последних) и сколько их было всего. */
  readonly trades: readonly TradeMsg[];
  readonly tradeTotal: number;
  /** Бары, закрытые с прошлого кадра. */
  readonly closed: readonly Bar[];
  readonly current: Bar;
  /** По 3 числа на бота в порядке roster: капитал ($), доходность (доля), доля акций 0…1. */
  readonly bots: Float32Array;
  /** id ботов под действием события. */
  readonly alarmed: readonly number[];
  /** 0 — спокойно, 1 — обвал. */
  readonly stress: number;
  readonly weather: Weather;
  /** Действующие события. */
  readonly events: readonly ActiveEvent[];
  /** Начавшиеся с прошлого кадра. */
  readonly started: readonly ActiveEvent[];
  readonly climate: Climate;
  /** Торги остановлены. */
  readonly halted: boolean;
  /** Боты-банкроты: потеряли почти всё или закрыты событием. */
  readonly bankrupt: readonly number[];
  /** Зрители: счёт есть, но на рынок ещё не вышли. */
  readonly dormant: readonly number[];
  /** Приходит примерно 4 раза в секунду, пока открыта лаборатория ({type:'lab', on:true}). */
  readonly lab?: LabData;
  /** «Что если»: тот же рынок без событий. */
  readonly twin?: { readonly last: number; readonly closed: readonly Bar[]; readonly current: Bar };
  /** Раз в ~0,5 с; в остальных кадрах undefined. */
  readonly leaders?: readonly LeaderRow[];
  readonly strategies?: readonly StrategyRow[];
  readonly news: readonly NewsItem[];
  readonly takerPpm: number;
  readonly feesCollected: number;
  readonly player?: PlayerState;
  /** Особый раунд: условия и как они выполняются сейчас. Раз в ~0,5 с. */
  readonly goals?: readonly GoalState[];
  /** «Бог»: квант-фонды и их модели. Раз в ~0,5 с. */
  readonly quants?: QuantState;
  /** «Бог»: корпорация и гонка квант-фирм. Раз в ~0,5 с. */
  readonly corp?: CorpState;
  /** «Бог»: сколько новостей осталось в редакции. */
  readonly press?: PressStock;
  /** «Бог»: новые строки переписки с прошлого кадра. */
  readonly mail?: readonly MailLine[];
  /** Деск: книга, модели, роботы, киты. Приходит в каждом кадре режима. */
  readonly desk?: DeskState;
  /** Деск: новые сообщения с прошлого кадра. */
  readonly chat?: readonly ChatMsg[];
  readonly detail?: BotDetail;
  /** Реплей: 0…1. */
  readonly progress?: number;
  /** Реплей: unix-время (с) для каждого бара из closed. */
  readonly closedTimes?: readonly number[];
  readonly timeLeftMs?: number;
}

export interface ReplayResult {
  /** История пройдена до последней свечи. */
  readonly full: boolean;
  readonly startEquity: number;
  readonly equity: number;
  readonly ret: number;
  /** Доходность «купил на всё в начале и держал». */
  readonly holdRet: number;
  readonly rank: number;
  readonly total: number;
  readonly fees: number;
  readonly fillCount: number;
  readonly leaders: readonly LeaderRow[];
  readonly strategies: readonly StrategyRow[];
}

/** Конверты: run — номер запуска. Ответы прежнего запуска интерфейс отбрасывает. */
export interface Outgoing {
  readonly run: number;
  readonly msg: ToWorker;
}
export interface Incoming {
  readonly run: number;
  readonly msg: FromWorker;
}

export type FromWorker =
  | InitMsg
  | FrameMsg
  /** Боты сменили стратегию или имя. Порядок и число ботов прежние. */
  | { readonly type: 'roster'; readonly roster: readonly RosterItem[] }
  | { readonly type: 'notice'; readonly text: string; readonly tone: 'info' | 'bad' | 'good' }
  | { readonly type: 'evolution'; readonly state: EvolutionState }
  | { readonly type: 'debrief'; readonly debrief: Debrief }
  | { readonly type: 'desk-end'; readonly report: DeskReport }
  | { readonly type: 'backtest'; readonly result: Backtest }
  | { readonly type: 'replay-end'; readonly result: ReplayResult }
  | { readonly type: 'error'; readonly text: string };
