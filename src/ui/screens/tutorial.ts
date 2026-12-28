import { attr, bar, h, icon, key, txt } from '../dom';
import { sheet } from './dialog';
import { askFigure, bidFigure, type Figure, riskFigure, spreadFigure, tryFigure } from './tutorial-figures';

const STEP_S = 12;

const STEPS: readonly { title: string; text: string; figure: () => Figure }[] = [
  {
    title: 'Покупка (bid)',
    text: 'Bid: самая высокая цена, по которой у тебя готовы купить прямо сейчас. Хочешь продать сразу, получишь её.',
    figure: bidFigure,
  },
  {
    title: 'Продажа (ask)',
    text: 'Ask: самая низкая цена, по которой тебе готовы продать. Хочешь купить сразу, заплатишь её.',
    figure: askFigure,
  },
  {
    title: 'Спред',
    text: 'Разница между ними и есть спред. Маркет-мейкер ставит обе цены: покупает дешевле, продаёт дороже, а разницу забирает себе.',
    figure: spreadFigure,
  },
  {
    title: 'Риск запаса',
    text: 'Пока акции у тебя, их цена меняется. Набрал много, цена упала, и прибыль со спреда исчезла. Не копи лишнего. Подвигай цену.',
    figure: riskFigure,
  },
  {
    title: 'Попробуй сам',
    text: 'Сузишь цены: сделок больше, но прибыль с каждой меньше. Расширишь: наоборот. Найди середину.',
    figure: tryFigure,
  },
];

/** Обучение: пять шагов примерно по 12 секунд. */
export function openTutorial(act: { play(): void; closed(): void }): void {
  let at = -1;
  let t = 0;
  let paused = false;
  let last = performance.now();
  let raf = 0;
  let figure: Figure | null = null;
  const s = sheet({
    id: 'tutorial',
    title: 'Обучение',
    onClose: () => {
      cancelAnimationFrame(raf);
      act.closed();
    },
  });
  const fills = STEPS.map(() => h('i', null));
  const marks = STEPS.map((st, i) =>
    h('button', { type: 'button', 'aria-label': `Шаг ${i + 1}: ${st.title}`, 'data-testid': `tutorial-step-${i + 1}`, onclick: () => go(i) }, h('span', null, fills[i])),
  );
  const title = h('h3', { 'aria-live': 'polite', 'data-testid': 'tutorial-title' }, ' ');
  const text = h('p', { class: 'teach__text' }, ' ');
  const slot = h('div', { class: 'teach__fig' });
  const hold = h('button', { type: 'button', class: 'top__settings', 'aria-label': 'Пауза', 'data-testid': 'tutorial-pause', onclick: () => pause(!paused) }, icon('pause'));
  const back = key('Назад', { id: 'tutorial-back', onclick: () => go(at - 1) });
  const next = key('Дальше', { id: 'tutorial-next', kind: 'primary', onclick: () => (at === STEPS.length - 1 ? finish() : go(at + 1)) });
  const skip = key('Пропустить', { id: 'tutorial-skip', kind: 'quiet', onclick: () => s.close() });

  const finish = (): void => {
    s.close();
    act.play();
  };
  const pause = (on: boolean): void => {
    paused = on;
    hold.replaceChildren(icon(on ? 'play' : 'pause'));
    attr(hold, 'aria-label', on ? 'Продолжить' : 'Пауза');
  };
  const go = (i: number): void => {
    const st = STEPS[i];
    if (!st) return;
    at = i;
    t = 0;
    figure = st.figure();
    slot.replaceChildren(h('span', { class: 'teach__tag' }, 'Пример'), figure.el);
    txt(title, st.title);
    txt(text, st.text);
    marks.forEach((m, k) => attr(m, 'aria-current', k === i ? 'step' : null));
    fills.forEach((f, k) => bar(f, k < i ? 1 : 0));
    back.disabled = i === 0;
    const end = i === STEPS.length - 1;
    txt(next.firstElementChild as HTMLElement, end ? 'Играть на лёгком' : 'Дальше');
    skip.hidden = end;
  };
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (paused || document.hidden) return;
    t += dt;
    figure?.tick?.(t);
    const f = fills[at];
    if (f) bar(f, t / STEP_S);
    // Последний шаг не закрывается сам: можно играть с ним сколько угодно.
    if (t >= STEP_S && at < STEPS.length - 1) go(at + 1);
  };

  s.body.append(h('div', { class: 'teach__time' }, h('div', { class: 'teach__steps' }, ...marks), hold), slot, title, text);
  s.el.append(h('footer', { class: 'sheet__foot' }, next, back, skip));
  s.el.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (e.code === 'ArrowRight' && at < STEPS.length - 1) go(at + 1);
    if (e.code === 'ArrowLeft') go(at - 1);
  });
  go(0);
  next.focus();
  raf = requestAnimationFrame(frame);
}
