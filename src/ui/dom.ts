type Child = Node | string | null | undefined | false;
type Props = Record<string, string | number | boolean | undefined | null | ((e: never) => void)>;

/** Создать элемент: class, атрибуты, обработчики on*. Текст всегда вставляется как текст. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v as unknown as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c || c === '') el.append(c as Node | string);
  return el;
}

/** Обновить текст, только если он изменился. */
export function txt(el: Element, s: string): void {
  const n = el.firstChild;
  if (n instanceof Text) {
    if (n.data !== s) n.data = s;
  } else el.textContent = s;
}

export function attr(el: Element, name: string, value: string | null): void {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

/** Сдвиг-масштаб полосы без пересчёта раскладки. */
export function bar(el: HTMLElement, share: number): void {
  const v = `scaleX(${Math.max(0, Math.min(1, share)).toFixed(3)})`;
  if (el.style.transform !== v) el.style.transform = v;
}

const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  close: 'M4 4l8 8M12 4l-8 8',
  pause: 'M5.5 3.5v9M10.5 3.5v9',
  play: 'M5 3.2v9.6L12.8 8z',
  gear: 'M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6M10 3.2v3.6M6 9.2v3.6',
  up: 'M4 9.8L8 5.8l4 4',
  down: 'M4 6.2l4 4 4-4',
  back: 'M9.5 3.5L5 8l4.5 4.5',
  next: 'M6.5 3.5L11 8l-4.5 4.5',
  grip: 'M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01',
  news: 'M2.5 3.5h8.5v9h-7a1.5 1.5 0 0 1-1.5-1.5zM11 6.5h2.5V11a1.5 1.5 0 0 1-1.5 1.5M5 6.2h3.5M5 8.4h3.5M5 10.6h2',
  plus: 'M8 3.5v9M3.5 8h9',
  bin: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5',
} as const;

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', `icon${name === 'play' ? ' icon--solid' : ''}`);
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name]);
  s.append(p);
  return s;
}

/** Клавиша-кнопка: подпись и, если есть, горячая клавиша. */
export function key(
  label: string,
  o: { id: string; onclick: () => void; hot?: string; kind?: 'primary' | 'plain' | 'quiet' | 'buy' | 'sell'; aria?: string },
): HTMLButtonElement {
  return h(
    'button',
    {
      type: 'button',
      class: `key key--${o.kind ?? 'plain'}`,
      'data-testid': o.id,
      'aria-label': o.aria,
      'aria-keyshortcuts': o.hot === 'Esc' ? 'Escape' : o.hot,
      onclick: o.onclick,
    },
    h('span', { class: 'key__label' }, label),
    o.hot ? h('kbd', { 'aria-hidden': 'true' }, o.hot) : null,
  );
}
