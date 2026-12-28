export type ProviderId = 'claude' | 'openai' | 'gemini' | 'openrouter' | 'groq' | 'deepseek' | 'custom';

export interface Provider {
  readonly id: ProviderId;
  readonly name: string;
  /** Адрес API в формате OpenAI; у Claude свой формат. */
  readonly url: string;
  /** Где берут ключ. */
  readonly site: string;
}

export const PROVIDERS: readonly Provider[] = [
  { id: 'claude', name: 'Claude', url: 'https://api.anthropic.com', site: 'platform.claude.com' },
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1', site: 'platform.openai.com' },
  { id: 'gemini', name: 'Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', site: 'aistudio.google.com' },
  { id: 'openrouter', name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', site: 'openrouter.ai' },
  { id: 'groq', name: 'Groq', url: 'https://api.groq.com/openai/v1', site: 'console.groq.com' },
  { id: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com', site: 'platform.deepseek.com' },
  { id: 'custom', name: 'Другой адрес', url: 'http://localhost:11434/v1', site: '' },
];
export const provider = (id: ProviderId): Provider => PROVIDERS.find((p) => p.id === id) as Provider;
export const CLAUDE_MODEL = 'claude-opus-5-6';

export interface AiConfig {
  readonly provider: ProviderId;
  readonly url: string;
  readonly key: string;
  readonly model: string;
}

const KEY = 'market-arena:ai';

/** Ключ лежит отдельно от сохранений игры, чтобы не попасть туда случайно. */
export class AiStore {
  private now: AiConfig | null = null;

  constructor() {
    for (const s of ['localStorage', 'sessionStorage'] as const) {
      try {
        const o = JSON.parse(window[s].getItem(KEY) ?? 'null') as Partial<AiConfig> | null;
        if (o && PROVIDERS.some((p) => p.id === o.provider) && typeof o.url === 'string' && typeof o.key === 'string' && typeof o.model === 'string') {
          this.now = o as AiConfig;
          return;
        }
      } catch {
        // Хранилище закрыто или испорчено: ключ просто спросим снова.
      }
    }
  }

  private readonly watchers = new Set<() => void>();

  /** Звать, когда ИИ включили, сменили или выключили. Возвращает отписку. */
  watch(fn: () => void): () => void {
    this.watchers.add(fn);
    return () => void this.watchers.delete(fn);
  }

  get config(): AiConfig | null {
    return this.now;
  }

  /** Сменить только модель и сохранить там же, где лежал ключ. */
  swap(model: string): void {
    if (!this.now) return;
    let keep = true;
    try {
      keep = localStorage.getItem(KEY) !== null;
    } catch {
      // Хранилище закрыто: сохранять всё равно негде.
    }
    this.set({ ...this.now, model }, keep);
  }

  /** keep: помнить и после закрытия вкладки. */
  set(c: AiConfig | null, keep = true): void {
    this.now = c;
    try {
      localStorage.removeItem(KEY);
      sessionStorage.removeItem(KEY);
      if (c) (keep ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(c));
    } catch {
      // Без хранилища ключ живёт до закрытия вкладки.
    }
    for (const fn of [...this.watchers]) fn();
  }
}
export const ai = new AiStore();
