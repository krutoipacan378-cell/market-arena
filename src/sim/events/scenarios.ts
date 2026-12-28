import type { EventId } from './catalog';

export interface ScenarioStep {
  /** Секунда от старта рынка. */
  readonly at: number;
  readonly event: EventId;
  readonly power: number;
  readonly seconds: number;
}

export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly steps: readonly ScenarioStep[];
}

const s = (at: number, event: EventId, power: number, seconds: number): ScenarioStep => ({ at, event, power, seconds });

/** Готовые сценарии. Свои игрок собирает в конструкторе. */
export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'black-monday',
    name: 'Чёрный понедельник',
    about: 'Плохая новость, рецессия, обвал и паника. В конце рынок спасает государство.',
    steps: [s(10, 'bad-news', 0.6, 20), s(30, 'recession', 0.6, 120), s(60, 'crash', 0.9, 25), s(75, 'panic', 0.8, 20), s(130, 'stimulus', 0.9, 90)],
  },
  {
    id: 'bubble-pop',
    name: 'Надули и лопнули',
    about: 'Дешёвые деньги, новички и мемы разгоняют цену, потом пузырь лопается.',
    steps: [s(10, 'rate-down', 0.7, 60), s(25, 'newbies', 0.9, 150), s(45, 'bubble', 0.8, 80), s(70, 'meme', 0.8, 50), s(140, 'bankruptcy', 0.8, 30)],
  },
  {
    id: 'dirty-game',
    name: 'Грязная игра',
    about: 'Сговор маркет-мейкеров, памп и дамп, а потом хакеры добивают доверие.',
    steps: [s(10, 'collusion', 0.7, 90), s(35, 'pump-dump', 0.9, 70), s(120, 'hackers', 0.8, 30), s(160, 'bankruptcy', 0.7, 30)],
  },
  {
    id: 'broken-exchange',
    name: 'Биржа сломалась',
    about: 'Заявки опаздывают, потом теряются, потом торги останавливают.',
    steps: [s(10, 'latency', 0.6, 40), s(40, 'outage', 0.8, 40), s(70, 'flash-crash', 0.8, 12), s(85, 'halt', 0.6, 15), s(110, 'good-news', 0.7, 20)],
  },
  {
    id: 'whale-war',
    name: 'Война китов',
    about: 'Один кит скупает, другой распродаёт, а стакан высыхает.',
    steps: [s(10, 'whale-buy', 0.9, 70), s(30, 'whale-sell', 0.9, 70), s(60, 'drought', 0.8, 40), s(110, 'whale-buy', 1, 60)],
  },
  {
    id: 'mad-day',
    name: 'Безумный день',
    about: 'Полнолуние, пророк, кот и инопланетяне. Объяснить это никто не сможет.',
    steps: [s(10, 'full-moon', 0.8, 150), s(25, 'prophet', 0.9, 60), s(70, 'cat', 0.9, 25), s(105, 'aliens', 0.9, 45), s(155, 'greed', 0.8, 40)],
  },
];
