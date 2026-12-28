/** Открытая вкладка сама не узнает, что игру обновили: сверяем имя сборки с тем, что лежит на сайте. */
const EVERY_MS = 3 * 60_000;
const TRIED = 'market-arena:fresh';
const build = (d: Document): string => d.querySelector('script[type="module"][src]')?.getAttribute('src') ?? '';

/** idle: игрок в меню, и перезагрузка ничего не сотрёт. tell: сказать о новой версии посреди игры. */
export function watchVersion(idle: () => boolean, tell: (text: string) => void): void {
  const mine = build(document);
  let next = '';
  let at = 0;
  let told = false;
  const look = async (): Promise<void> => {
    if (document.hidden) return;
    if (!next && performance.now() - at > EVERY_MS) {
      at = performance.now();
      try {
        const r = await fetch(location.pathname, { cache: 'no-store' });
        const theirs = r.ok ? build(new DOMParser().parseFromString(await r.text(), 'text/html')) : '';
        if (theirs && theirs !== mine) next = theirs;
      } catch {
        // Нет сети: играем в то, что есть.
      }
    }
    if (!next) return;
    if (idle()) {
      try {
        // Сервер может ещё отдавать старую страницу: ради одной версии перезагружаемся один раз.
        if (sessionStorage.getItem(TRIED) === next) return;
        sessionStorage.setItem(TRIED, next);
      } catch {
        return;
      }
      location.reload();
    } else if (!told) {
      told = true;
      tell('Вышла новая версия. Выйди в меню, и игра обновится сама.');
    }
  };
  at = performance.now() - EVERY_MS + 5000;
  window.setInterval(() => void look(), 2000);
}
