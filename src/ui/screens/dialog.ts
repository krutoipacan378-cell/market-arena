import { h, icon } from '../dom';

export interface Sheet {
  readonly el: HTMLDialogElement;
  readonly body: HTMLElement;
  close(): void;
}

/** Окно поверх рынка: нативный dialog, поэтому фокус и Esc работают сами. */
export function sheet(o: {
  id: string;
  title: string;
  wide?: boolean;
  /** Без крестика: выйти можно только кнопками внутри. */
  locked?: boolean;
  onClose?: () => void;
}): Sheet {
  const body = h('div', { class: 'sheet__body' });
  const title = h('h2', { id: `${o.id}-title` }, o.title);
  const el = h('dialog', {
    class: `sheet${o.wide ? ' sheet--wide' : ''}`,
    'aria-labelledby': `${o.id}-title`,
    'data-testid': o.id,
  });
  let open = true;
  const close = (): void => {
    if (!open) return;
    open = false;
    el.close();
    el.remove();
    o.onClose?.();
  };
  el.append(
    h(
      'header',
      { class: 'sheet__head' },
      title,
      o.locked ? null : h('button', { type: 'button', class: 'card__close', 'aria-label': 'Закрыть', 'data-testid': `${o.id}-close`, onclick: close }, icon('close')),
    ),
    body,
  );
  el.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (!o.locked) close();
  });
  el.addEventListener('click', (e) => {
    if (e.target === el && !o.locked) close();
  });
  if (o.locked) {
    // Chrome разрешает отменить закрытие по Esc только несколько раз подряд, поэтому гасим саму клавишу.
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') e.preventDefault();
    });
    el.addEventListener('close', () => {
      if (open && el.isConnected) el.showModal();
    });
  }
  document.body.append(el);
  el.showModal();
  return { el, body, close };
}
