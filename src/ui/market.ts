import type { ActiveEvent, Bar, FrameMsg, CorpState, InitMsg, LeaderRow, MailLine, NewsItem, PlayerFill, RosterItem, StrategyRow, TradeMsg } from '../worker/protocol';
import { Fmt } from './format';

const KEEP_BARS = 6000;
const KEEP_TAPE = 60;
const KEEP_NEWS = 3000;
export const BAR_MS = 1000;

/** Всё, что интерфейс знает о рынке: собирается из сообщений воркера. */
export class Market {
  init: InitMsg | null = null;
  frame: FrameMsg | null = null;
  fmt = new Fmt({ price: 100, qty: 1 });
  bars: Bar[] = [];
  /** Реплей: unix-время каждого бара из bars. */
  times: number[] = [];
  readonly names = new Map<number, { name: string; strategyId: string }>();
  /** Новые сделки, ещё не показанные в ленте (старые в начале). */
  tape: TradeMsg[] = [];
  leaders: readonly LeaderRow[] = [];
  strategies: readonly StrategyRow[] = [];
  /** Меняется вместе с таблицей лидеров. */
  boardVersion = 0;
  news: NewsItem[] = [];
  /** Все события режима «Бог» с начала рынка, старые в начале. */
  events: ActiveEvent[] = [];
  /** Переписка «Бога» с начала рынка, старые строки в начале. */
  mail: MailLine[] = [];
  /** Дела корпорации «Бога»: приходят не с каждым кадром, здесь последние. */
  corp: CorpState | null = null;
  fills: PlayerFill[] = [];
  startPrice = 0;

  begin(m: InitMsg): void {
    this.init = m;
    this.frame = null;
    this.fmt = new Fmt(m.scale);
    this.bars = m.bars.slice();
    this.times = m.times?.slice() ?? [];
    this.setRoster(m.roster);
    this.tape = [];
    this.leaders = [];
    this.strategies = [];
    this.boardVersion++;
    this.news = [];
    this.events = [];
    this.mail = [];
    this.corp = null;
    this.fills = [];
    this.startPrice = this.bars.at(-1)?.close ?? 0;
  }

  /** Боты сменили стратегию или имя: счета и место в списке прежние. */
  setRoster(roster: readonly RosterItem[]): void {
    this.names.clear();
    for (const r of roster) this.names.set(r.id, r);
    this.boardVersion++;
  }

  push(f: FrameMsg): void {
    this.frame = f;
    if (this.startPrice === 0) this.startPrice = f.last;
    if (f.closed.length > 0) {
      this.bars.push(...f.closed);
      if (f.closedTimes) this.times.push(...f.closedTimes);
      const extra = this.bars.length - KEEP_BARS;
      if (extra > 500) {
        this.bars.splice(0, extra);
        if (this.times.length > 0) this.times.splice(0, extra);
      }
    }
    if (f.trades.length > 0) this.tape = [...this.tape, ...f.trades].slice(-KEEP_TAPE);
    if (f.leaders) {
      this.leaders = f.leaders;
      this.boardVersion++;
    }
    if (f.strategies) this.strategies = f.strategies;
    if (f.news.length > 0) this.news = [...this.news, ...f.news].slice(-KEEP_NEWS);
    if (f.corp) this.corp = f.corp;
    if (f.mail && f.mail.length > 0) this.mail = [...this.mail, ...f.mail].slice(-1500);
    if (f.started.length > 0) this.events = [...this.events, ...f.started].slice(-400);
    const p = f.player;
    if (p && p.fillCount > this.fills.length) {
      const lastId = this.fills.at(-1)?.id ?? -1;
      for (let i = p.fills.length - 1; i >= 0; i--) {
        const fill = p.fills[i];
        if (fill && fill.id > lastId) this.fills.push(fill);
      }
    }
  }

  /** Сколько участников в таблице вместе с игроком. Зрители в ней не стоят. */
  get rivals(): number {
    return this.names.size - (this.frame?.dormant.length ?? 0) + 1;
  }

  get real(): boolean {
    return this.init?.real ?? false;
  }

  nameOf(id: number): string {
    return this.names.get(id)?.name ?? 'Ты';
  }

  strategyOf(id: number): string {
    return this.names.get(id)?.strategyId ?? 'player';
  }

  /** Насколько изменилась цена за ms после момента time (рыночное время). null — ещё рано или история уже забыта. */
  moveAfter(time: number, ms: number): number | null {
    const first = this.bars[0]?.i ?? 0;
    const from = this.bars[Math.floor(time / BAR_MS) - first];
    const to = this.bars[Math.floor((time + ms) / BAR_MS) - first];
    return from && to ? to.close / from.open - 1 : null;
  }

  /** Часы игры: рыночное время от старта, мс. */
  get elapsed(): number {
    return this.frame && this.init ? this.frame.now - this.init.t0 : 0;
  }
}
