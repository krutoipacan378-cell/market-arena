import { defaultParams, strategy } from '../bots/registry';
import { Rng } from '../core/rng';
import type { BotSpec } from './bot-desk';
import type { ScenarioStep } from './events/scenarios';
import { plural } from './debrief';
import { LEVELS, type LevelSpec } from './mixes';

export type GoalMetric = 'result' | 'fills' | 'uptime' | 'drawdown' | 'stock' | 'rank' | 'boss';

/** Условие раунда. Деньги в центах, доли 0…1. */
export interface Goal {
  readonly metric: GoalMetric;
  /** more — не меньше target, less — не больше. */
  readonly better: 'more' | 'less';
  readonly target: number;
  readonly text: string;
}

export interface GoalState extends Goal {
  readonly value: number;
  readonly done: boolean;
}

export interface BossSpec {
  readonly strategyId: string;
  readonly bots: number;
  /** Капитал каждого относительно счёта игрока. */
  readonly wealth: number;
}

/** Особый раунд: карьера, босс или испытание дня. */
export interface RoundSpec extends LevelSpec {
  readonly id: string;
  readonly kind: 'career' | 'boss' | 'daily';
  /** Должность в карьере. */
  readonly role?: string;
  readonly durationMs: number;
  readonly events: readonly ScenarioStep[];
  readonly goals: readonly Goal[];
  readonly takerPpm?: number;
  readonly boss?: BossSpec;
  /** Один и тот же рынок у всех: seed задан, а не случаен. */
  readonly seed?: string;
}

const usd = (v: number): string => `${v.toLocaleString('ru-RU')} $`;
const earn = (v: number): Goal => ({ metric: 'result', better: 'more', target: v * 100, text: v > 0 ? `Заработай игрой не меньше ${usd(v)}` : 'Закончи не в минусе' });
const deals = (n: number): Goal => ({ metric: 'fills', better: 'more', target: n, text: `Соверши не меньше ${n} ${plural(n, 'сделки', 'сделок', 'сделок')}` });
const present = (p: number): Goal => ({ metric: 'uptime', better: 'more', target: p / 100, text: `Держи обе заявки в стакане ${p} % времени` });
const dip = (v: number): Goal => ({ metric: 'drawdown', better: 'less', target: v * 100, text: `Просадка не больше ${usd(v)}` });
const flat = (n: number): Goal => ({ metric: 'stock', better: 'less', target: n, text: `В конце запас отличается от стартового не больше чем на ${n} шт.` });
const place = (n: number): Goal => ({ metric: 'rank', better: 'less', target: n, text: `Войди в лучшие ${n}` });
const at = (sec: number, event: ScenarioStep['event'], power: number, seconds: number): ScenarioStep => ({ at: sec, event, power, seconds });

type Base = Pick<LevelSpec, 'mix' | 'newsEveryMs' | 'followMs'>;
const calm: Base = LEVELS.easy;
const usual: Base = LEVELS.normal;
const storm: Base = LEVELS.hard;

function career(n: number, role: string, name: string, hint: string, base: Base, minutes: number, goals: readonly Goal[], more: Partial<RoundSpec> = {}): RoundSpec {
  return {
    id: `career-${n}`,
    kind: 'career',
    role,
    name,
    hint,
    mix: base.mix,
    newsEveryMs: base.newsEveryMs,
    followMs: base.followMs,
    crashChance: 0,
    cash: 4_000_000,
    shares: 400,
    durationMs: minutes * 60_000,
    events: [],
    goals,
    ...more,
  };
}

export const CAREER: readonly RoundSpec[] = [
  career(1, 'Стажёр', 'Первые сделки', 'Поставь обе цены рядом с рынком и дождись сделок. Прибыль пока не важна.', calm, 2, [deals(8)]),
  career(2, 'Помощник трейдера', 'Всегда на месте', 'Маркет-мейкер полезен, пока его заявки стоят. Не снимай их надолго.', calm, 3, [present(70), deals(15)]),
  career(3, 'Младший трейдер', 'Первая прибыль', 'Спред должен окупать комиссию и ошибки.', calm, 3, [earn(10), deals(10)]),
  career(4, 'Трейдер', 'Сдай смену чистой', 'К концу раунда верни запас акций к тому, с чего начал.', usual, 4, [earn(10), flat(40)], { newsEveryMs: 80_000 }),
  career(5, 'Старший трейдер', 'Налог на спешку', 'Посреди раунда вводят налог на срочные сделки: рынок пустеет, спред растёт.', usual, 4, [earn(15), present(50)], {
    events: [at(60, 'tax', 0.6, 90)],
  }),
  career(6, 'Маркет-мейкер', 'Фабрика слухов', 'Слухи идут один за другим, часть из них ложь. Решай, когда убирать заявки.', usual, 5, [earn(10), dip(300)], {
    newsEveryMs: 24_000,
  }),
  career(7, 'Риск-менеджер', 'Пережить обвал', 'Обвал будет, но никто не скажет когда. Задача не разбогатеть, а уцелеть.', usual, 4, [dip(600), deals(12)], {
    events: [at(110, 'crash', 0.8, 25)],
  }),
  career(8, 'Управляющий', 'Нашествие новичков', 'Новички раздувают пузырь. Заработай на толпе и не останься с её акциями.', usual, 5, [earn(40), flat(80)], {
    events: [at(40, 'newbies', 1, 200), at(90, 'bubble', 0.4, 90)],
  }),
  career(9, 'Партнёр', 'Среди лучших', 'Снайперы, шторм новостей и сотни соперников. Обгони почти всех.', storm, 5, [place(120), present(35)]),
  career(10, 'Глава фонда', 'Идеальный шторм', 'Хакеры, банкротство, обвал. Фонд держится только на тебе.', storm, 5, [earn(50), dip(1500)], {
    events: [at(50, 'hackers', 0.6, 30), at(120, 'bankruptcy', 0.8, 30), at(190, 'crash', 0.5, 25)],
  }),
];

const versus: Goal = { metric: 'boss', better: 'more', target: 0, text: 'Заработай за раунд больше процентов, чем босс' };

function boss(strategyId: string, name: string, hint: string, bots: number, wealth: number, more: Partial<RoundSpec> = {}): RoundSpec {
  return {
    ...career(0, '', name, hint, usual, 4, [versus, earn(0), deals(12)], more),
    id: strategyId,
    kind: 'boss',
    boss: { strategyId, bots, wealth },
  };
}

export const BOSS_ROUNDS: readonly RoundSpec[] = [
  boss('boss-crowd', 'Толпа', 'Тридцать ботов бегут вместе. Продавай им на взлёте и покупай у них в панике.', 30, 0.6),
  boss('boss-whale', 'Кит', 'Гоняет цену волнами. Поймай ритм: он набирает тихо, а выходит громко.', 1, 6),
  boss('boss-manipulator', 'Манипулятор', 'Не верь стенам в стакане: он снимет их раньше, чем до них дойдёт цена.', 1, 2.5),
  boss('boss-scalper', 'Скальпер', 'Перехватывает твои сделки, стоя на цент ближе. Зато боится резких движений.', 1, 1),
  boss('boss-algo', 'Алгоритм', 'Переставляет цены пять раз в секунду и читает новости мгновенно. Последний босс.', 1, 1, { newsEveryMs: 40_000 }),
];

const MOODS: readonly { name: string; hint: string; events: readonly ScenarioStep['event'][] }[] = [
  { name: 'День жадности', hint: 'Все покупают, но надолго ли.', events: ['greed', 'meme', 'rate-down', 'bubble'] },
  { name: 'День страха', hint: 'Рынок ищет повод упасть.', events: ['panic', 'bad-news', 'rate-up', 'crash'] },
  { name: 'День сбоев', hint: 'Техника биржи сегодня подводит ботов.', events: ['latency', 'outage', 'hackers', 'flash-crash'] },
  { name: 'День китов', hint: 'Крупные игроки двигают цену.', events: ['whale-buy', 'whale-sell', 'pump-dump', 'stimulus'] },
  { name: 'День чудес', hint: 'Сегодня возможно всё.', events: ['aliens', 'prophet', 'full-moon', 'cat'] },
];

/** Испытание дня: рынок, события и цель зависят только от даты вида 2026-12-24. */
export function dailyRound(date: string): RoundSpec {
  const rng = new Rng(`daily:${date}`);
  const mood = rng.pick(MOODS);
  const events = rng.shuffle([...mood.events]).slice(0, 3);
  const base = rng.pick([calm, usual, usual, storm]);
  return {
    ...career(0, '', mood.name, mood.hint, base, 4, [earn(25), dip(1000)], {
      events: events.map((e, i) => at(30 + i * 65 + rng.int(0, 25), e, Math.round(rng.range(0.4, 0.8) * 10) / 10, rng.int(25, 45))),
      mix: { ...base.mix, herd: rng.int(14, 44), noise: rng.int(28, 60), momentum: rng.int(12, 36) },
    }),
    id: `daily-${date}`,
    kind: 'daily',
    seed: `daily:${date}`,
  };
}

/** Раунд по id: career-3, boss-whale, daily-2026-12-24. */
export function roundSpec(id: string): RoundSpec | undefined {
  const day = /^daily-(\d{4}-\d{2}-\d{2})$/.exec(id);
  if (day) return dailyRound(day[1] as string);
  return [...CAREER, ...BOSS_ROUNDS].find((r) => r.id === id);
}

export function bossPopulation(b: BossSpec): BotSpec[] {
  const params = defaultParams(strategy(b.strategyId));
  return Array.from({ length: b.bots }, () => ({ strategyId: b.strategyId, params, wealth: b.wealth }));
}

