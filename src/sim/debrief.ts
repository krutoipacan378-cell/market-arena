import type { Side } from '../core/exchange';
import type { Bar } from '../core/market-data';
import type { EventId } from './events/catalog';
import type { GoalState } from './rounds';

/** Горизонт, на котором судим о сделке: ушла ли цена против игрока. */
export const MARKOUT_MS = 10_000;

export interface FillRecord {
  readonly id: number;
  readonly time: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  readonly fee: number;
  /** Середина рынка в начале шага, когда прошла сделка. */
  readonly mid: number;
  /** Сколько заявка игрока стояла до сделки, мс. */
  readonly quoteAge: number;
  /** Середина рынка в момент постановки этой заявки. */
  readonly quoteMid: number;
  readonly maker: boolean;
  readonly botId: number;
  readonly botName: string;
  readonly strategyId: string;
  readonly strategyName: string;
  readonly bar: number;
}

export interface DebriefTrade {
  readonly id: number;
  /** Время от старта раунда, мс. */
  readonly time: number;
  readonly side: Side;
  readonly price: number;
  readonly qty: number;
  readonly botName: string;
  readonly strategyId: string;
  /** Середина рынка через 10 секунд (или в конце раунда). */
  readonly later: number;
  /** Итог сделки по цене через 10 секунд, с комиссией. */
  readonly result: number;
  readonly why: string;
}

/** Прошлое раунда для повтора с перемоткой. Время от старта раунда, мс. */
export interface RoundReplay {
  readonly bars: readonly Bar[];
  /** Котировки игрока каждую секунду; null — заявки не было. */
  readonly quotes: readonly { readonly t: number; readonly bid: number | null; readonly ask: number | null }[];
  readonly news: readonly { readonly t: number; readonly headline: string; readonly sentiment: number }[];
  readonly events: readonly { readonly t: number; readonly id: EventId; readonly until: number }[];
}

export interface Debrief extends DebriefCore {
  /** Раунд доигран до конца. */
  readonly full: boolean;
  readonly durationMs: number;
  /** Наибольшее падение прибыли от её же вершины, центы ≥ 0. */
  readonly drawdown: number;
  readonly startShares: number;
  readonly endShares: number;
  /** Доходность игрока за раунд от капитала, доля. */
  readonly ret: number;
  readonly replay: RoundReplay;
  /** Карьера, босс, испытание дня. */
  readonly round?: {
    readonly id: string;
    readonly goals: readonly GoalState[];
    readonly passed: boolean;
    readonly boss?: { readonly name: string; readonly strategyId: string; readonly ret: number };
  };
}

export interface DebriefCore {
  readonly startEquity: number;
  readonly equity: number;
  /** Изменение всего счёта: result + hold. */
  readonly pnl: number;
  /** Заработано игрой: spread + inventory − fees. Цена стартовых акций сюда не входит. */
  readonly result: number;
  readonly spread: number;
  readonly inventory: number;
  readonly hold: number;
  readonly fees: number;
  readonly fillCount: number;
  readonly volume: number;
  readonly rank: number;
  readonly total: number;
  readonly best: readonly DebriefTrade[];
  readonly worst: readonly DebriefTrade[];
  /** Все сделки по порядку. */
  readonly deals: readonly DebriefTrade[];
  /** Доля прибыльных сделок, 0…1; 0, если сделок не было. */
  readonly winShare: number;
  readonly beatenBy: {
    readonly botId: number;
    readonly name: string;
    readonly strategyId: string;
    readonly strategyName: string;
    readonly trades: number;
    readonly loss: number;
    readonly why: string;
  } | null;
  readonly advice: string;
  /** Заработано игрой (result) по секундам и сделки для графика. */
  readonly curve: readonly { readonly t: number; readonly pnl: number; readonly price: number; readonly shares: number }[];
  readonly marks: readonly { readonly t: number; readonly side: Side; readonly price: number }[];
  /** Доля раунда, когда в стакане стояли обе заявки. */
  readonly uptime: number;
}

export interface DebriefInput {
  readonly t0: number;
  readonly end: number;
  readonly fills: readonly FillRecord[];
  /** Середина рынка на каждом шаге: mids[k] — на момент t0 + k × tickMs. */
  readonly mids: readonly number[];
  readonly tickMs: number;
  readonly news: readonly { readonly time: number; readonly sentiment: number; readonly headline: string }[];
  readonly totals: Pick<Debrief, 'startEquity' | 'equity' | 'pnl' | 'result' | 'spread' | 'inventory' | 'hold' | 'fees'>;
  /** Переоценка лишних акций (запас выше стартового) и недостающих (ниже). В сумме — inventory. */
  readonly surplus: number;
  readonly shortage: number;
  /** Самый сложный уровень: советовать сложнее нечего. */
  readonly hardest: boolean;
  readonly curve: Debrief['curve'];
  readonly uptime: number;
  readonly rank: number;
  readonly total: number;
}

const money = (cents: number): string => {
  const s = (Math.abs(cents) / 100).toFixed(2).replace('.', ',');
  return `${s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} $`;
};
const price = (ticks: number): string => (ticks / 100).toFixed(2).replace('.', ',');
const secs = (ms: number): string => `${(ms / 1000).toFixed(1).replace('.', ',')} с`;

export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  if (b > 1 && b < 5) return few;
  return many;
}

type Cause = 'exit' | 'news' | 'stale' | 'run' | 'drift';

interface Judged {
  readonly fill: FillRecord;
  readonly later: number;
  readonly result: number;
  readonly cause: Cause;
  readonly why: string;
}

/** Разбор только по фактическим сделкам раунда. */
export function buildDebrief(x: DebriefInput): DebriefCore {
  const midAt = (t: number): number => {
    const k = Math.round((Math.min(t, x.end) - x.t0) / x.tickMs);
    return x.mids[Math.max(0, Math.min(x.mids.length - 1, k))] ?? 0;
  };

  const judge = (f: FillRecord, i: number): Judged => {
    const later = midAt(f.time + MARKOUT_MS);
    const dir = f.side === 'buy' ? 1 : -1;
    const result = dir * (later - f.price) * f.qty - f.fee;
    const did = f.side === 'buy' ? 'купил' : 'продал';
    const move = `Через ${f.time + MARKOUT_MS > x.end ? 'несколько секунд, к концу раунда,' : '10 с'} рынок стоял на ${price(later)}`;
    if (result >= 0) {
      return {
        fill: f,
        later,
        result,
        cause: 'drift',
        why: `Ты ${did} по ${price(f.price)}, когда середина рынка была ${price(f.mid)}. ${move}.`,
      };
    }
    if (!f.maker) {
      return {
        fill: f,
        later,
        result,
        cause: 'exit',
        why: `Ты выровнял запас по рынку: ${did} по ${price(f.price)} при середине ${price(f.mid)}. Срочность стоит спреда и повышенной комиссии. ${move}.`,
      };
    }
    // Новость против заявки игрока незадолго до сделки.
    const hit = x.news.filter(
      (n) => n.time <= f.time && f.time - n.time <= 8000 && Math.sign(n.sentiment) === -dir && n.time >= f.time - f.quoteAge,
    );
    const n = hit.at(-1);
    if (n) {
      return {
        fill: f,
        later,
        result,
        cause: 'news',
        why: `За ${secs(f.time - n.time)} до сделки вышла новость «${n.headline}», а твоя заявка стояла по старой цене. ${move}.`,
      };
    }
    const shift = dir * (f.quoteMid - f.mid);
    if (f.quoteAge > 3000 && shift > Math.abs(f.quoteMid) * 0.0004) {
      return {
        fill: f,
        later,
        result,
        cause: 'stale',
        why: `Заявка простояла ${secs(f.quoteAge)}. За это время середина рынка ушла с ${price(f.quoteMid)} на ${price(f.mid)}, а ты остался на ${price(f.price)}. ${move}.`,
      };
    }
    let same = 0;
    for (let j = i; j >= 0; j--) {
      const g = x.fills[j] as FillRecord;
      if (!g.maker || g.side !== f.side || f.time - g.time > 30_000) break;
      same++;
    }
    if (same >= 3) {
      return {
        fill: f,
        later,
        result,
        cause: 'run',
        why: `Это была ${same}-я ${f.side === 'buy' ? 'покупка' : 'продажа'} подряд за полминуты: рынок шёл в одну сторону, а ты продолжал ${f.side === 'buy' ? 'покупать' : 'продавать'}. ${move}.`,
      };
    }
    return {
      fill: f,
      later,
      result,
      cause: 'drift',
      why: `Ты ${did} по ${price(f.price)}, и цена сразу пошла против тебя. ${move}.`,
    };
  };

  const judged = x.fills.map(judge);
  const toTrade = (j: Judged): DebriefTrade => ({
    id: j.fill.id,
    time: j.fill.time - x.t0,
    side: j.fill.side,
    price: j.fill.price,
    qty: j.fill.qty,
    botName: j.fill.botName,
    strategyId: j.fill.strategyId,
    later: j.later,
    result: j.result,
    why: j.why,
  });
  const sorted = [...judged].sort((a, b) => b.result - a.result || a.fill.id - b.fill.id);
  const best = sorted.filter((j) => j.result > 0).slice(0, 3);
  const worst = sorted
    .filter((j) => j.result < 0)
    .reverse()
    .slice(0, 3);

  // Кто из ботов заработал на игроке больше всех.
  const perBot = new Map<number, Judged[]>();
  for (const j of judged) {
    const list = perBot.get(j.fill.botId);
    if (list) list.push(j);
    else perBot.set(j.fill.botId, [j]);
  }
  let beatenBy: Debrief['beatenBy'] = null;
  for (const list of perBot.values()) {
    const loss = list.reduce((s, j) => s + j.result, 0);
    if (loss >= 0 || (beatenBy && loss >= beatenBy.loss)) continue;
    const top = [...list].sort((a, b) => a.result - b.result)[0] as Judged;
    const f = top.fill;
    const n = list.length;
    beatenBy = {
      botId: f.botId,
      name: f.botName,
      strategyId: f.strategyId,
      strategyName: f.strategyName,
      trades: n,
      loss,
      why: `${n} ${plural(n, 'сделка', 'сделки', 'сделок')} с тобой, твой минус ${money(loss)}. Самая дорогая: ${top.why}`,
    };
  }

  return {
    ...x.totals,
    fillCount: x.fills.length,
    volume: x.fills.reduce((s, f) => s + f.qty, 0),
    rank: x.rank,
    total: x.total,
    best: best.map(toTrade),
    worst: worst.map(toTrade),
    deals: judged.map(toTrade),
    winShare: judged.length > 0 ? judged.filter((j) => j.result > 0).length / judged.length : 0,
    beatenBy,
    advice: advise(x, judged),
    curve: x.curve,
    marks: x.fills.map((f) => ({ t: f.time - x.t0, side: f.side, price: f.price })),
    uptime: x.uptime,
  };
}

/** Причина названа главной, только если она объясняет хотя бы такую долю убытка. */
const MAJOR = 0.25;

/** Один совет: про самую дорогую ошибку раунда. */
function advise(x: DebriefInput, judged: readonly Judged[]): string {
  if (judged.length === 0) {
    return x.uptime < 0.2
      ? 'Ты почти не держал заявки в стакане. Выставь обе цены и включи следование за рынком: без заявок маркет-мейкер не зарабатывает.'
      : 'Ни одной сделки: твои цены стояли слишком далеко. Подвинь обе ближе к середине рынка.';
  }
  const { spread, fees, result } = x.totals;
  const lossBy = (c: Cause): number => -judged.reduce((s, j) => s + (j.cause === c && j.result < 0 ? j.result : 0), 0);
  const volume = x.fills.reduce((s, f) => s + f.qty, 0);
  const news = lossBy('news');
  const stale = lossBy('stale');
  const exit = lossBy('exit');
  const thin = fees - Math.max(0, spread);
  const options = [
    {
      cost: -x.surplus,
      text: `Ты держал лишние акции, пока цена падала, и потерял на этом ${money(x.surplus)}. Когда запас растёт, опусти обе цены: покупать станешь реже, продавать чаще.`,
    },
    {
      cost: -x.shortage,
      text: `Акций у тебя было меньше, чем на старте, пока цена росла, и ты упустил ${money(x.shortage)}. Когда запас тает, подними обе цены: продавать станешь реже, покупать чаще.`,
    },
    {
      cost: news,
      text: `Сделки сразу после новостей стоили тебе ${money(news)}. Увидел новость, сразу снимай заявки, подожди 5–10 секунд и выставь заново от новой цены.`,
    },
    {
      cost: stale,
      text: `Устаревшие заявки стоили тебе ${money(stale)}. Переставляй цены чаще или включи следование за рынком.`,
    },
    {
      cost: exit,
      text: `Срочное выравнивание запаса стоило тебе ${money(exit)}. Чаще сдвигай обе цены в нужную сторону: тогда запас вернётся к старту сам и без лишней комиссии.`,
    },
    {
      cost: thin,
      text: `Спред принёс ${spread < 0 ? 'минус ' : ''}${money(spread)}, а комиссия забрала ${money(fees)}. Поставь цены шире, чтобы каждая сделка окупала комиссию.`,
    },
  ].sort((a, b) => b.cost - a.cost);
  const top = options[0] as (typeof options)[number];

  if (result < 0) {
    if (top.cost >= -result * MAJOR) return top.text;
    return 'Цена чаще шла против тебя сразу после сделок. Поставь обе цены дальше от середины рынка: сделок станет меньше, но каждая выгоднее.';
  }
  // Раунд в плюсе: ругаем, только если ошибка съела больше, чем заработано.
  if (top.cost > result) return `Ты в плюсе, но мог взять больше. ${top.text}`;
  if (x.uptime < 0.6) {
    return `Обе заявки стояли в стакане только ${Math.round(x.uptime * 100)} % времени. Держи их дольше: сделок станет больше.`;
  }
  const next = x.hardest ? 'Попробуй больший объём.' : 'Попробуй больший объём или уровень сложнее.';
  return `Хороший раунд: ты заработал ${money(result)}, около ${money(result / Math.max(1, volume))} с каждой акции. ${next}`;
}
