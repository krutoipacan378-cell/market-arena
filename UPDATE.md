# План обновления

Полное задание — семь блоков: график, 3D-лаборатория, новости, «Бог», «Игрок», красота, проверка.
Порядок: 1 → 3 → 4 → 2 → 6 → 5 → 7. Точка возврата: git-тег `before-update`.

## Кто чем владеет (один файл — один автор)
- **Рынок** (`src/sim`, `src/bots`, `src/worker`, `src/core`, `tests`): главный агент.
- **График** (`src/ui/chart`, `src/styles/chart.css`): сабагент «График».
- **Сцена и лаборатория** (`src/render`, `src/lab`, `src/styles/lab.css`): дизайн-сабагент 1.
- **Интерфейс** (остальное в `src/ui`, `src/styles`, `src/main.ts`, `index.html`): дизайн-сабагент 2.

## Контракты
- `src/worker/protocol.ts` — все сообщения между рынком и интерфейсом.
- `src/sim/events/catalog.ts` — 30 событий; `scenarios.ts` — сценарии.
- `src/bots/types.ts` → `NewsItem`.
- `src/ui/theme.ts` — темы и цвета для canvas (`INK` читать в момент рисования).

## Готовность
Состояние каждого блока: `PROGRESS.md`.
