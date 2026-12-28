import { look } from '../ui/theme';

/** Кто заплатил, глагол по числу и роду, кому. Нужны падежи, поэтому таблица, а не склейка. */
interface Forms {
  readonly who: string;
  readonly verb: 'заплатил' | 'заплатила' | 'заплатили';
  readonly whom: string;
}
const many = (who: string, whom: string): Forms => ({ who, verb: 'заплатили', whom });

const FORMS: Readonly<Record<string, Forms>> = {
  maker: many('Маркет-мейкеры', 'маркет-мейкерам'),
  grid: many('Сеточники', 'сеточникам'),
  scalper: many('Скальперы', 'скальперам'),
  momentum: many('Моментумы', 'моментумам'),
  breakout: many('Пробойщики', 'пробойщикам'),
  trend: many('Трендовики', 'трендовикам'),
  herd: { who: 'Толпа', verb: 'заплатила', whom: 'толпе' },
  reversion: many('Возвратчики к среднему', 'возвратчикам к среднему'),
  contrarian: many('Контрарианцы', 'контрарианцам'),
  value: many('Стоимостные инвесторы', 'стоимостным инвесторам'),
  accumulator: many('Накопители', 'накопителям'),
  rebalancer: many('Ребалансировщики', 'ребалансировщикам'),
  whale: many('Киты', 'китам'),
  news: many('Новостные трейдеры', 'новостным трейдерам'),
  sniper: many('Снайперы котировок', 'снайперам котировок'),
  bookreader: many('Читатели стакана', 'читателям стакана'),
  tape: many('Читатели ленты', 'читателям ленты'),
  panic: many('Паникёры', 'паникёрам'),
  martingale: many('Мартингейлы', 'мартингейлам'),
  noise: many('Случайные трейдеры', 'случайным трейдерам'),
  newbie: many('Новички', 'новичкам'),
  'quant-book': { who: 'Kestrel Point', verb: 'заплатила', whom: 'Kestrel Point' },
  'quant-flow': { who: 'Volta Row', verb: 'заплатила', whom: 'Volta Row' },
  'quant-revert': { who: 'Halcyon Loop', verb: 'заплатила', whom: 'Halcyon Loop' },
  'quant-trend': { who: 'Arrow Pike', verb: 'заплатила', whom: 'Arrow Pike' },
  'quant-mix': { who: 'Nine Quorum', verb: 'заплатила', whom: 'Nine Quorum' },
  player: { who: 'Ты', verb: 'заплатил', whom: 'тебе' },
};

/** «Толпа заплатила маркет-мейкерам 12 300 $ за минуту». Внутри стратегии: «Киты заплатили друг другу…» */
export function paidSentence(from: string, to: string, money: string): string {
  const a = FORMS[from];
  const b = FORMS[to];
  if (from === 'player' && b) return `Твоя заявка принесла ${b.whom} ${money} за минуту`;
  if (!a || !b) return `От «${look(from).name}» к «${look(to).name}» прошло ${money} за минуту`;
  if (from === to) return from === 'herd' ? `Внутри толпы прошло ${money} за минуту` : `${a.who} заплатили друг другу ${money} за минуту`;
  return `${a.who} ${a.verb} ${b.whom} ${money} за минуту`;
}
export const hasForms = (id: string): boolean => id in FORMS;
