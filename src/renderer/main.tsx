import { createRoot } from 'react-dom/client';
import { App } from './App';
import { api } from './api';
import { setLanguage, t } from './i18n';
import { isLanguage } from '../i18n/languages';
import { renameUntitled } from './state/app';
import { restoreSession } from './state/session';
import { loadBundledFonts } from './editor/bundledFonts';
import { startDiagnostics } from './state/diagnostics';
import './styles.css';

startDiagnostics();

/**
 * Loads the language before the first render, so that no English text shows
 * first: the language that the user chose, else the language of the system.
 */
async function loadLanguage(): Promise<void> {
  const saved = await api.store.get<{ language?: string }>('settings', 'app').catch(() => null);
  const language = isLanguage(saved?.language) ? saved.language : await api.app.getLanguage().catch(() => undefined);
  const untitled = t('labels.untitled');
  await setLanguage(language);
  // The first empty label was made before the language loaded, so it has the English default name.
  renameUntitled(untitled);
}

// Load the bundled fonts before the first label is drawn, so text sizes are
// measured with the real font. The tabs of the last session open again. Start
// anyway after 4 seconds.
const timeout = new Promise<void>((resolve) => setTimeout(resolve, 4000));
void Promise.race([Promise.all([loadBundledFonts(), loadLanguage().then(restoreSession)]), timeout]).then(() => {
  createRoot(document.getElementById('root')!).render(<App />);
});
