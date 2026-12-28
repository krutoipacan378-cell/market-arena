import { EVENTS } from '../../../sim/events/catalog';
import type { Scenario, ScenarioStep } from '../../../sim/events/scenarios';

const KEY = 'market-arena:scenarios:v1';
export const MAX_AT = 900;
export const MAX_STEPS = 24;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Привести шаг к допустимым пределам события. */
export function fitStep(s: ScenarioStep): ScenarioStep {
  const spec = EVENTS.find((e) => e.id === s.event);
  const [lo, hi] = spec?.range ?? [1, 300];
  return {
    event: s.event,
    at: Math.max(0, Math.min(MAX_AT, Math.round(s.at))),
    power: Math.round(Math.max(0.1, Math.min(1, s.power)) * 100) / 100,
    seconds: Math.max(lo, Math.min(hi, Math.round(s.seconds))),
  };
}

function read(v: unknown): Scenario | null {
  const s = v as Partial<Scenario> | null;
  if (typeof s !== 'object' || s === null || typeof s.id !== 'string' || typeof s.name !== 'string' || !Array.isArray(s.steps)) return null;
  const steps = (s.steps as Partial<ScenarioStep>[])
    .filter((x): x is ScenarioStep => EVENTS.some((e) => e.id === x?.event) && isNum(x.at) && isNum(x.power) && isNum(x.seconds))
    .slice(0, MAX_STEPS)
    .map(fitStep);
  return { id: s.id, name: s.name.slice(0, 40), about: typeof s.about === 'string' ? s.about.slice(0, 200) : '', steps };
}

/** Свои сценарии игрока. */
export class ScenarioStore {
  private items: Scenario[] = [];

  constructor() {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      if (Array.isArray(raw)) this.items = raw.map(read).filter((s) => s !== null);
    } catch {
      this.items = [];
    }
  }

  get list(): readonly Scenario[] {
    return this.items;
  }

  /** false — браузер не дал сохранить: сценарий останется до закрытия вкладки. */
  put(s: Scenario): boolean {
    const i = this.items.findIndex((x) => x.id === s.id);
    if (i < 0) this.items.push(s);
    else this.items[i] = s;
    return this.save();
  }

  remove(id: string): void {
    this.items = this.items.filter((x) => x.id !== id);
    this.save();
  }

  private save(): boolean {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.items));
      return true;
    } catch {
      return false;
    }
  }
}
