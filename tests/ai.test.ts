import { best, spare, talks } from '../src/ui/ai/pick';
import { bench, exhausted, forget, resting } from '../src/ui/ai/quota';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTACTS } from '../src/sim/corp/cast';
import { ACTS_OF, DEEDS } from '../src/sim/corp/corp';
import { readShow } from '../src/ui/ai/director';
import { readPress } from '../src/ui/ai/newsroom';
import { cleanPress, LINES } from '../src/sim/news/press';
import { facts } from '../src/ui/tv/script';
import { crewSchema, read } from '../src/ui/ai/legends';
import { parse, remark, scene, schema, system } from '../src/ui/ai/prompt';
import { Market } from '../src/ui/market';
import type { FromWorker } from '../src/worker/protocol';
import { LiveSession } from '../src/worker/sessions';

const LEGEND = { about: 'Старый лис', mood: 'не выспался', story: 'Говорит мало', nerve: 0.5, kin: { nom: 'брат Пётр', acc: 'брата Петра' }, sin: 'он продал чужой завод', weak: 'гордость', headline: 'Чужой завод продан' };

describe('ИИ в переписке', () => {
  it('каждый собеседник знает, кто он и что может', () => {
    for (const c of CONTACTS) {
      const s = system(c.id, LEGEND);
      expect(s).toContain(LEGEND.sin);
      expect(s).toContain(c.name);
      const p = (schema(c.id) as { properties: { act?: { enum: string[] }; errands?: unknown } }).properties;
      if (c.id === 'shade') {
        for (const d of DEEDS) expect(s).toContain(`- ${d}:`);
        expect(s).not.toContain('undefined');
        expect(p.errands).toBeDefined();
        continue;
      }
      for (const a of ACTS_OF[c.role]) expect(s).toContain(`- ${a}:`);
      expect(p.act?.enum).toEqual(ACTS_OF[c.role]);
    }
  });

  it('обстановка собрана из настоящего рынка', () => {
    const m = new Market();
    const s = new LiveSession('god', 'ai', 'normal', (x: FromWorker) => x.type === 'init' && m.begin(x));
    for (let i = 0; i < 100; i++) s.step();
    s.handle({ type: 'corp', cmd: { type: 'hit', to: 'sun' } });
    s.handle({ type: 'corp', cmd: { type: 'say', to: 'lange', text: 'Ты следующий' } });
    m.push(s.frame(1, true));
    for (const c of CONTACTS) expect(scene(m, c.id, m.mail)).not.toMatch(/NaN|undefined|Infinity|null/);
    const t = scene(m, 'lange', m.mail);
    expect(t).toContain('Босс: Ты следующий');
    expect(t).toContain('босс наказал: Pacific Crane');
    expect(t).toContain((m.frame!.last / 100).toFixed(2).replace('.', ','));
    expect(scene(m, 'sun', m.mail)).toContain('Напиши боссу, что ты думаешь');
    const aide = scene(m, 'shade', m.mail, {}, 'hello');
    for (const w of ['Казна', 'Виктор Ланге', 'Заговори первым']) expect(aide).toContain(w);
  });

  it('ответ модели разбирается, мусор отбрасывается', () => {
    const r = parse('lange', 'Вот: {"text":" Ладно ","act":"sell","price":"50","amount":12500,"trust":1,"fear":2} готово');
    expect(r).toEqual({ type: 'reply', to: 'lange', text: 'Ладно', act: 'sell', price: 50, amount: 1250, trust: 1, fear: 2 });
    expect(parse('aurora', '{"text":"Нет","act":"sell"}')?.act).toBe('none');
    expect(parse('aurora', '{"text":"Нет","act":"sell"}')?.price).toBe(100);
    for (const bad of ['', 'привет', '{"text":""}', '{сломано}', '{"act":"sell"}']) expect(parse('lange', bad)).toBeNull();
  });
});

describe('выбор модели', () => {
  it('у Gemini берёт свежий flash, а не агента и не картинки', () => {
    const ids = ['models/antigravity-preview-05-2026', 'models/gemini-2.5-flash', 'models/gemini-3.5-flash', 'models/gemini-3.5-flash-lite', 'models/gemini-3.5-flash-image', 'models/gemini-3-pro-preview'];
    expect(best('gemini', ids)).toBe('models/gemini-3.5-flash');
    expect(best('gemini', [...ids, 'models/gemini-flash-latest'])).toBe('models/gemini-flash-latest');
    expect(talks('models/antigravity-preview-05-2026')).toBe(false);
    expect(best('claude', ['claude-haiku-5-5', 'claude-opus-5-6'])).toBe('claude-opus-5-6');
    expect(best('gemini', ['models/veo-3'])).toBe('');
  });
});

describe('перегруженный сервер', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('запасные модели умеют говорить и не повторяют занятую', () => {
    const ids = ['models/gemini-3.5-flash', 'models/gemini-3.5-pro', 'models/veo-3', 'models/gemini-flash-latest'];
    const out = spare('gemini', ids, 'models/gemini-flash-latest');
    expect(out).not.toContain('models/gemini-flash-latest');
    expect(out).not.toContain('models/veo-3');
    expect(out).toContain('models/gemini-3.5-flash');
  });

  it('при наплыве спрашивает соседнюю модель', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string, o: { body?: string }) => {
      const reply = (status: number, x: unknown) => new Response(JSON.stringify(x), { status });
      if (url.endsWith('/models')) return reply(200, { data: [{ id: 'models/gemini-3.5-flash' }, { id: 'models/gemini-flash-latest' }] });
      const { model } = JSON.parse(o.body as string) as { model: string };
      asked.push(model);
      if (model === 'models/gemini-flash-latest') return reply(503, [{ error: { message: 'high demand' } }]);
      return reply(200, { choices: [{ message: { content: JSON.stringify({ text: 'Слушаю.', act: 'none', price: 100, amount: 0, trust: 0, fear: 0 }) } }] });
    });
    const { ask } = await import('../src/ui/ai/client');
    const r = await ask({ provider: 'gemini', url: 'http://x.test', key: 'k', model: 'models/gemini-flash-latest' }, 'lange', LEGEND, 'u', new AbortController().signal);
    expect(r.text).toBe('Слушаю.');
    expect(asked).toEqual(['models/gemini-flash-latest', 'models/gemini-3.5-flash']);
  });
});

describe('люди рынка', () => {
  it('берёт только придуманных целиком', () => {
    const { kin, about, mood, nerve, sin, headline } = LEGEND;
    const p = { about, mood, nerve, sin, headline, bio: 'Вырос в порту', habits: 'говорит мало', fears: 'бедности', press: 'долгами', kinNom: kin.nom, kinAcc: kin.acc };
    const got = read(['lange', 'sun', 'ross', 'toros'], `Вот: ${JSON.stringify({ lange: p, sun: { ...p, sin: '' }, ross: { ...p, press: '' }, vesper: p })}`);
    expect(got).toEqual({ lange: { ...LEGEND, story: 'Вырос в порту. Повадки: говорит мало', weak: 'бедности. Чем пугать: долгами' } });
    expect(read(['lange'], 'сломано')).toEqual({});
    expect((crewSchema(['lange', 'sun']) as { required: string[] }).required).toEqual(['lange', 'sun']);
  });

  it('Исполнитель понимает, против кого дело, а сделанное второй раз не делают', () => {
    const r = parse('shade', '{"text":"Возьмусь","errands":[{"do":"bribe","on":"sun","ally":"ross","event":"none","money":0},{"do":"buy","on":"none","ally":"none","event":"none","money":5000000},{"do":"убить"},null]}');
    expect(r?.errands).toEqual([{ do: 'bribe', on: 'sun', ally: 'ross' }, { do: 'buy', money: 500_000 }]);
    expect(remark(r!)).not.toHaveProperty('errands');
    expect(remark({ ...r!, act: 'snitch' }).act).toBe('snitch');
  });
});

describe('ИИ ведёт новости и эфир', () => {
  const news = (o: object): object => ({ text: 'Аврора открыла цех в порту', dir: 1, category: 'report', importance: 2, source: 'Вестник порта', denial: '', confirm: '', ...o });

  it('негодные новости и чужие метки не проходят', () => {
    const raw = JSON.stringify({
      wire: [news({}), news({ dir: 0 }), news({ category: 'sport' }), news({ category: 'rumor' }), news({ category: 'rumor', denial: 'Слух оказался ложью', confirm: 'Слух подтвердился' })],
      good: [news({ dir: -1 })],
      bad: [],
      lines: [{ id: 0, text: 'Ставка пошла вверх, банки в шоке' }, { id: 19, text: 'Фонд разорён' }],
    });
    const p = cleanPress(readPress(raw));
    expect(p.wire).toHaveLength(2);
    expect(p.spare.map((x) => x.dir)).toEqual([1]);
    expect(p.lines).toEqual({ 0: 'Ставка пошла вверх, банки в шоке' });
    expect(readPress('сломано')).toBeNull();
    expect(cleanPress(null)).toEqual({ wire: [], spare: [], lines: {} });
  });

  it('с ИИ рынок печатает только его новости, а слова событий звучат по одному разу', () => {
    const s = new LiveSession('god', 'press', 'normal', () => undefined, { twin: true });
    s.handle({ type: 'press', on: true, press: { wire: [], spare: [], lines: {} } });
    const out: string[] = [];
    const run = (sec: number): void => {
      for (let i = 0; i < sec * 10; i++) s.step();
      out.push(...s.frame(1, true).news.map((n) => n.headline));
    };
    run(300);
    expect(out).toEqual([]);
    const item = { text: 'Аврора открыла цех в порту', dir: 1, category: 'report', importance: 2, source: 'Вестник порта' } as const;
    s.handle({ type: 'press', on: true, press: { wire: [item], spare: [{ ...item, text: 'Аврора получила заказ века' }], lines: { 0: 'Ставка пошла вверх, банки в шоке' } } });
    expect(s.frame(1, true).press).toMatchObject({ wire: 1, good: 1, bad: 0 });
    run(5);
    s.handle({ type: 'event', event: { type: 'good-news', power: 0.5, seconds: 20 } });
    s.handle({ type: 'event', event: { type: 'rate-up', power: 0.5, seconds: 20 } });
    s.handle({ type: 'event', event: { type: 'rate-up', power: 0.5, seconds: 20 } });
    run(1);
    expect(out).toEqual(['Аврора открыла цех в порту', 'Аврора получила заказ века', 'Ставка пошла вверх, банки в шоке', LINES[0]]);
  });

  it('реплика с выдуманным числом в эфир не идёт, а метки верны в свою секунду', () => {
    const m = new Market();
    const s = new LiveSession('god', 'tv', 'normal', (x: FromWorker) => x.type === 'init' && m.begin(x));
    for (let i = 0; i < 100; i++) s.step();
    m.push(s.frame(1, true));
    const say = (who: string, text: string): object => ({ who, text });
    const show = readShow(JSON.stringify({ stories: [{ title: 'Спор в студии', tone: 'up', talk: [say('anchor', 'Аврора стоит {price}, Олег?'), say('field', 'Упала на 40 % за час!'), say('macro', 'Кто такой {boss}?'), say('кто-то', 'Привет всем'), say('quant', 'Впереди {leader}.')] }] }), facts(m)!);
    expect(show[0]?.talk.map((p) => p.who)).toEqual(['anchor', 'quant']);
    expect(show[0]?.talk[0]?.shot).toBe('wide');
    expect(readShow('нет', facts(m)!)).toEqual([]);
  });
});

describe('лимиты ключа', () => {
  const c = { provider: 'gemini', url: 'http://q.test', key: 'k', model: 'models/gemini-3.5-flash' } as const;
  afterEach(() => {
    vi.unstubAllGlobals();
    forget();
  });

  it('ждёт, сколько велели, а дневной лимит обходит надолго', () => {
    exhausted(c, 'a', 'Quota exceeded, limit: 10. Please retry in 21.5s.', 0);
    expect(resting(c, 'a', 0)).toBe(22_000);
    exhausted(c, 'b', '[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"},{"retryDelay":"33s"}]', 0);
    expect(resting(c, 'b', 0)).toBeGreaterThan(3_600_000);
    exhausted(c, 'c', '{"retryDelay":"33s"}', 0);
    expect(resting(c, 'c', 0)).toBe(33_500);
    exhausted(c, 'd', '', 0);
    expect(resting(c, 'd', 0)).toBe(30_000);
    exhausted(c, 'd', '', 0);
    expect(resting(c, 'd', 0)).toBe(120_000);
  });

  it('фоновой работе лёгкие модели, разговору выбранная', () => {
    const ids = ['models/gemini-3.5-flash', 'models/gemini-3.5-flash-lite', 'models/gemini-3-pro', 'models/gemma-4-31b-it', 'models/gemini-3.5-flash-image'];
    expect(bench(ids, c.model, true)).toEqual(['models/gemini-3.5-flash-lite', 'models/gemini-3.5-flash', 'models/gemma-4-31b-it']);
    expect(bench(ids, c.model, false)[0]).toBe(c.model);
  });

  it('исчерпанную модель второй раз не спрашивает, а эфир уступает разговору', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string, o: { body?: string }) => {
      if (url.endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: c.model }, { id: `${c.model}-lite` }] }), { status: 200 });
      const { model } = JSON.parse(o.body as string) as { model: string };
      asked.push(model.endsWith('lite') ? 'lite' : 'flash');
      if (!model.endsWith('lite')) return new Response(JSON.stringify([{ error: { message: 'You exceeded your current quota. Quota: PerDay' } }]), { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'да' } }] }), { status: 200 });
    });
    const { talk } = await import('../src/ui/ai/client');
    const q = { system: 's', user: 'u', schema: {}, max: 10, timeout: 5000 };
    const go = (x = {}): Promise<string> => talk(c, { ...q, ...x }, new AbortController().signal);
    expect(await go()).toBe('да');
    expect(await go()).toBe('да');
    expect(asked).toEqual(['flash', 'lite', 'lite']);
    await expect(go({ idle: true })).rejects.toThrow('Бережём лимит');
    exhausted(c, `${c.model}-lite`, 'PerDay');
    await expect(go()).rejects.toThrow('Дневной лимит');
    expect(asked).toHaveLength(3);
  });
});

describe('скорость', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('думать просит поменьше, а медленную модель обгоняет лёгкой', async () => {
    const asked: { model: string; reasoning_effort?: string }[] = [];
    vi.stubGlobal('fetch', (url: string, o: { body?: string; signal: AbortSignal }) => {
      const reply = (x: unknown) => new Response(JSON.stringify(x), { status: 200 });
      if (url.endsWith('/models')) return Promise.resolve(reply({ data: [{ id: 'models/gemini-3.5-flash' }, { id: 'models/gemini-3.5-flash-lite' }] }));
      const b = JSON.parse(o.body as string) as (typeof asked)[number];
      asked.push(b);
      if (b.model.endsWith('lite')) return Promise.resolve(reply({ choices: [{ message: { content: 'быстро' } }] }));
      return new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('stop'))));
    });
    const { race } = await import('../src/ui/ai/client');
    const q = { system: 's', user: 'u', schema: {}, max: 10, timeout: 5000 };
    expect(await race({ provider: 'gemini', url: 'http://fast.test', key: 'k', model: 'models/gemini-3.5-flash' }, q, 20, new AbortController().signal)).toBe('быстро');
    expect(asked.map((x) => x.model)).toEqual(['models/gemini-3.5-flash', 'models/gemini-3.5-flash-lite']);
    expect(asked[0]?.reasoning_effort).toBe('low');
  });
});
