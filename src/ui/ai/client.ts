import type { ContactId } from '../../sim/corp/cast';
import type { ReplyCommand } from '../../worker/protocol';
import { ai, type AiConfig } from './config';
import { best, spare, talks } from './pick';
import { answered, bench, busy, exhausted, resting, slow, useless } from './quota';
import { type Legend } from '../../sim/corp/dark';
import { parse, schema, system } from './prompt';

/** Ошибка, которую можно показать игроку как есть. */
export class AiError extends Error {}

const TIMEOUT = 45_000;

/** Один вопрос к модели: ответ приходит объектом JSON по схеме. */
export interface Query {
  readonly system: string;
  readonly user: string;
  readonly schema: object;
  readonly max: number;
  readonly timeout: number;
  /** Фоновая работа: лёгкая модель справится, а лимит выбранной нужен для разговоров. */
  readonly light?: boolean;
}

function explain(status: number, detail: string): AiError {
  const say =
    status === 401 || status === 403
      ? 'Ключ не подошёл. Проверь его в настройках ИИ.'
      : status === 402
        ? 'На счету этого ключа кончились деньги.'
        : status === 404
          ? 'Такой модели или адреса нет.'
          : status === 429
            ? 'Кончился лимит ключа.'
            : status >= 500
              ? 'Сервер ИИ перегружен. Попробуй ещё раз.'
              : `Сервер ИИ отказал, код ${status}.`;
  return new AiError(detail && status !== 401 && status !== 429 ? `${say} ${detail.slice(0, 160)}` : say);
}

/** Библиотека Claude грузится только тем, кто выбрал Claude. */
async function claude(c: AiConfig, timeout = TIMEOUT) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // Ключ принадлежит игроку и лежит в его же браузере: своего сервера у игры нет.
  return { Anthropic, api: new Anthropic({ apiKey: c.key, baseURL: c.url, dangerouslyAllowBrowser: true, timeout, maxRetries: 2 }) };
}

async function viaClaude(c: AiConfig, q: Query, signal: AbortSignal): Promise<string> {
  const { Anthropic, api } = await claude(c, q.timeout);
  try {
    const r = await api.beta.messages.create(
      {
        model: c.model,
        max_tokens: q.max,
        system: q.system,
        messages: [{ role: 'user', content: q.user }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: q.schema as Record<string, unknown> } },
        // Если модель откажется отвечать, тот же запрос возьмёт запасная. У Haiku запасной нет.
        ...(/opus-5|sonnet-5-[5-9]|fable/.test(c.model) ? { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const } : {}),
      },
      { signal },
    );
    if (r.stop_reason === 'refusal') throw new AiError('ИИ отказался отвечать на это. Скажи иначе.');
    if (r.stop_reason !== 'end_turn') throw new AiError('ИИ сбился и не договорил. Напиши ещё раз.');
    return r.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).at(-1) ?? '';
  } catch (e) {
    if (e instanceof Anthropic.APIUserAbortError) throw e;
    if (e instanceof Anthropic.APIConnectionTimeoutError) throw new AiError('ИИ слишком долго молчит.');
    if (e instanceof Anthropic.APIConnectionError) throw new AiError('Нет связи с сервером ИИ.');
    if (e instanceof Anthropic.APIError) throw explain(e.status ?? 0, inner(e.error));
    throw e;
  }
}

const inner = (o: unknown): string => {
  const e = (Array.isArray(o) ? o[0] : o) as { error?: { message?: unknown } | string } | null | undefined;
  const m = typeof e?.error === 'string' ? e.error : e?.error?.message;
  return typeof m === 'string' ? m : '';
};

async function http(c: AiConfig, path: string, body: object | null, signal: AbortSignal, timeout = TIMEOUT): Promise<unknown> {
  let r: Response;
  try {
    r = await fetch(`${c.url.replace(/\/+$/, '')}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...(c.key ? { authorization: `Bearer ${c.key}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
  } catch (e) {
    if (signal.aborted) throw e;
    // 504: молчит одна модель, а не вся связь, поэтому соседнюю спросить стоит.
    if (e instanceof DOMException && e.name === 'TimeoutError') throw Object.assign(new AiError('ИИ слишком долго молчит.'), { status: 504 });
    throw new AiError('Нет связи с сервером ИИ. Проверь адрес и интернет.');
  }
  const data: unknown = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(explain(r.status, inner(data)), { status: r.status, detail: JSON.stringify(data ?? '') });
  return data;
}

/** Как просить модель думать поменьше: от самого быстрого. Не поняла просьбу, пробуем следующую и запоминаем. */
const pleas = new Map<string, readonly string[]>();
function plea(c: AiConfig): readonly string[] {
  if (c.provider === 'openai') return ['none', 'minimal', 'low'];
  if (c.provider !== 'gemini') return [];
  // Размышления совсем выключаются только у 2.5. Лёгкие модели и так почти не думают, просьба low их бы замедлила.
  return /2\.5-flash/.test(c.model) ? ['none', 'low'] : ['minimal', 'low'];
}

async function brisk(c: AiConfig, body: object, signal: AbortSignal, timeout: number): Promise<unknown> {
  const id = `${c.url} ${c.model}`;
  for (let left = pleas.get(id) ?? plea(c); left.length > 0; left = left.slice(1)) {
    try {
      const data = await http(c, '/chat/completions', { ...body, reasoning_effort: left[0] }, signal, timeout);
      pleas.set(id, left);
      return data;
    } catch (e) {
      if (statusOf(e) !== 400) throw e;
    }
  }
  const data = await http(c, '/chat/completions', body, signal, timeout);
  pleas.set(id, []);
  return data;
}

async function viaOpenAi(c: AiConfig, q: Query, signal: AbortSignal): Promise<string> {
  const messages = [
    { role: 'system', content: `${q.system}\n\nОтветь одним объектом JSON без пояснений, по этой схеме:\n${JSON.stringify(q.schema)}` },
    { role: 'user', content: q.user },
  ];
  let data: unknown;
  const body = { model: c.model, messages, response_format: { type: 'json_object' } };
  try {
    data = await brisk(c, body, signal, q.timeout);
  } catch (e) {
    // Не все модели знают про response_format; без него работает разбор текста.
    if (!(e instanceof AiError) || (e as { status?: number }).status !== 400) throw e;
    try {
      data = await http(c, '/chat/completions', { model: c.model, messages }, signal, q.timeout);
    } catch (again) {
      // Есть модели без отдельного поля для роли: отдаём всё одним сообщением.
      if ((again as { status?: number }).status !== 400) throw again;
      data = await http(c, '/chat/completions', { model: c.model, messages: [{ role: 'user', content: messages.map((m) => m.content).join('\n\n') }] }, signal, q.timeout);
    }
  }
  const text = (data as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message?.content;
  return typeof text === 'string' ? text : '';
}

export const statusOf = (e: unknown): number => (e as { status?: number } | null)?.status ?? 0;
const nap = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((done) => {
    const t = setTimeout(done, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), done()), { once: true });
  });

/** Список моделей ключа нужен часто, а меняется редко. */
const known = new Map<string, Promise<string[]>>();
function roster(c: AiConfig): Promise<string[]> {
  const k = `${c.url} ${c.key}`;
  let list = known.get(k);
  if (!list) {
    list = models(c, new AbortController().signal);
    known.set(k, list);
    list.catch(() => known.delete(k));
  }
  return list;
}

/** Сколько ждать минутный лимит, прежде чем признаться в этом боссу. */
const PATIENCE_MS = 40_000;

const later = (ms: number): string => {
  const s = Math.ceil(ms / 1000);
  return s < 90 ? `${s} с` : s < 5400 ? `${Math.ceil(s / 60)} мин` : `${Math.ceil(s / 3600)} ч`;
};

/** Идёт по моделям, пока одна не ответит. Отказавшую по лимиту не трогает, пока та отдыхает. rescue: это запасной вопрос, выбранную или первую уже спросили. */
async function patient(c: AiConfig, q: Query, signal: AbortSignal, rescue = false): Promise<string> {
  const ids = await roster(c).catch(() => [] as string[]);
  const all = c.provider === 'gemini' ? bench(ids, c.model, q.light === true) : [c.model, ...spare(c.provider, ids, c.model)];
  const line = rescue ? all.filter((m) => resting(c, m) === 0).slice(1) : all;
  let error: unknown = new AiError('Соседней модели нет.');
  for (let round = 0; round < 2; round++) {
    for (const model of line) {
      if (signal.aborted) throw new AiError('Уже не нужно.');
      if (resting(c, model) > 0) continue;
      try {
        const text = await viaOpenAi({ ...c, model }, q, signal);
        answered(c, model);
        return text;
      } catch (e) {
        const status = statusOf(e);
        if (signal.aborted || status === 401 || status === 402) throw e;
        error = e;
        if (status === 429) exhausted(c, model, (e as { detail?: string }).detail ?? '');
        else if (status >= 500) busy(c, model);
        else if (status === 0) throw e;
        // Выбранную боссом модель не вычёркиваем: дело может быть в одном вопросе.
        else if (model !== c.model) useless(c, model);
      }
    }
    const wait = Math.min(...line.map((m) => resting(c, m)));
    // Кто-то свободен, но ответить не смог, или сервер просто перегружен: лимит ни при чём.
    if (!Number.isFinite(wait) || wait <= 0 || (statusOf(error) !== 0 && statusOf(error) !== 429)) throw error;
    if (round === 0 && !rescue && wait <= PATIENCE_MS) {
      await nap(wait + 200, signal);
      continue;
    }
    const say = wait > 3_600_000 ? 'Дневной лимит ключа кончился на всех моделях. Он обновится сам в течение суток.' : `Лимит ключа кончился на всех моделях. Попробуй через ${later(wait)}.`;
    throw Object.assign(new AiError(say), { wait });
  }
  throw error;
}

/** Задать вопрос выбранной модели, а при наплыве её соседям. */
export async function talk(c: AiConfig, q: Query, signal: AbortSignal): Promise<string> {
  if (!talks(c.model)) {
    // Раньше игра могла сохранить модель, которая не умеет вести разговор. Меняем на подходящую.
    const model = best(c.provider, await roster(c));
    if (!model) throw new AiError('У этого ключа нет модели для разговора.');
    c = { ...c, model };
    ai.swap(model);
  }
  return c.provider === 'claude' ? viaClaude(c, q, signal) : patient(c, q, signal);
}

/** Спросить, а если ответа долго нет, спросить ещё и соседнюю модель. Берём того, кто успел первым. */
export async function race(c: AiConfig, q: Query, wait: number, signal: AbortSignal): Promise<string> {
  const stop = new AbortController();
  const both = AbortSignal.any([signal, stop.signal]);
  const main = talk(c, q, both);
  if (c.provider === 'claude') return main;
  const second = nap(wait, both).then(() => (both.aborted ? Promise.reject(new AiError('Уже не нужно.')) : patient(c, q, both, true)));
  try {
    // Отказ выбранной модели виден сразу: её соседей talk уже спросил. Сбой запасной никого не касается.
    return await new Promise<string>((ok, no) => {
      main.then(ok, no);
      second.then((text) => {
        // Выбранная не уложилась в срок: пару минут начинаем сразу с быстрой, а не ждём её каждый раз.
        if (!q.light && resting(c, c.model) === 0) slow(c, c.model);
        ok(text);
      }, () => undefined);
    });
  } finally {
    stop.abort();
  }
}

/** Через сколько подключать к разговору вторую модель и сколько ждать одну. */
const REPLY_HEDGE_MS = 4_000;
const REPLY_MS = 20_000;

/** Что ответит и сделает собеседник. */
export async function ask(c: AiConfig, id: ContactId, legend: Legend, user: string, signal: AbortSignal): Promise<ReplyCommand> {
  const q = { system: system(id, legend), user, schema: schema(id), max: 4000 };
  // На своём компьютере вторая модель только отнимет силы у первой, и думает он дольше.
  const raw = await (c.provider === 'custom' ? talk(c, { ...q, timeout: TIMEOUT }, signal) : race(c, { ...q, timeout: c.provider === 'claude' ? TIMEOUT : REPLY_MS }, REPLY_HEDGE_MS, signal));
  const r = parse(id, raw);
  if (!r) throw new AiError('ИИ ответил невпопад. Напиши ещё раз или выбери другую модель.');
  return r;
}

/** Какие модели доступны ключу. Заодно проверяет сам ключ и ничего не стоит. */
export async function models(c: AiConfig, signal: AbortSignal): Promise<string[]> {
  if (c.provider === 'claude') {
    const { Anthropic, api } = await claude(c);
    try {
      const out: string[] = [];
      for await (const m of api.models.list({ limit: 100 }, { signal })) out.push(m.id);
      return out;
    } catch (e) {
      if (e instanceof Anthropic.APIUserAbortError) throw e;
      if (e instanceof Anthropic.APIConnectionError) throw new AiError('Нет связи с сервером ИИ.');
      if (e instanceof Anthropic.APIError) throw explain(e.status ?? 0, inner(e.error));
      throw e;
    }
  }
  const data = (await http(c, '/models', null, signal)) as { data?: { id?: unknown }[] } | null;
  return (data?.data ?? []).flatMap((m) => (typeof m.id === 'string' ? [m.id] : []));
}
