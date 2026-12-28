import { contact } from '../../sim/corp/cast';
import type { Market } from '../market';
import { CREW, type Facts, live, type Phrase, type Speaker, type Story } from '../tv/script';
import { AiError, talk } from './client';
import type { AiConfig } from './config';
import { situation } from './prompt';

const who = Object.keys(CREW) as Speaker[];
const SCHEMA = {
  type: 'object',
  properties: {
    stories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          tone: { type: 'string', enum: ['up', 'down', 'flat'] },
          talk: { type: 'array', items: { type: 'object', properties: { who: { type: 'string', enum: who }, text: { type: 'string' } }, required: ['who', 'text'], additionalProperties: false } },
        },
        required: ['title', 'tone', 'talk'],
        additionalProperties: false,
      },
    },
  },
  required: ['stories'],
  additionalProperties: false,
};

const SYSTEM = `Ты пишешь прямой эфир делового телеканала «Аркадия 24» в игре про вымышленную биржу. Все люди, фирмы и страны выдуманы, настоящих не называй.

В студии:
- anchor: Анна Ветрова, ведущая. Собранная, острая на язык, задаёт неудобные вопросы.
- field: Олег Рябов, репортёр у здания биржи. Азартный, пересказывает, что творится вокруг и что шепчут трейдеры.
- macro: Инга Сотникова, аналитик рынка. Сухая, недоверчивая, любит спорить.
- quant: Павел Дрозд, следит за квант-фирмами. Болельщик, говорит о них как о скачках.

Напиши четыре коротких сюжета, в каждом 4–5 реплик. Реплика до 170 знаков, живая разговорная речь: перебивают, спорят, шутят, отвечают друг другу. Без штампов вроде «рынок лихорадит» и без «мы следим за развитием событий».
title: заголовок внизу экрана, до 60 знаков.

Строго про числа: эфир выходит чуть позже, поэтому цифр сам не пиши. Вместо них ставь метки, в них подставят то, что верно в момент реплики:
{price} цена акции с валютой; {minute} что цена сделала за минуту, например «выросла на 1,2 %»; {day} то же с открытия; {leader} квант-фирма, которая сейчас первая; {last} последняя. Пример: «Аврора стоит {price}, за минуту {minute}».
Говори только о том, что есть в обстановке. Чего не знаешь, о том спрашивай или спорь, но не выдумывай событий и сделок.`;

const NUMBER = /\d[\d\s\u00a0.,]*\s*(?:%|\$|процент|доллар|млн|млрд|тыс)/i;
const SHOT: Readonly<Record<Speaker, Phrase['shot']>> = { anchor: 'anchor', field: 'field', macro: 'panel', quant: 'panel' };

/** Разобрать сценарий. Реплика с выдуманным числом в эфир не идёт. */
export function readShow(raw: string, facts: Facts): Story[] {
  let o: { stories?: unknown };
  try {
    o = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as typeof o;
  } catch {
    return [];
  }
  const good = (s: unknown, max: number): s is string => typeof s === 'string' && s.trim().length > 3 && s.length <= max && !NUMBER.test(s) && live(s, facts) !== null;
  return (Array.isArray(o.stories) ? o.stories : []).slice(0, 5).flatMap((x: Record<string, unknown> | null, i) => {
    const talk = (Array.isArray(x?.talk) ? x.talk : [])
      .slice(0, 6)
      .flatMap((p: Record<string, unknown> | null): Phrase[] => {
        const id = who.find((w) => w === p?.who);
        return id && good(p?.text, 320) ? [{ shot: SHOT[id], who: id, text: p.text.trim() }] : [];
      });
    const first = talk[0];
    if (!x || !first || !good(x.title, 90)) return [];
    if (i === 0 && first.who === 'anchor') talk[0] = { ...first, shot: 'wide' };
    const tone = x.tone === 'up' || x.tone === 'down' ? x.tone : 'flat';
    return [{ title: x.title.trim(), tone, weight: 0, talk }];
  });
}

/** Следующие минуты эфира. fresh: что случилось с прошлого раза, said: что уже прозвучало. */
export async function direct(c: AiConfig, m: Market, facts: Facts, fresh: readonly string[], said: readonly string[], signal: AbortSignal): Promise<Story[]> {
  const rows = m.corp?.league.rows ?? [];
  const user = [
    'ОБСТАНОВКА',
    ...situation(m),
    facts.halted ? 'Торги остановлены.' : '',
    `Оборот минуты: ${facts.rush > 1.3 ? 'заметно выше обычного' : facts.rush < 0.7 ? 'ниже обычного' : 'обычный'}. Спред ${facts.spread === null ? 'пропал, в стакане одна сторона' : facts.spread > 0.002 ? 'широкий, маркет-мейкеры боятся' : 'узкий, маркет-мейкеры спокойны'}.`,
    rows.length > 0 ? `Квант-фирмы по местам: ${rows.map((r) => contact(r.id).firm).join(', ')}.` : '',
    (m.corp?.heat ?? 0) > 50 ? 'Ходят слухи, что цену Авроры кто-то двигает из тени. Кто, никто не знает.' : '',
    '',
    'ТОЛЬКО ЧТО СЛУЧИЛОСЬ',
    ...(fresh.length > 0 ? fresh : ['Ничего нового. Обзор рынка и спор в студии.']),
    '',
    'УЖЕ ПРОЗВУЧАЛО, НЕ ПОВТОРЯЙ',
    ...(said.length > 0 ? said : ['Эфир только начинается.']),
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '');
  const show = readShow(await talk(c, { system: SYSTEM, user: user.join('\n'), schema: SCHEMA, max: 8000, timeout: 60_000, light: true, idle: true }, signal), facts);
  if (show.length === 0) throw new AiError('ИИ прислал негодный сценарий.');
  return show;
}
