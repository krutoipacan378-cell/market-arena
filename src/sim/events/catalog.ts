/** Каталог событий режима «Бог». Как они работают, описано в engine.ts: только боты, заявки и правила биржи. */
export type EventCategory = 'economy' | 'market' | 'players' | 'tech' | 'absurd';

export const EVENT_CATEGORIES: Readonly<Record<EventCategory, string>> = {
  economy: 'Экономика',
  market: 'Рынок',
  players: 'Игроки',
  tech: 'Техника',
  absurd: 'Абсурд',
};

export type EventId =
  | 'rate-up'
  | 'rate-down'
  | 'inflation'
  | 'recession'
  | 'stimulus'
  | 'tax'
  | 'good-news'
  | 'bad-news'
  | 'crash'
  | 'flash-crash'
  | 'bubble'
  | 'drought'
  | 'panic'
  | 'whale-buy'
  | 'whale-sell'
  | 'pump-dump'
  | 'collusion'
  | 'bankruptcy'
  | 'newbies'
  | 'outage'
  | 'latency'
  | 'hackers'
  | 'halt'
  | 'narrow-band'
  | 'aliens'
  | 'meme'
  | 'prophet'
  | 'greed'
  | 'full-moon'
  | 'cat';

/** Во что событие окрашивает рынок: для цвета кнопки, метки и сцены. */
export type EventTone = 'bad' | 'good' | 'odd';

export interface EventSpec {
  readonly id: EventId;
  readonly category: EventCategory;
  readonly name: string;
  /** Что сделают боты или биржа, до 60 знаков. */
  readonly hint: string;
  readonly tone: EventTone;
  /** Сила по умолчанию, 0.1…1. */
  readonly power: number;
  /** Длительность по умолчанию и пределы, секунды рыночного времени. */
  readonly seconds: number;
  readonly range: readonly [number, number];
  /** Крупное событие: камера делает облёт, экран замечает. */
  readonly major?: boolean;
}

export const EVENTS: readonly EventSpec[] = [
  { id: 'rate-up', category: 'economy', name: 'Ставка вверх', hint: 'деньги дороже, фонды понемногу продают акции', tone: 'bad', power: 0.6, seconds: 60, range: [15, 180] },
  { id: 'rate-down', category: 'economy', name: 'Ставка вниз', hint: 'деньги дешевле, фонды понемногу покупают', tone: 'good', power: 0.6, seconds: 60, range: [15, 180] },
  { id: 'inflation', category: 'economy', name: 'Инфляция', hint: 'боты бегут из денег в акции, рынок нервный', tone: 'odd', power: 0.6, seconds: 90, range: [20, 240] },
  { id: 'recession', category: 'economy', name: 'Рецессия', hint: 'плохие новости одна за другой, все сокращают акции', tone: 'bad', power: 0.6, seconds: 120, range: [30, 300], major: true },
  { id: 'stimulus', category: 'economy', name: 'Госпрограмма', hint: 'большой фонд ровно скупает акции', tone: 'good', power: 0.6, seconds: 75, range: [20, 240] },
  { id: 'tax', category: 'economy', name: 'Налог на сделки', hint: 'комиссия взлетает, боты торгуют реже', tone: 'bad', power: 0.6, seconds: 60, range: [15, 240] },

  { id: 'good-news', category: 'market', name: 'Хорошая новость', hint: 'желающих купить становится больше', tone: 'good', power: 0.75, seconds: 20, range: [10, 60] },
  { id: 'bad-news', category: 'market', name: 'Плохая новость', hint: 'желающих продать становится больше', tone: 'bad', power: 0.75, seconds: 20, range: [10, 60] },
  { id: 'crash', category: 'market', name: 'Обвал', hint: 'фонды срочно продают, остальные пугаются', tone: 'bad', power: 0.7, seconds: 20, range: [10, 60], major: true },
  { id: 'flash-crash', category: 'market', name: 'Флеш-крэш', hint: 'алгоритм сошёл с ума, маркет-мейкеры ушли на секунды', tone: 'bad', power: 0.7, seconds: 12, range: [6, 30], major: true },
  { id: 'bubble', category: 'market', name: 'Пузырь', hint: 'все покупают, потому что растёт, а потом лопается', tone: 'good', power: 0.6, seconds: 90, range: [30, 240], major: true },
  { id: 'drought', category: 'market', name: 'Засуха ликвидности', hint: 'маркет-мейкеры снимают заявки, стакан пустеет', tone: 'bad', power: 0.7, seconds: 40, range: [10, 120] },
  { id: 'panic', category: 'market', name: 'Паника', hint: 'боты снимают заявки и бегут из акций', tone: 'bad', power: 0.7, seconds: 15, range: [8, 60] },

  { id: 'whale-buy', category: 'players', name: 'Кит покупает', hint: 'крупный игрок скупает пакет частями', tone: 'good', power: 0.7, seconds: 45, range: [10, 180] },
  { id: 'whale-sell', category: 'players', name: 'Кит продаёт', hint: 'крупный игрок распродаёт пакет частями', tone: 'bad', power: 0.7, seconds: 45, range: [10, 180] },
  { id: 'pump-dump', category: 'players', name: 'Памп и дамп', hint: 'группа разгоняет цену слухом и продаёт толпе', tone: 'odd', power: 0.7, seconds: 60, range: [25, 180], major: true },
  { id: 'collusion', category: 'players', name: 'Сговор', hint: 'маркет-мейкеры вместе раздвигают спред', tone: 'bad', power: 0.6, seconds: 60, range: [15, 240] },
  { id: 'bankruptcy', category: 'players', name: 'Банкротство фонда', hint: 'крупный фонд продаёт всё и закрывается', tone: 'bad', power: 0.8, seconds: 30, range: [10, 120], major: true },
  { id: 'newbies', category: 'players', name: 'Нашествие новичков', hint: 'зрители с деньгами выходят на рынок', tone: 'good', power: 0.7, seconds: 120, range: [30, 300] },

  { id: 'outage', category: 'tech', name: 'Сбой биржи', hint: 'часть заявок теряется по дороге', tone: 'bad', power: 0.6, seconds: 25, range: [5, 90] },
  { id: 'latency', category: 'tech', name: 'Задержка заявок', hint: 'приказы ботов доходят с опозданием', tone: 'bad', power: 0.6, seconds: 40, range: [10, 120] },
  { id: 'hackers', category: 'tech', name: 'Хакеры', hint: 'взломанные боты торгуют как попало', tone: 'bad', power: 0.6, seconds: 25, range: [8, 90], major: true },
  { id: 'halt', category: 'tech', name: 'Остановка торгов', hint: 'биржа закрыта, потом открывается снова', tone: 'odd', power: 0.6, seconds: 12, range: [4, 40], major: true },
  { id: 'narrow-band', category: 'tech', name: 'Узкий коридор', hint: 'сделки только рядом со средней ценой', tone: 'odd', power: 0.6, seconds: 45, range: [10, 180] },

  { id: 'aliens', category: 'absurd', name: 'Инопланетяне', hint: 'ботов похищают, вернувшись они скупают всё', tone: 'odd', power: 0.6, seconds: 40, range: [15, 120], major: true },
  { id: 'meme', category: 'absurd', name: 'Мем-мания', hint: 'толпа покупает из-за шутки в сети', tone: 'good', power: 0.7, seconds: 60, range: [20, 180] },
  { id: 'prophet', category: 'absurd', name: 'Бот-пророк', hint: 'случайный бот вещает, толпа ему верит', tone: 'odd', power: 0.7, seconds: 60, range: [20, 180] },
  { id: 'greed', category: 'absurd', name: 'Всеобщая жадность', hint: 'никто не продаёт, все хотят ещё', tone: 'good', power: 0.7, seconds: 45, range: [15, 180] },
  { id: 'full-moon', category: 'absurd', name: 'Полнолуние', hint: 'случайные трейдеры торгуют втрое чаще', tone: 'odd', power: 0.6, seconds: 60, range: [15, 180] },
  { id: 'cat', category: 'absurd', name: 'Кот на клавиатуре', hint: 'один фонд шлёт бессмысленные огромные заявки', tone: 'odd', power: 0.6, seconds: 20, range: [6, 60] },
];

const byId = new Map(EVENTS.map((e) => [e.id, e]));
export function eventSpec(id: EventId): EventSpec {
  const e = byId.get(id);
  if (!e) throw new Error(`Нет события ${id}`);
  return e;
}
