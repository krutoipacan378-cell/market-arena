import type { Debrief } from '../sim/debrief';
import { EVENTS } from '../sim/events/catalog';
import { BOSS_ROUNDS } from '../sim/rounds';
import type { Level } from '../worker/protocol';
import type { Saved } from './profile';

interface Context {
  /** Разбор только что законченного раунда; null вне раунда. */
  readonly d: Debrief | null;
  /** Свободная игра: выбранный рынок. */
  readonly level: Level | null;
  readonly saved: Readonly<Saved>;
}

export interface Achievement {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  test(c: Context): boolean;
}

/** Условие для раунда, доигранного до конца. */
const round = (id: string, name: string, about: string, ok: (d: Debrief, c: Context) => boolean): Achievement => ({
  id,
  name,
  about,
  test: (c) => c.d !== null && c.d.full && ok(c.d, c),
});
const life = (id: string, name: string, about: string, test: (s: Readonly<Saved>) => boolean): Achievement => ({ id, name, about, test: (c) => test(c.saved) });

const passed = (s: Readonly<Saved>, prefix: string): number => Object.entries(s.rounds).filter(([id, r]) => id.startsWith(prefix) && r.passed).length;
const hadEvent = (d: Debrief, id: string): boolean => d.replay.events.some((e) => e.id === id);

export const ACHIEVEMENTS: readonly Achievement[] = [
  round('first-deal', 'Первая сделка', 'Доиграй раунд хотя бы с одной сделкой', (d) => d.fillCount > 0),
  round('plus', 'В плюсе', 'Закончи раунд с прибылью от игры', (d) => d.result > 0),
  round('money-25', 'На обед', 'Заработай за раунд 25 $', (d) => d.result >= 2500),
  round('money-100', 'Сотня', 'Заработай за раунд 100 $', (d) => d.result >= 10_000),
  round('money-500', 'Крупная рыба', 'Заработай за раунд 500 $', (d) => d.result >= 50_000),
  round('deals-50', 'Конвейер', '50 сделок за раунд', (d) => d.fillCount >= 50),
  round('deals-150', 'Мясорубка', '150 сделок за раунд', (d) => d.fillCount >= 150),
  round('present', 'Всегда на месте', 'Держи обе заявки 95 % раунда', (d) => d.uptime >= 0.95),
  round('clean', 'Чистые руки', 'Закончи с тем же запасом акций, сделав 20 сделок', (d) => d.fillCount >= 20 && d.endShares === d.startShares),
  round('smooth', 'Ровная дорога', 'Прибыль, 15 сделок и просадка не больше 20 $', (d) => d.result > 0 && d.fillCount >= 15 && d.drawdown <= 2000),
  round('sharp', 'Меткий глаз', '65 % прибыльных сделок из 20 и больше', (d) => d.fillCount >= 20 && d.winShare >= 0.65),
  round('top-30', 'В первых рядах', 'Войди в лучшие 30', (d) => d.fillCount > 0 && d.rank <= 30),
  round('top-1', 'Лучший на бирже', 'Займи первое место', (d) => d.fillCount > 0 && d.rank === 1),
  round('storm', 'Морской волк', 'Закончи «Шторм» с прибылью', (d, c) => c.level === 'hard' && d.result > 0),
  round('crash', 'Устоял', 'Закончи с прибылью раунд, в котором был обвал', (d) => d.result > 0 && hadEvent(d, 'crash')),
  round('comeback', 'Камбэк', 'Просадка от 50 $, а в конце всё равно прибыль', (d) => d.result > 0 && d.drawdown >= 5000),
  life('streak-3', 'Серия', 'Три прибыльных раунда подряд', (s) => s.streak >= 3),
  life('rounds-10', 'Втянулся', 'Доиграй 10 раундов', (s) => s.played >= 10),
  life('career-1', 'Пропуск на биржу', 'Пройди первую ступень карьеры', (s) => passed(s, 'career-') >= 1),
  life('career-5', 'Свой человек', 'Пройди пять ступеней карьеры', (s) => passed(s, 'career-') >= 5),
  life('career-10', 'Глава фонда', 'Пройди всю карьеру', (s) => passed(s, 'career-') >= 10),
  life('boss-1', 'Охотник', 'Победи любого босса', (s) => passed(s, 'boss-') >= 1),
  life('boss-all', 'Гроза биржи', 'Победи всех пятерых боссов', (s) => passed(s, 'boss-') >= BOSS_ROUNDS.length),
  life('daily-1', 'План на день', 'Пройди испытание дня', (s) => passed(s, 'daily-') >= 1),
  life('daily-3', 'Режим', 'Пройди испытания трёх разных дней', (s) => passed(s, 'daily-') >= 3),
  life('god-1', 'Высшая сила', 'Запусти событие в режиме «Бог»', (s) => s.events.length >= 1),
  life('god-all', 'Всё сразу', 'Попробуй все события режима «Бог»', (s) => s.events.length >= EVENTS.length),
  life('director', 'Режиссёр', 'Запусти сценарий, который собрал сам', (s) => s.ownScenario),
  life('explorer', 'Исследователь', 'Открой шесть моделей в 3D-лаборатории', (s) => s.lab.length >= 6),
  life('hold', 'Лучше, чем держать', 'Обгони в реплее стратегию «купил и держал»', (s) => s.beatHold),
];
