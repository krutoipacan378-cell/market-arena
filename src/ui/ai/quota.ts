import type { AiConfig } from './config';
import { talks } from './pick';

/** Лимиты у моделей раздельные: исчерпанную обходим стороной, пока она не отдохнёт. */
interface Rest {
  until: number;
  /** Сколько раз подряд отказала: счёт сбрасывает удачный ответ. */
  strikes: number;
}
const rests = new Map<string, Rest>();
const FIRST_MS = 30_000;
const DAY_MS = 6 * 3_600_000;
const BUSY_MS = 20_000;
const SLOW_MS = 120_000;
const id = (c: AiConfig, model: string): string => `${c.url} ${c.key} ${model}`;

/** Отказ по лимиту. Сервер иногда говорит, сколько ждать; если нет, ждём всё дольше. */
export function exhausted(c: AiConfig, model: string, detail: string, now = Date.now()): void {
  const strikes = (rests.get(id(c, model))?.strikes ?? 0) + 1;
  const told = /retry(?:Delay)?\D{1,12}([\d.]+)\s*s/i.exec(detail)?.[1];
  // limit: 0 значит, что бесплатно эту модель не дают вовсе.
  const daily = /per ?day|limit: 0\b/i.test(detail);
  const wait = daily ? DAY_MS : Math.max(told ? Number(told) * 1000 + 500 : 0, strikes === 1 && told ? 0 : FIRST_MS * 4 ** Math.min(3, strikes - 1));
  rests.set(id(c, model), { until: now + wait, strikes });
}
export function busy(c: AiConfig, model: string, now = Date.now()): void {
  rests.set(id(c, model), { until: now + BUSY_MS, strikes: rests.get(id(c, model))?.strikes ?? 0 });
}
/** Отвечает, но слишком долго для разговора. */
export function slow(c: AiConfig, model: string, now = Date.now()): void {
  const x = rests.get(id(c, model));
  rests.set(id(c, model), { until: Math.max(x?.until ?? 0, now + SLOW_MS), strikes: x?.strikes ?? 0 });
}
/** Модель есть в списке, но этому ключу или этому вопросу не подходит. */
export function useless(c: AiConfig, model: string, now = Date.now()): void {
  rests.set(id(c, model), { until: now + DAY_MS, strikes: 9 });
}
export const answered = (c: AiConfig, model: string): void => void rests.delete(id(c, model));
/** Сколько мс ещё отдыхает модель. */
export const resting = (c: AiConfig, model: string, now = Date.now()): number => Math.max(0, (rests.get(id(c, model))?.until ?? 0) - now);
export const forget = (): void => rests.clear();

const byNumber = new Intl.Collator('en', { numeric: true });
/** Кого спрашивать по очереди у Gemini. Фоновая работа начинает с лёгких моделей и бережёт лимит выбранной для разговоров. */
export function bench(ids: readonly string[], chosen: string, light: boolean): string[] {
  const fit = ids.filter((x) => talks(x) && /flash|gemma/.test(x)).sort((a, b) => byNumber.compare(b, a));
  const lite = fit.filter((x) => /lite/.test(x));
  const flash = fit.filter((x) => /flash/.test(x) && !/lite/.test(x));
  const gemma = fit.filter((x) => /gemma/.test(x)).slice(0, 2);
  return [...new Set(light ? [...lite, chosen, ...flash, ...gemma] : [chosen, ...lite, ...flash, ...gemma])];
}
