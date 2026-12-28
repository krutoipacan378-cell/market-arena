/** Горячая клавиша: что нажать, что будет, как это назвать в списке. */
export interface Hotkey {
  /** KeyboardEvent.code (не зависит от раскладки) или KeyboardEvent.key для знаков вроде «?». */
  readonly codes: readonly string[];
  /** Подпись клавиши в списке. */
  readonly keys: string;
  readonly what: string;
  /** Срабатывать ли, пока клавишу держат. По умолчанию нет. */
  readonly repeat?: boolean;
  /** Клавиша занята только когда это верно, иначе её получит следующая группа. */
  when?(): boolean;
  run(e: KeyboardEvent): void;
}

/**
 * Все клавиши игры. Группу добавляет тот, кто за неё отвечает: приложение, режим, экран.
 * Поздние группы важнее ранних, поэтому режим может перехватить общую клавишу.
 */
export class Hotkeys {
  private readonly groups = new Map<string, readonly Hotkey[]>();

  /** Добавить или заменить группу; null убирает её. */
  set(name: string, keys: readonly Hotkey[] | null): void {
    this.groups.delete(name);
    if (keys && keys.length > 0) this.groups.set(name, keys);
  }

  /** true — клавиша сработала. */
  handle(e: KeyboardEvent): boolean {
    for (const keys of [...this.groups.values()].reverse()) {
      for (const k of keys) {
        if (!k.codes.includes(e.code) && !k.codes.includes(e.key)) continue;
        if (k.when && !k.when()) continue;
        if (!e.repeat || k.repeat) k.run(e);
        return true;
      }
    }
    return false;
  }

  list(): readonly (readonly [string, readonly Hotkey[]])[] {
    return [...this.groups];
  }
}

/** Клавиши, которые живут на самих панелях: их слушает не таблица, а элемент в фокусе. */
export const PANEL_KEYS: readonly { readonly keys: string; readonly what: string }[] = [
  { keys: '← →', what: 'График: двигать указатель по свечам' },
  { keys: '← ↑ ↓ →', what: 'Ручка панели: переставить её' },
  { keys: '← ↑ ↓ →', what: 'Граница панелей: изменить размер' },
];
