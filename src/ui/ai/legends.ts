import { CONTACTS, contact, type ContactId } from '../../sim/corp/cast';
import { clean, type Legend, type Legends } from '../../sim/corp/dark';
import { AiError, talk } from './client';
import { ai } from './config';

/** Людей придумывают тремя запросами: так первые киты готовы раньше, а сбой одного не губит остальных. */
const CREWS: readonly (readonly ContactId[])[] = [
  CONTACTS.filter((c) => c.role === 'whale' || c.role === 'maker' || c.role === 'fixer').map((c) => c.id),
  CONTACTS.filter((c) => c.role === 'fund').map((c) => c.id),
  CONTACTS.filter((c) => c.role === 'client').map((c) => c.id),
];

/** Зёрна случайности: без них модель каждый раз сочиняет одно и то же. */
const TEMPERS = ['ледяной и вежливый', 'вспыльчивый', 'язвительный', 'болтливый', 'немногословный', 'сентиментальный', 'педант', 'игрок по натуре', 'параноик', 'барственный', 'весёлый циник', 'усталый от всего', 'набожный', 'хвастливый', 'робкий, но мстительный', 'грубый и прямой', 'философ', 'нервный'];
const SINS = ['подделка документов', 'предательство партнёра', 'тайный долг', 'чужое имя', 'украденная идея', 'взятка', 'спрятанный убыток', 'авария, которую замяли', 'двойная жизнь', 'азартные игры', 'донос на друга', 'поддельная благотворительность', 'сделка с врагом', 'обман родных', 'инсайд', 'подставной наследник', 'проданные клиенты', 'купленный суд'];
const deal = <T>(all: readonly T[], n: number): T[] => all.map((v) => ({ v, k: Math.random() })).sort((a, b) => a.k - b.k).slice(0, n).map((x) => x.v);

const FIELDS = ['about', 'story', 'nerve', 'kinNom', 'kinAcc', 'sin', 'weak', 'headline'] as const;
const person = {
  type: 'object',
  properties: Object.fromEntries(FIELDS.map((f) => [f, { type: f === 'nerve' ? 'number' : 'string' }])),
  required: [...FIELDS],
  additionalProperties: false,
};
export const crewSchema = (ids: readonly ContactId[]): object => ({
  type: 'object',
  properties: Object.fromEntries(ids.map((id) => [id, person])),
  required: [...ids],
  additionalProperties: false,
});

const SYSTEM = `Ты сценарист жёсткой криминальной драмы про вымышленную биржу. Игрок в ней злодей: босс корпорации, которая тайно управляет акциями компании «Аврора». Ему нужны живые, непохожие друг на друга противники с настоящими слабостями.

Придумай каждому человеку из списка историю. Имя, фирму и ремесло не меняй. Всё выдумано: никаких настоящих людей, компаний и адресов.

Поля, все по-русски:
- about: одна строка до 90 знаков, кто это и чем опасен. Без имени.
- story: 3–5 предложений. Прошлое, чего хочет, кого из списка любит или ненавидит, как себя ведёт под угрозой. Обязательно манера речи: словечки, длина фраз, ругается ли.
- nerve: твёрдость от 0 до 1. Разная у разных людей.
- kinNom: близкий взрослый человек, кто он и имя, в именительном падеже: «брат Рихард».
- kinAcc: то же в винительном: «брата Рихарда».
- sin: тайна, которой он боится. Одно предложение с маленькой буквы, без точки, конкретное, со своими деталями.
- weak: слабое место, коротко, с маленькой буквы.
- headline: газетный заголовок об этой тайне, до 90 знаков, с названием фирмы или именем.

Тайны только деловые и житейские: деньги, ложь, предательство, самозванство. Без сексуального насилия и без детей. Избегай штампов, удивляй деталями.`;

const ask = (ids: readonly ContactId[]): string => {
  const tempers = deal(TEMPERS, ids.length);
  const sins = deal(SINS, ids.length);
  return ids
    .map((id, i) => {
      const c = contact(id);
      return `${id}: ${c.name}, ${c.firm}. ${c.about} Зерно характера: ${tempers[i]}. Зерно тайны: ${sins[i]}.`;
    })
    .join('\n');
};

/** Разобрать ответ. Возвращает только тех, кто придуман целиком. */
export function read(ids: readonly ContactId[], raw: string): Partial<Record<ContactId, Legend>> {
  const a = raw.indexOf('{');
  const b = raw.lastIndexOf('}');
  let all: Record<string, Record<string, unknown> | undefined> = {};
  try {
    all = JSON.parse(raw.slice(a, b + 1)) as typeof all;
  } catch {
    return {};
  }
  const out: Partial<Record<ContactId, Legend>> = {};
  for (const id of ids) {
    const p = all[id];
    const x = p && clean({ ...p, kin: { nom: p.kinNom, acc: p.kinAcc } });
    if (x) out[id] = x;
  }
  return out;
}

/** Истории людей на один рынок. Новый рынок, новые люди. */
export class Cast {
  readonly people: Partial<Record<ContactId, Legend>> = {};
  private readonly stop = new AbortController();
  private readonly jobs = new Map<readonly ContactId[], Promise<void>>();

  constructor(private readonly onReady: (people: Legends) => void) {}

  /** Дождаться истории этого человека; если её ещё не заказывали или был сбой, заказать. */
  async meet(id: ContactId): Promise<Legend> {
    const crew = CREWS.find((x) => x.includes(id)) as readonly ContactId[];
    if (!this.people[id]) await this.invent(crew);
    const x = this.people[id];
    if (!x) throw new AiError('ИИ не смог придумать этого человека.');
    return x;
  }

  /** Придумать всех, о ком ещё ничего не известно. */
  start(): void {
    // Ошибку покажет разговор: он спросит историю ещё раз.
    for (const crew of CREWS) void this.invent(crew).catch(() => undefined);
  }

  private invent(crew: readonly ContactId[]): Promise<void> {
    const going = this.jobs.get(crew);
    if (going) return going;
    const job = this.write(crew).finally(() => this.jobs.delete(crew));
    this.jobs.set(crew, job);
    return job;
  }

  private async write(crew: readonly ContactId[]): Promise<void> {
    for (let i = 0; i < 2; i++) {
      const ids = crew.filter((id) => !this.people[id]);
      const c = ai.config;
      if (ids.length === 0 || !c) return;
      const raw = await talk(c, { system: SYSTEM, user: ask(ids), schema: crewSchema(ids), max: 16_000, timeout: 120_000 }, this.stop.signal);
      const got = read(ids, raw);
      if (this.stop.signal.aborted) return;
      Object.assign(this.people, got);
      if (Object.keys(got).length > 0) this.onReady(got);
    }
  }

  close(): void {
    this.stop.abort();
  }
}
