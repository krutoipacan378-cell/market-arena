/** Чтение вслух голосом этого компьютера: текст никуда не отправляется. */
let boss = false;

export const canSpeak = (): boolean => 'speechSynthesis' in window;
const russian = (): SpeechSynthesisVoice[] => (canSpeak() ? speechSynthesis.getVoices().filter((v) => v.localService && v.lang.toLowerCase().startsWith('ru')) : []);

export interface Manner {
  readonly woman: boolean;
  readonly pitch: number;
  readonly rate: number;
  /** Обращаются к боссу лично: телевизор в это время молчит. */
  readonly personal?: boolean;
}

/** false: русского голоса на компьютере нет. */
export function speak(text: string, m: Manner): boolean {
  const all = russian();
  if (all.length === 0) return false;
  if (document.hidden || (boss && speechSynthesis.speaking && !m.personal)) return true;
  const u = new SpeechSynthesisUtterance(text);
  u.voice = all[(m.woman ? 0 : 1) % all.length] ?? null;
  u.lang = 'ru-RU';
  u.pitch = m.pitch;
  u.rate = m.rate;
  boss = m.personal === true;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return true;
}

/** Замолчать. Чужую речь не обрывает: телевизор не затыкает помощника. */
export function hush(personal: boolean): void {
  if (canSpeak() && boss === personal) speechSynthesis.cancel();
}
