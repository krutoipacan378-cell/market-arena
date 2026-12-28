import './styles/tokens.css';
import './styles/controls.css';
import './styles/layout.css';
import './styles/panels.css';
import './styles/modes.css';
import './styles/screens.css';
import './styles/menu.css';
import './styles/career.css';
import './styles/news.css';
import './styles/god.css';
import './styles/desk.css';
import './styles/corp.css';
import { App } from './ui/app';

// Холсты рисуют тем же шрифтом, поэтому сначала шрифт, но не дольше секунды.
const fonts = Promise.all([document.fonts.load('400 14px Onest', '0'), document.fonts.load('400 14px Onest', 'Я')]);
void Promise.race([fonts, new Promise((r) => setTimeout(r, 1000))]).finally(() => {
  const mount = document.querySelector<HTMLElement>('#app');
  if (mount) new App(mount);
});
