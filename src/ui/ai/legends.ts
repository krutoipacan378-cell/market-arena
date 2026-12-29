import { CONTACTS, contact, type ContactId } from '../../sim/corp/cast';
import { clean, type Legend, type Legends } from '../../sim/corp/dark';
import { AiError, race, statusOf } from './client';
import { ai } from './config';

const of = (...roles: string[]): ContactId[] => CONTACTS.filter((c) => roles.includes(c.role)).map((c) => c.id);
/** Два запроса на всех: у бесплатных ключей считают именно запросы, и пять групп съедали минутный лимит. */
const CREWS: readonly (readonly ContactId[])[] = [[...of('whale', 'maker', 'fixer', 'trader'), ...of('client').slice(0, 3)], [...of('fund'), ...of('client').slice(3)]];
/** Через сколько подключать вторую модель и сколько ждать всего. */
const HEDGE_MS = 14_000;
const LIMIT_MS = 45_000;

/** Зёрна случайности: без них модель каждый раз сочиняет одно и то же. */
const TEMPERS = ['ледяной и вежливый', 'обидчивый', 'ироничный', 'церемонный', 'немногословный', 'сентиментальный', 'педант', 'игрок по натуре', 'параноик', 'барственный', 'весёлый циник', 'усталый от всего', 'набожный', 'тщеславный', 'робкий, но мстительный', 'прямой и сухой', 'философ', 'нервный'];
const SINS = ['подделка документов', 'предательство партнёра', 'тайный долг', 'чужое имя', 'украденная идея', 'взятка', 'спрятанный убыток', 'авария, которую замяли', 'двойная жизнь', 'азартные игры', 'донос на друга', 'поддельная благотворительность', 'сделка с врагом', 'обман родных', 'инсайд', 'подставной наследник', 'проданные клиенты', 'купленный суд'];
const deal = <T>(all: readonly T[], n: number): T[] => all.map((v) => ({ v, k: Math.random() })).sort((a, b) => a.k - b.k).slice(0, n).map((x) => x.v);

const FIELDS = ['about', 'bio', 'habits', 'mood', 'fears', 'press', 'nerve', 'kinNom', 'kinAcc', 'sin', 'headline'] as const;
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

Пиши телеграфно: важна скорость. Поля, все по-русски, без точки в конце:
- about: кто это и чем опасен, до 55 знаков, без имени.
- bio: прошлое и чего хочет, до 80 знаков.
- habits: повадки и манера речи, до 70 знаков. Это люди из высших финансов: говорят вежливо и сдержанно, без мата, ругани и болтовни. Разным делай не грубость, а манеру: сухость, иронию, паузы, точность. Грубить может только Исполнитель.
- mood: в каком состоянии сейчас, до 45 знаков, например «не спал двое суток, раздражён».
- fears: чего боится, до 50 знаков, с маленькой буквы.
- press: как его запугать, что действует, а что нет, до 70 знаков, с маленькой буквы.
- nerve: твёрдость от 0 до 1, у всех разная.
- kinNom: близкий взрослый человек, кто он и имя: «брат Рихард». kinAcc: то же в винительном: «брата Рихарда».
- sin: конкретная тайна, до 90 знаков, с маленькой буквы.
- headline: газетный заголовок о ней, до 65 знаков, с именем или фирмой.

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

const end = (v: unknown): string => `${String(v).trim().replace(/[.;,]+$/, '')}.`;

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
    const x = p && clean({ ...p, story: p.bio && p.habits ? `${end(p.bio)} Повадки: ${end(p.habits)}` : '', weak: p.fears && p.press ? `${end(p.fears)} Чем пугать: ${end(p.press)}` : '', kin: { nom: p.kinNom, acc: p.kinAcc } });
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

  /** Сколько человек уже готово и почему остальных ещё нет. */
  get ready(): number {
    return Object.keys(this.people).length;
  }
  fault = '';

  /** Придумать всех сразу. Сбой группы не повод ждать, пока босс кому-то напишет: пробуем снова сами. */
  start(): void {
    for (const crew of CREWS) void this.insist(crew);
  }

  private async insist(crew: readonly ContactId[]): Promise<void> {
    for (let i = 0; i < 5; i++) {
      let error: unknown = null;
      await this.invent(crew).catch((e: unknown) => (error = e));
      if (this.stop.signal.aborted || crew.every((id) => this.people[id])) return;
      this.fault = error instanceof AiError ? error.message : 'ИИ ответил невпопад.';
      this.onReady({});
      // С негодным ключом или пустым счётом повторять бесполезно.
      if ([401, 402, 403, 404].includes(statusOf(error))) return;
      await new Promise((done) => setTimeout(done, Math.max(3000 * (i + 1), Math.min(120_000, (error as { wait?: number } | null)?.wait ?? 0))));
      if (this.stop.signal.aborted) return;
    }
  }

  private invent(crew: readonly ContactId[]): Promise<void> {
    const going = this.jobs.get(crew);
    if (going) return going;
    const job = this.write(crew).finally(() => this.jobs.delete(crew));
    this.jobs.set(crew, job);
    return job;
  }

  private async write(crew: readonly ContactId[]): Promise<void> {
    const ids = crew.filter((id) => !this.people[id]);
    const c = ai.config;
    if (ids.length === 0 || !c) return;
    const raw = await race(c, { system: SYSTEM, user: ask(ids), schema: crewSchema(ids), max: 8000, timeout: LIMIT_MS, light: true }, HEDGE_MS, this.stop.signal);
    if (this.stop.signal.aborted) return;
    const got = read(ids, raw);
    Object.assign(this.people, got);
    if (this.ready === CONTACTS.length) this.fault = '';
    if (Object.keys(got).length > 0) this.onReady(got);
  }

  close(): void {
    this.stop.abort();
  }
}
