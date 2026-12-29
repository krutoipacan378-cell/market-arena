import type { FundId } from '../../bots/quant-watch';

/** Все люди, фирмы и компании вымышлены. */
export type WhaleContact = 'lange' | 'sun' | 'ross';
export type MakerContact = 'toros' | 'lattice';
export type ClientId = 'aurora' | 'orion' | 'northbridge' | 'blackmoor' | 'larsen' | 'vesper';
export type ContactId = FundId | WhaleContact | MakerContact | ClientId | StaffId;
/** Свои люди босса: Исполнитель и личный квант. */
export type StaffId = 'shade' | 'ace';
export type Role = 'fund' | 'whale' | 'maker' | 'client' | 'fixer' | 'trader';

export interface Contact {
  readonly id: ContactId;
  readonly role: Role;
  /** С кем говоришь. */
  readonly name: string;
  readonly firm: string;
  readonly about: string;
  readonly color: string;
}

export const CONTACTS: readonly Contact[] = [
  { id: 'quant-book', role: 'fund', name: 'Ида Нордин', firm: 'Kestrel Point', about: 'Квант-фирма. Модель читает стакан.', color: '#58c2d6' },
  { id: 'quant-flow', role: 'fund', name: 'Марк Тейн', firm: 'Volta Row', about: 'Квант-фирма. Модель идёт за потоком сделок.', color: '#8fa8ff' },
  { id: 'quant-revert', role: 'fund', name: 'Соня Арк', firm: 'Halcyon Loop', about: 'Квант-фирма. Модель ставит на возврат к среднему.', color: '#6fd3a0' },
  { id: 'quant-trend', role: 'fund', name: 'Лео Гант', firm: 'Arrow Pike', about: 'Квант-фирма. Модель едет за трендом.', color: '#f0a36b' },
  { id: 'quant-mix', role: 'fund', name: 'Рут Вэйл', firm: 'Nine Quorum', about: 'Квант-фирма. Держит все модели сразу.', color: '#e7d36a' },
  { id: 'lange', role: 'whale', name: 'Виктор Ланге', firm: 'Halberg Capital', about: 'Кит. Двигает цену своими деньгами.', color: '#c08bff' },
  { id: 'sun', role: 'whale', name: 'Мэй Сун', firm: 'Pacific Crane', about: 'Кит. Двигает цену своими деньгами.', color: '#4fc3c8' },
  { id: 'ross', role: 'whale', name: 'Дилан Росс', firm: 'Redwater', about: 'Кит. Двигает цену своими деньгами.', color: '#ff8f5a' },
  { id: 'toros', role: 'maker', name: 'Карим Торос', firm: 'Toros Markets', about: 'Маркет-мейкер. Держит половину стакана.', color: '#7fb2d9' },
  { id: 'lattice', role: 'maker', name: 'Ева Линд', firm: 'Lattice Quotes', about: 'Маркет-мейкер. Держит вторую половину стакана.', color: '#a9c4d6' },
  { id: 'aurora', role: 'client', name: 'Совет директоров', firm: 'Аврора', about: 'Компания, чьи акции здесь торгуются. Хочет, чтобы они росли.', color: '#e0b04a' },
  { id: 'orion', role: 'client', name: 'Штаб конкурента', firm: 'Концерн Орион', about: 'Конкурент Авроры. Мечтает увидеть её на дне.', color: '#d96a6a' },
  { id: 'northbridge', role: 'client', name: 'Отдел опционов', firm: 'Банк Нортбридж', about: 'Продал опционы на Аврору и боится резких движений.', color: '#8ea7c9' },
  { id: 'blackmoor', role: 'client', name: 'Семья Блэкмур', firm: 'Blackmoor Partners', about: 'Собирает пакет Авроры и хочет купить дешевле.', color: '#a58f7a' },
  { id: 'larsen', role: 'client', name: 'Брокер Ларсен', firm: 'Дом Ларсена', about: 'Живёт с оборота: чем больше сделок, тем лучше.', color: '#b7c26a' },
  { id: 'vesper', role: 'client', name: 'Тихий партнёр', firm: 'Vesper Group', about: 'Делает ставки на то, какая квант-фирма победит.', color: '#c78bb0' },
  { id: 'shade', role: 'fixer', name: 'Исполнитель', firm: 'твой человек', about: 'Правая рука и личный помощник. Находит людей, тайны и рычаги, говорит правду в лицо.', color: '#8c8f9a' },
  { id: 'ace', role: 'trader', name: 'Артур Вельт', firm: 'твой квант', about: 'Личный квант. Напиши, почём купить и почём продать, он исполнит за долю прибыли.', color: '#5fd0a8' },
];

const byId = new Map(CONTACTS.map((c) => [c.id, c]));
export function contact(id: ContactId): Contact {
  const c = byId.get(id);
  if (!c) throw new Error(`Нет собеседника ${id}`);
  return c;
}
export const isStaff = (id: unknown): id is StaffId => id === 'shade' || id === 'ace';
/** Все, кроме своих: те, на кого можно давить. */
export const RIVALS: readonly Contact[] = CONTACTS.filter((c) => !isStaff(c.id));
export const isContact = (id: unknown): id is ContactId => byId.has(id as ContactId);
export const CORP_NAME = 'Обсидиан';
