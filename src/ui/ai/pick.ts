import { CLAUDE_MODEL, type ProviderId } from './config';

/** Картинки, голос, поиск, роботы и агенты разговаривать за персонажа не умеют. */
const MUTE = /embed|whisper|tts|dall-e|image|moderation|transcribe|realtime|audio|veo|imagen|sora|lyria|banana|robotics|computer-use|deep-research|antigravity|codex|aqa|guard|live|search|instruct$/i;
export const talks = (id: string): boolean => !MUTE.test(id);

/** Что предпочесть: от лучшего к запасному. Внутри строки побеждает номер поновее. */
const BEST: Readonly<Record<ProviderId, readonly RegExp[]>> = {
  claude: [new RegExp(`^${CLAUDE_MODEL}$`), /opus/, /./],
  gemini: [/gemini-flash-latest$/, /gemini-[\d.]+-flash$/, /gemini-[\d.]+-flash(?!-lite)/, /flash/, /gemini/, /./],
  openai: [/^gpt-[\d.]+-mini$/, /^gpt-[\d.]+$/, /^gpt/, /./],
  openrouter: [/^google\/gemini-[\d.]+-flash$/, /^anthropic\/claude/, /./],
  groq: [/llama.*70b/, /gpt-oss/, /llama/, /./],
  deepseek: [/chat/, /./],
  custom: [/./],
};
const byNumber = new Intl.Collator('en', { numeric: true });

/** Кого спросить, если любимая модель перегружена: до трёх других, начиная с лёгких версий. */
export function spare(provider: ProviderId, ids: readonly string[], busy: string): string[] {
  const out: string[] = [];
  let left = ids.filter((id) => id !== busy && talks(id));
  while (out.length < 3 && left.length > 0) {
    const id = best(provider, left);
    if (!id) break;
    out.push(id);
    left = left.filter((x) => x !== id);
  }
  return out;
}

export function best(provider: ProviderId, ids: readonly string[]): string {
  const able = ids.filter(talks).sort((a, b) => byNumber.compare(b, a));
  for (const like of BEST[provider]) {
    const id = able.find((x) => like.test(x));
    if (id) return id;
  }
  return '';
}
