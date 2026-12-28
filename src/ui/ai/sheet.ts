import { h, key, txt } from '../dom';
import { sheet } from '../screens/dialog';
import { AiError, models } from './client';
import { ai, type AiConfig, provider, type ProviderId, PROVIDERS } from './config';
import { best, talks } from './pick';

/** Подключение ИИ: чей ключ, какая модель. Ключ вводит сам игрок. */
export function openAi(): void {
  const stop = new AbortController();
  const s = sheet({ id: 'ai', title: 'Живой ИИ', onClose: () => stop.abort() });
  const had = ai.config;
  const who = h('select', { class: 'select', id: 'ai-who', 'data-testid': 'ai-provider' }, ...PROVIDERS.map((p) => h('option', { value: p.id }, p.name)));
  const url = h('input', { class: 'input', id: 'ai-url', type: 'url', spellcheck: 'false', autocomplete: 'off', 'data-testid': 'ai-url' });
  const secret = h('input', { class: 'input', id: 'ai-key', type: 'password', spellcheck: 'false', autocomplete: 'off', 'data-testid': 'ai-key' });
  const model = h('select', { class: 'select', id: 'ai-model', 'data-testid': 'ai-model' });
  const keep = h('input', { type: 'checkbox', role: 'switch', checked: true, 'data-testid': 'ai-keep' });
  const site = h('small', null, '');
  const status = h('p', { class: 'ai__status', role: 'status', 'data-testid': 'ai-status' }, ' ');
  const field = (label: string, el: HTMLElement, hint: HTMLElement | null = null): HTMLElement => h('div', { class: 'ai__field' }, h('label', { for: el.id }, label), el, hint);
  const urlField = field('Адрес API в формате OpenAI', url);
  const modelField = field('Модель', model);
  const say = (text: string, tone: 'info' | 'bad' = 'info'): void => {
    txt(status, text);
    status.dataset.tone = tone;
  };
  const read = (): AiConfig => ({ provider: who.value as ProviderId, url: url.value.trim(), key: secret.value.trim(), model: model.value });

  const check = key('Проверить ключ', { id: 'ai-check', kind: 'plain', onclick: () => void load() });
  const save = key('Включить', { id: 'ai-save', kind: 'primary', onclick: () => {
    ai.set(read(), keep.checked);
    s.close();
  } });
  const off = key('Отключить и забыть ключ', { id: 'ai-off', kind: 'quiet', onclick: () => {
    ai.set(null);
    s.close();
  } });
  off.hidden = !had;

  const fill = (ids: readonly string[], pick: string): void => {
    model.replaceChildren(...ids.map((id) => h('option', { value: id }, id)));
    if (ids.includes(pick)) model.value = pick;
    modelField.hidden = save.hidden = ids.length === 0;
  };
  const load = async (): Promise<void> => {
    const c = read();
    if (!c.key && c.provider !== 'custom') return say('Вставь ключ.', 'bad');
    if (!/^https?:\/\/\S+$/.test(c.url)) return say('Адрес должен начинаться с https:// или http://', 'bad');
    check.disabled = true;
    say('Проверяю');
    try {
      const all = await models(c, stop.signal);
      if (read().url !== c.url || read().key !== c.key) return say('Данные изменились. Проверь ещё раз.');
      const ids = all.filter(talks).sort();
      if (ids.length === 0) return say('Ключ подошёл, но моделей для разговора у него нет.', 'bad');
      fill(ids, had && had.provider === c.provider && ids.includes(had.model) ? had.model : best(c.provider, ids));
      say(`Ключ подошёл, моделей: ${ids.length}. Подходящая уже выбрана, включай.`);
      save.focus();
    } catch (e) {
      if (!stop.signal.aborted) say(e instanceof AiError ? e.message : 'Проверка не удалась.', 'bad');
    } finally {
      check.disabled = false;
    }
  };
  const pick = (id: ProviderId, c: AiConfig | null): void => {
    const p = provider(id);
    who.value = id;
    url.value = c?.url ?? p.url;
    secret.value = c?.key ?? '';
    urlField.hidden = id !== 'custom';
    txt(site, p.site ? `Ключ создают на ${p.site}. Сообщения, новости и эфир расходуют его лимит. Выключенный телевизор не расходует.` : 'Для своей модели на этом компьютере ключ обычно не нужен.');
    fill(c ? [c.model] : [], c?.model ?? '');
    say(' ');
  };
  who.addEventListener('change', () => pick(who.value as ProviderId, null));
  // Новый ключ или адрес: прежняя проверка больше не действует.
  for (const el of [url, secret]) el.addEventListener('input', () => fill([], ''));
  const form = h(
    'form',
    { class: 'ai' },
    h('p', null, 'ИИ оживляет «Бога»: говорит за всех людей и придумывает им тайны, пишет новости и ведёт телеэфир. Исполнитель с ним становится помощником: советует и выполняет приказы. Без ключа люди молчат, а новости и эфир идут по шаблонам.'),
    field('Чей ИИ', who),
    urlField,
    field('Ключ API', secret, site),
    modelField,
    h('label', { class: 'opt' }, h('span', null, h('b', null, 'Запомнить ключ'), h('small', null, 'Хранится только в этом браузере и уходит только на сервер выбранного ИИ')), keep),
    status,
    h('div', { class: 'ai__row' }, off, check, save),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (save.hidden) void load();
    else save.click();
  });
  s.body.append(form);
  pick(had?.provider ?? 'claude', had);
}
