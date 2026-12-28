import { openAi } from '../ai/sheet';
import { attr, h, key } from '../dom';
import type { Quality, Settings, Store } from '../store';
import { THEMES } from '../theme';
import { sheet } from './dialog';

const QUALITY: readonly (readonly [Quality, string])[] = [
  ['auto', 'Авто'],
  ['high', 'Высокое'],
  ['medium', 'Среднее'],
  ['low', 'Низкое'],
];

export interface SettingsActions {
  change(patch: Partial<Settings>): void;
  /** Вернуть панели на свои места. Нет, если сейчас раскладку менять нельзя. */
  resetLayout?: (() => void) | undefined;
  keys(): void;
}

export function openSettings(store: Store, stats: () => string, act: SettingsActions): void {
  let timer = 0;
  const s = sheet({ id: 'settings', title: 'Настройки', onClose: () => clearInterval(timer) });
  const apply = (patch: Partial<Settings>): void => {
    store.set(patch);
    act.change(patch);
  };
  const quality = h('div', { class: 'seg', role: 'group', 'aria-label': 'Качество графики' });
  for (const [v, label] of QUALITY) {
    quality.append(
      h(
        'button',
        {
          type: 'button',
          'data-testid': `quality-${v}`,
          'aria-pressed': String(store.settings.quality === v),
          onclick: (e: MouseEvent) => {
            for (const b of quality.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
            apply({ quality: v });
          },
        },
        label,
      ),
    );
  }
  const themes = h('div', { class: 'themes', role: 'group', 'aria-label': 'Тема' });
  for (const t of THEMES) {
    themes.append(
      h(
        'button',
        {
          type: 'button',
          class: 'theme',
          'data-testid': `theme-${t.id}`,
          'aria-pressed': String(store.settings.theme === t.id),
          onclick: (e: MouseEvent) => {
            for (const b of themes.children) attr(b, 'aria-pressed', String(b === e.currentTarget));
            apply({ theme: t.id });
          },
        },
        // Образец берёт цвета из самой темы.
        h('span', { class: 'theme__demo', 'data-theme': t.id, 'aria-hidden': 'true' }, h('i', null), h('i', null), h('i', null), h('i', null)),
        t.name,
      ),
    );
  }
  const layoutDone = h('small', { role: 'status' }, 'Панели можно двигать за заголовок, сворачивать и менять их размер');
  const toggle = (k: 'sound' | 'calm' | 'fps' | 'flipTurn' | 'flipWheel', label: string, hint: string): HTMLElement => {
    const input = h('input', { type: 'checkbox', role: 'switch', 'data-testid': `set-${k}`, checked: store.settings[k] });
    input.addEventListener('change', () => apply({ [k]: input.checked }));
    return h('label', { class: 'opt' }, h('span', null, h('b', null, label), h('small', null, hint)), input);
  };
  const info = h('p', { class: 'card__hint num', 'data-testid': 'fps' }, stats());
  timer = window.setInterval(() => (info.textContent = stats()), 1000);
  s.body.append(
    h('div', { class: 'opt opt--col' }, h('span', null, h('b', null, 'Тема')), themes),
    h('div', { class: 'opt opt--col' }, h('span', null, h('b', null, 'Качество графики'), h('small', null, 'Авто само снижает эффекты, если компьютер не успевает')), quality),
    toggle('sound', 'Звук', 'Щелчки сделок и тихий фон, который меняется с погодой рынка'),
    toggle('calm', 'Меньше движения', 'Спокойная камера, без вспышек'),
    toggle('flipTurn', 'Крутить модели наоборот', 'Обычно модель идёт за мышью, а с галочкой навстречу ей'),
    toggle('flipWheel', 'Колесо наоборот', 'От себя отдаляет, к себе приближает'),
    toggle('fps', 'Показывать FPS', 'Кадры в секунду в углу экрана'),
    info,
    ...(act.resetLayout
      ? [
          h(
            'div',
            { class: 'opt' },
            h('span', null, h('b', null, 'Раскладка'), layoutDone),
            key('Сбросить раскладку', {
              id: 'layout-reset',
              onclick: () => {
                act.resetLayout?.();
                layoutDone.textContent = 'Готово, панели на своих местах';
              },
            }),
          ),
        ]
      : []),
    h('div', { class: 'opt' }, h('span', null, h('b', null, 'Живой ИИ'), h('small', null, 'Собеседники в «Боге» отвечают сами, нужен ключ API')), key('Настроить', { id: 'btn-ai', onclick: openAi })),
    h('div', { class: 'opt' }, h('span', null, h('b', null, 'Горячие клавиши'), h('small', null, 'Список открывает и клавиша ?')), key('Показать', { id: 'btn-keys', onclick: () => act.keys() })),
  );
}
