/**
 * Как мышь крутит 3D-модели. По умолчанию модель идёт за рукой: потянул вправо — ближний край поехал вправо.
 * Настройки игрока переворачивают вращение и колесо сразу и на арене, и в лаборатории.
 */
export const controls: { turn: 1 | -1; wheel: 1 | -1 } = { turn: 1, wheel: 1 };

export function setControls(o: { readonly flipTurn: boolean; readonly flipWheel: boolean }): void {
  controls.turn = o.flipTurn ? -1 : 1;
  controls.wheel = o.flipWheel ? -1 : 1;
}
