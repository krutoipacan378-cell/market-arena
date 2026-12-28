import { h } from '../dom';
import { type Hotkeys, PANEL_KEYS } from '../hotkeys';
import { sheet } from './dialog';

/** Окно со списком горячих клавиш. */
export function openKeys(hotkeys: Hotkeys): void {
  const s = sheet({ id: 'keys', title: 'Горячие клавиши' });
  const row = (keys: string, what: string): HTMLElement =>
    h('div', null, h('dt', null, ...keys.split(' ').map((k) => h('kbd', null, k))), h('dd', null, what));
  const group = (name: string, keys: readonly { keys: string; what: string }[]): HTMLElement =>
    h('section', null, h('h3', null, name), h('dl', { class: 'keylist' }, ...keys.map((k) => row(k.keys, k.what))));
  s.body.append(
    ...[...hotkeys.list()].reverse().map(([name, keys]) => group(name, keys)),
    group('Панели, когда они в фокусе', PANEL_KEYS),
    h('p', { class: 'card__hint' }, 'Буквы работают в любой раскладке: важно место клавиши, а не то, что на ней написано.'),
  );
}
