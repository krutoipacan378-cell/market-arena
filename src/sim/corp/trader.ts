import { freeCash, maxAffordable } from '../../core/account';
import type { Side } from '../../core/exchange';
import { stock, usd } from '../../core/money';
import type { Simulation } from '../simulation';
import type { Broker } from './broker';
import { CUT, type Deal, MAX_CUT } from './wish';

/** wait: ждёт цену входа, open: набирает, hold: ждёт цену выхода, close: выходит по рынку. */
export type DealStage = 'wait' | 'open' | 'hold' | 'close';
export interface DealState {
  readonly id: number;
  readonly dir: 1 | -1;
  readonly entry: number | null;
  readonly exit: number;
  readonly money: number;
  readonly cut: number;
  readonly stage: DealStage;
  /** Акций на руках; в шорте меньше нуля. */
  readonly shares: number;
  /** Прибыль на эту секунду, центы. */
  readonly open: number;
}

interface Job extends Omit<DealState, 'shares' | 'open' | 'stage'> {
  readonly account: number;
  readonly qty: number;
  /** Сколько уже набрано. */
  got: number;
  /** Сколько казна доплатила на выкуп. */
  extra: number;
  phase: 'open' | 'hold' | 'close';
}

const SLOTS = 3;
/** Столько казны квант берёт в дело, если босс не назвал сумму. */
const USUAL = 0.2;
/** Заявка встаёт в стакан, когда цена подошла ближе этого. */
const NEAR = 0.02;
/** Залог шорта тает: ниже этого запаса брокер закрывает его сам. */
const MARGIN = 1.12;
const price = (c: number): string => `${(c / 100).toFixed(2).replace('.', ',')} $`;
const percent = (v: number): string => `${String(Math.round(v * 1000) / 10).replace('.', ',')} %`;

/** Что квант просит у корпорации. */
export interface Till {
  /** Сколько можно взять из казны. */
  purse(): number;
  take(account: number, money: number): boolean;
  /** Вернуть деньги в казну и отдать кванту его долю. */
  give(account: number, money: number, wage: number): void;
  say(text: string, tone: 'info' | 'good' | 'bad'): void;
}

/** Личный квант босса: ведёт сделки по его ценам на отдельных счетах, деньги на них из казны. */
export class Trader {
  private jobs: Job[] = [];
  private next = 1;
  private readonly accounts: readonly number[];

  constructor(
    private readonly sim: Simulation,
    private readonly broker: Broker,
    private readonly till: Till,
    first: number,
  ) {
    this.accounts = Array.from({ length: SLOTS }, (_, i) => first + i);
    for (const id of this.accounts) sim.join(id, 0, 0);
  }

  /** Возвращает отказ, если так торговать нельзя. */
  start(d: Deal): string | null {
    const { exchange } = this.sim;
    const last = exchange.lastPrice;
    const good = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
    if ((d.dir !== 1 && d.dir !== -1) || !good(d.exit) || (d.entry !== null && !good(d.entry))) return 'Нужны две цены: где войти и где выйти.';
    const account = this.accounts.find((a) => this.jobs.every((j) => j.account !== a));
    if (account === undefined) return `Больше ${SLOTS} сделок сразу он не ведёт. Закрой одну из них.`;
    if ((d.exit - (d.entry ?? last)) * d.dir <= 0) {
      return d.dir > 0
        ? `Лонг в убыток: купить по ${price(d.entry ?? last)} и продать по ${price(d.exit)}. Если нужен шорт, напиши «шорт по ${price(d.entry ?? last)}, откупи по ${price(d.exit)}».`
        : `Шорт в убыток: продать по ${price(d.entry ?? last)} и откупить по ${price(d.exit)}. Цена выкупа должна быть ниже.`;
    }
    const purse = this.till.purse();
    const money = Math.floor(d.money ?? purse * USUAL);
    if (!good(money)) return 'На какую сумму, непонятно.';
    if (money > purse) return `Нужно ${usd(money)}, а в казне свободно ${usd(Math.max(0, purse))}.`;
    const cut = Number.isFinite(d.cut) ? Math.min(MAX_CUT, Math.max(0, d.cut)) : CUT;
    const at = d.entry ?? this.rush(d.dir > 0 ? 'buy' : 'sell');
    const qty = d.dir > 0 ? maxAffordable(money, at, exchange.getFees().takerPpm) : Math.floor(money / at);
    if (qty < 1) return 'На такую сумму не купить и тысячи акций. Дай больше.';
    if (!this.till.take(account, money)) return 'Деньги из казны не прошли.';
    this.jobs.push({ id: this.next++, account, dir: d.dir, entry: d.entry, exit: d.exit, money, cut, qty, got: 0, extra: 0, phase: 'open' });
    const [into, out] = d.dir > 0 ? ['купить', 'продать'] : ['продать', 'откупить'];
    this.till.say(
      `Приказ принят, ${d.dir > 0 ? 'лонг' : 'шорт'}: ${into} ${d.entry === null ? 'по рынку' : `по ${price(d.entry)}`}, ${out} по ${price(d.exit)}. В деле ${usd(money)}, доля кванта ${percent(cut)} прибыли.`,
      'info',
    );
    return null;
  }

  /** Выйти по рынку из одной сделки или из всех. */
  quit(id: number | null): string | null {
    const list = this.jobs.filter((j) => (id === null || j.id === id) && j.phase !== 'close');
    if (list.length === 0) return 'Закрывать нечего: открытых сделок нет.';
    for (const j of list) j.phase = 'close';
    this.till.say(list.length > 1 ? 'Ты приказал закрыть все сделки.' : `Ты приказал закрыть ${(list[0] as Job).dir > 0 ? 'лонг' : 'шорт'}.`, 'info');
    return null;
  }

  second(): void {
    for (const j of [...this.jobs]) this.work(j);
  }

  /** Цена, по которой заявка точно найдёт встречную. */
  private rush(side: Side): number {
    const last = this.sim.exchange.lastPrice;
    return Math.max(1, side === 'buy' ? Math.ceil(last * 1.01) : Math.floor(last * 0.99));
  }

  private work(j: Job): void {
    const { exchange } = this.sim;
    const { account, dir } = j;
    // Заявка живёт секунду: потом остаток снимаем и ставим заново.
    exchange.cancelAll(account);
    this.broker.settle(account);
    const last = exchange.lastPrice;
    const pos = Math.abs(this.broker.net(account));
    if (j.phase === 'open') {
      j.got = pos;
      // Цена уже дошла до выхода, пока набирали: дальше только выходим.
      if (pos >= j.qty || (pos > 0 && (last - j.exit) * dir >= 0)) {
        j.phase = 'hold';
        this.till.say(`${dir > 0 ? 'Куплено' : 'Продано в шорт'} ${stock(pos)}. Теперь ждёт ${price(j.exit)}.`, 'info');
      }
    }
    if (dir < 0 && j.phase !== 'close' && pos > 0 && exchange.account(account).cash < pos * last * MARGIN) {
      j.phase = 'close';
      this.till.say('Цена ушла против шорта, залог почти кончился. Брокер закрывает позицию.', 'bad');
    }
    if (pos === 0 && j.phase !== 'open') return this.finish(j);

    const slice = Math.max(1, Math.ceil(j.qty / 10));
    if (j.phase === 'open') return this.place(j, dir > 0 ? 'buy' : 'sell', j.entry, Math.min(slice, j.qty - pos));
    const out: Side = dir > 0 ? 'sell' : 'buy';
    if (j.phase === 'hold') return this.place(j, out, j.exit, Math.min(slice, pos));
    // Залога не хватило на выкуп: разницу доплачивает казна.
    if (out === 'buy') {
      const lack = Math.ceil(pos * last * 1.02) - freeCash(exchange.account(account));
      const more = Math.min(lack, this.till.purse());
      if (more > 0 && this.till.take(account, more)) j.extra += more;
    }
    exchange.market(account, out, Math.min(slice, pos));
    this.broker.settle(account);
    if (this.broker.net(account) === 0) this.finish(j);
  }

  private place(j: Job, side: Side, at: number | null, qty: number): void {
    const { exchange } = this.sim;
    const last = exchange.lastPrice;
    const limit = at ?? this.rush(side);
    const away = side === 'buy' ? last / limit - 1 : limit / last - 1;
    if (away > NEAR || qty < 1 || exchange.halted) return;
    const lots = side === 'buy' ? Math.min(qty, this.afford(j.account, limit)) : qty;
    if (lots < 1 || (side === 'sell' && !this.broker.borrow(j.account, lots))) return;
    exchange.limit(j.account, side, limit, lots);
  }

  private afford(account: number, limit: number): number {
    const { exchange } = this.sim;
    return maxAffordable(freeCash(exchange.account(account)), limit, exchange.getFees().takerPpm);
  }

  private finish(j: Job): void {
    const { cash } = this.sim.exchange.account(j.account);
    this.jobs = this.jobs.filter((x) => x !== j);
    const made = cash - j.money - j.extra;
    const wage = made > 0 ? Math.floor(made * j.cut) : 0;
    this.till.give(j.account, cash - wage, wage);
    if (j.got === 0) return this.till.say(`Сделка снята до входа, ${usd(cash)} вернулись в казну.`, 'info');
    this.till.say(
      made > 0
        ? `${j.dir > 0 ? 'Лонг' : 'Шорт'} закрыт, прибыль ${usd(made)}. Кванту ${usd(wage)}, в казну вернулось ${usd(cash - wage)}.`
        : `${j.dir > 0 ? 'Лонг' : 'Шорт'} закрыт, убыток ${usd(-made)}. Квант ничего не получает, в казну вернулось ${usd(cash)}.`,
      made > 0 ? 'good' : 'bad',
    );
  }

  /** Сколько сейчас стоит всё, что в работе. */
  worth(): number {
    return this.jobs.reduce((s, j) => s + this.value(j), 0);
  }

  private value(j: Job): number {
    const { exchange } = this.sim;
    return exchange.account(j.account).cash + this.broker.net(j.account) * exchange.lastPrice;
  }

  state(): DealState[] {
    return this.jobs.map((j) => {
      const { id, dir, entry, exit, money, cut } = j;
      const shares = this.broker.net(j.account);
      return { id, dir, entry, exit, money, cut, shares, open: this.value(j) - money - j.extra, stage: j.phase === 'open' ? (shares === 0 ? 'wait' : 'open') : j.phase };
    });
  }
}
