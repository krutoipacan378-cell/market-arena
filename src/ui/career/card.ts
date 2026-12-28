import type { Debrief } from '../../worker/protocol';
import { niceTicks } from '../chart/canvas';
import { clock, type Fmt, num, pct } from '../format';
import { font, INK } from '../theme';

const W = 1200;
const H = 630;

/** Карточка результата: те же цифры, что в разборе. */
export function drawCard(d: Debrief, fmt: Fmt, title: string, date: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  if (!g) throw new Error('Браузер не умеет рисовать картинки');
  g.fillStyle = INK.ground;
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';
  const text = (s: string, x: number, y: number, px: number, color: string, weight = 400, align: CanvasTextAlign = 'left', max?: number): void => {
    g.font = font(px, weight);
    g.fillStyle = color;
    g.textAlign = align;
    g.fillText(s, x, y, max);
  };
  text('Market Arena', 56, 74, 30, INK.text, 700);
  text(`Симуляция, ${date}`, W - 56, 74, 24, INK.text2, 400, 'right');
  text(title, 56, 142, 34, INK.text, 600, 'left', W - 380);
  if (d.round) text(d.round.passed ? 'Пройдено' : 'Не пройдено', W - 56, 142, 34, d.round.passed ? INK.up : INK.down, 700, 'right');
  const sum = Math.round(d.result);
  text(fmt.money(sum, { sign: true }), 50, 262, 108, sum > 0 ? INK.up : sum < 0 ? INK.down : INK.text, 700);
  text(`${d.rank}-е место из ${d.total}`, W - 56, 258, 38, INK.text, 600, 'right');

  // Кривая прибыли.
  const [top, bottom] = [300, 488];
  let lo = 0;
  let hi = 0;
  for (const p of d.curve) {
    lo = Math.min(lo, p.pnl);
    hi = Math.max(hi, p.pnl);
  }
  if (hi - lo < 100) hi = lo + 100;
  const x = (t: number): number => 56 + (t / Math.max(1, d.curve.at(-1)?.t ?? 1)) * (W - 220);
  const y = (v: number): number => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  g.lineWidth = 1;
  for (const v of niceTicks(lo / 100, hi / 100, 3)) {
    g.strokeStyle = v === 0 ? INK.hair : INK.grid;
    g.beginPath();
    g.moveTo(56, Math.round(y(v * 100)) + 0.5);
    g.lineTo(W - 156, Math.round(y(v * 100)) + 0.5);
    g.stroke();
    text(`${num(v, 0, true)} $`, W - 56, y(v * 100) + 7, 20, INK.text3, 400, 'right');
  }
  g.strokeStyle = INK.you;
  g.lineWidth = 4;
  g.lineJoin = 'round';
  g.beginPath();
  d.curve.forEach((p, i) => (i === 0 ? g.moveTo(x(p.t), y(p.pnl)) : g.lineTo(x(p.t), y(p.pnl))));
  g.stroke();

  const facts: [string, string][] = [
    ['Сделок', num(d.fillCount)],
    ['Прибыльных', d.fillCount > 0 ? pct(d.winShare, 0, false) : 'нет сделок'],
    ['Просадка', fmt.money(d.drawdown)],
    ['Запас к концу', `${num(d.endShares)} (${num(d.endShares - d.startShares, 0, true) || '0'})`],
    ['Время', clock(d.curve.at(-1)?.t ?? 0)],
  ];
  g.fillStyle = INK.line;
  g.fillRect(56, 516, W - 112, 1);
  facts.forEach(([k, v], i) => {
    const cx = 56 + (i * (W - 112)) / facts.length;
    text(k, cx, 552, 21, INK.text2);
    text(v, cx, 590, 30, INK.text, 600, 'left', (W - 112) / facts.length - 14);
  });
  return c;
}

/** Скачать карточку. Файл создаётся в браузере, никуда не отправляется. */
export async function saveCard(d: Debrief, fmt: Fmt, title: string, date: string): Promise<void> {
  const blob = await new Promise<Blob | null>((ok) => drawCard(d, fmt, title, date).toBlob(ok, 'image/png'));
  if (!blob) throw new Error('Картинка не получилась');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `market-arena-${date}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
