import { createRoot } from 'react-dom/client';
import { App } from './App';
import { startDrive } from './drive';
import { init } from './store';
import '@fontsource-variable/nunito';
import './styles.css';
import { initTheme } from './theme';
initTheme();

init().then(() => {
  // false = on the way to Google's sign-in page; nothing to show.
  if (startDrive()) createRoot(document.getElementById('root')!).render(<App />);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
