import { EVENT_CATEGORIES, type EventId, eventSpec } from '../../../sim/events/catalog';
import { type Scenario, SCENARIOS, type ScenarioStep } from '../../../sim/events/scenarios';
import { attr, h, key, txt } from '../../dom';
import { clock, pct, plural } from '../../format';
import { Range } from '../../range';
import { sheet } from '../../screens/dialog';
import { eventOptions } from './events-pad';
import { fitStep, MAX_AT, MAX_STEPS, ScenarioStore } from './scenario-store';
import { Timeline } from './timeline';

/** Конструктор сценариев: события на таймлайне, свои и готовые сценарии. */
export function openScenarios(current: Scenario | undefined, onRun: (s: Scenario, twin: boolean) => void): void {
  const store = new ScenarioStore();
  const s = sheet({ id: 'scenarios', title: 'Сценарии', wide: true });
  s.el.classList.add('sheet--scenario');
  let id = '';
  let about = '';
  let steps: ScenarioStep[] = [];
  let at = -1;

  const list = h('div', { class: 'scn__list', role: 'group', 'aria-label': 'Готовые и свои сценарии' });
  const aboutText = h('p', { class: 'card__hint' }, ' ');
  const name = h('input', { type: 'text', class: 'input', maxlength: 40, 'aria-label': 'Название сценария', 'data-testid': 'scenario-name', autocomplete: 'off' });
  const status = h('p', { class: 'card__hint', role: 'status', 'data-testid': 'scenario-status' }, ' ');
  const picker = h('select', { class: 'select', 'aria-label': 'Какое событие добавить', 'data-testid': 'scenario-event' }, ...eventOptions());

  const line = new Timeline({
    pick: (i) => pick(i),
    change: (i, next) => {
      steps[i] = next;
      line.list = steps;
      editor(false);
    },
    remove: (i) => remove(i),
  });

  // Правка выбранного события: то же самое, что мышью, но ползунками.
  const set = (p: Partial<ScenarioStep>): void => {
    const cur = steps[at];
    if (!cur) return;
    steps[at] = fitStep({ ...cur, ...p });
    line.draw(steps, at);
  };
  const start = new Range({ id: 'step-at', label: 'Начало', min: 0, max: 300, step: 1, value: 0, format: (v) => clock(v * 1000), onInput: (v) => set({ at: v }) });
  const length = new Range({ id: 'step-seconds', label: 'Длится', min: 1, max: 300, step: 1, value: 20, format: (v) => `${v} с`, onInput: (v) => set({ seconds: v }) });
  const power = new Range({ id: 'step-power', label: 'Сила', min: 0.1, max: 1, step: 0.05, value: 0.5, format: (v) => pct(v, 0, false), onInput: (v) => set({ power: v }) });
  const stepName = h('b', null, ' ');
  const stepHint = h('span', { class: 'card__hint' }, ' ');
  const edit = h(
    'div',
    { class: 'scn__edit', 'data-testid': 'scenario-editor' },
    h('p', { class: 'scn__what' }, stepName, stepHint),
    h('div', { class: 'scn__ranges' }, start.el, length.el, power.el),
    key('Убрать событие', { id: 'scenario-remove', kind: 'quiet', onclick: () => remove(at) }),
  );
  const empty = h('p', { class: 'card__hint scn__empty' }, 'Выбери полоску на таймлайне, чтобы изменить её. Полоску можно тащить, а за правый край растягивать.');

  function editor(limits = true): void {
    const cur = steps[at];
    edit.hidden = !cur;
    empty.hidden = cur !== undefined;
    if (!cur) return;
    const spec = eventSpec(cur.event);
    txt(stepName, spec.name);
    txt(stepHint, `${EVENT_CATEGORIES[spec.category]}: ${spec.hint}`);
    if (limits || cur.at > Number(start.input.max)) start.limits(0, Math.min(MAX_AT, Math.max(300, cur.at + 60)));
    length.limits(spec.range[0], spec.range[1]);
    start.set(cur.at);
    length.set(cur.seconds);
    power.set(cur.power);
  }

  function pick(i: number): void {
    at = i;
    line.draw(steps, at);
    editor();
  }

  function remove(i: number): void {
    steps.splice(i, 1);
    pick(Math.min(i, steps.length - 1));
    if (at >= 0) line.focus(at);
    count();
  }

  function count(): void {
    run.disabled = steps.length === 0;
    add.disabled = steps.length >= MAX_STEPS;
    if (steps.length === 0) txt(status, 'Добавь хотя бы одно событие.');
    else {
      const end = Math.max(...steps.map((x) => x.at + x.seconds));
      txt(status, `${steps.length} ${plural(steps.length, 'событие', 'события', 'событий')}, ${clock(end * 1000)} рыночного времени.`);
    }
  }

  function load(x: Scenario): void {
    id = x.id;
    about = x.about;
    steps = x.steps.map((v) => ({ ...v }));
    name.value = x.name;
    txt(aboutText, about || 'Твой сценарий.');
    pick(steps.length > 0 ? 0 : -1);
    count();
    marks();
  }

  const marks = (): void => {
    for (const b of list.querySelectorAll('[data-id]')) attr(b, 'aria-pressed', String(b.getAttribute('data-id') === id));
    del.hidden = !store.list.some((x) => x.id === id);
  };
  const shelf = (): void => {
    const item = (x: Scenario): HTMLElement =>
      h('button', { type: 'button', class: 'chipbtn', 'data-id': x.id, 'data-testid': `scenario-${x.id}`, onclick: () => load(x) }, x.name);
    list.replaceChildren(
      h('span', { class: 'scn__label' }, 'Готовые'),
      ...SCENARIOS.map(item),
      h('span', { class: 'scn__label' }, 'Свои'),
      ...store.list.map(item),
      h('button', { type: 'button', class: 'chipbtn', 'data-testid': 'scenario-new', onclick: () => load({ id: '', name: 'Мой сценарий', about: '', steps: [] }) }, '+ Новый'),
    );
    marks();
  };

  const add = key('Добавить', {
    id: 'scenario-add',
    onclick: () => {
      const spec = eventSpec(picker.value as EventId);
      const end = steps.reduce((m, x) => Math.max(m, x.at + x.seconds), 0);
      steps.push(fitStep({ at: steps.length === 0 ? 10 : end + 5, event: spec.id, power: spec.power, seconds: spec.seconds }));
      pick(steps.length - 1);
      line.focus(at);
      count();
    },
  });
  const built = (): Scenario => ({ id: id || 'draft', name: name.value.trim() || 'Мой сценарий', about, steps: [...steps].sort((a, b) => a.at - b.at) });
  const save = key('Сохранить', {
    id: 'scenario-save',
    onclick: () => {
      // Готовый сценарий не портим: сохраняем рядом свою копию.
      if (!store.list.some((x) => x.id === id)) {
        const ready = SCENARIOS.find((x) => x.id === id);
        if (ready && ready.name === name.value.trim()) name.value = `${ready.name}, моя версия`.slice(0, 40);
        id = `own-${Date.now().toString(36)}`;
      }
      const ok = store.put(built());
      shelf();
      txt(status, ok ? `Сценарий «${built().name}» сохранён.` : 'Браузер не дал сохранить. Сценарий можно запустить, но после закрытия вкладки он пропадёт.');
    },
  });
  const del = key('Удалить сценарий', {
    id: 'scenario-delete',
    kind: 'quiet',
    onclick: () => {
      store.remove(id);
      load(SCENARIOS[0] as Scenario);
      shelf();
      txt(status, 'Сценарий удалён.');
    },
  });
  const twin = h('input', { type: 'checkbox', role: 'switch', 'data-testid': 'scenario-twin' });
  const run = key('Запустить', {
    id: 'scenario-run',
    kind: 'primary',
    onclick: () => {
      s.close();
      onRun(built(), twin.checked);
    },
  });

  s.body.append(
    h('section', { class: 'wide scn__shelf' }, list, aboutText),
    h('section', { class: 'wide scn__line' }, line.el, h('div', { class: 'scn__add' }, picker, add)),
    h('section', { class: 'wide' }, edit, empty),
  );
  s.el.append(
    h(
      'footer',
      { class: 'sheet__foot scn__foot' },
      h('label', { class: 'scn__name' }, h('span', null, 'Название'), name),
      save,
      del,
      h('label', { class: 'scn__twin' }, twin, h('span', null, 'Рядом показать рынок без событий')),
      run,
      status,
    ),
  );
  shelf();
  load(current && current.steps.length > 0 ? current : (SCENARIOS[0] as Scenario));
}
