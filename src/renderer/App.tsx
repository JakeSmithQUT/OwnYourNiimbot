import { useEffect } from 'react';
import { BatteryMedium, Bluetooth, CircleAlert, CircleCheck, FilePlus2, Info, Printer as PrinterIcon, Save, Settings as SettingsIcon, Usb } from 'lucide-react';
// The app icon artwork, made by scripts/make-icon.mjs with build/icon.png.
import logoUrl from './logo.svg';
import { appStore, loadSettings, markDirty, requestNewLabel, saveTemplate } from './state/app';
import { isNewLabelKey } from './state/newLabel';
import { usePrinter } from './state/printer';
import { api } from './api';
import { NAV } from './nav';
import { editor } from './editor/EditorController';
import { batteryPercent } from '../printer/client';
import { DesignView } from './views/DesignView';
import { TemplatesView } from './views/TemplatesView';
import { LibraryView } from './views/LibraryView';
import { DataView } from './views/DataView';
import { PrinterView } from './views/PrinterView';
import { HistoryView } from './views/HistoryView';
import { SettingsView } from './views/SettingsView';
import { PrintDialog } from './components/PrintDialog';
import { startRollTracking } from './state/roll';
import { startMcpHandlers } from './mcp/handlers';
import { ConnectDialog } from './components/ConnectDialog';
import { startUpdateTracking, UpdateBanner, UpdatePill } from './components/Updates';
import { WhatsNew } from './components/WhatsNew';
import { LanguageMenu } from './components/LanguageMenu';
import { NewLabelDialog } from './components/NewLabelDialog';
import { t, useLanguage } from './i18n';

export function App() {
  const state = appStore.use();
  const p = usePrinter();
  // A new language mounts the content again, so that every text changes.
  const language = useLanguage();

  useEffect(() => {
    void loadSettings();
    startRollTracking();
    startMcpHandlers();
    startUpdateTracking();
    const offMenu = api.app.onNewLabel(() => requestNewLabel());
    const offContent = editor.onContentChange(() => markDirty());
    return () => {
      offMenu();
      offContent();
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const dark = state.settings.theme === 'dark' || (state.settings.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      root.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [state.settings.theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void saveTemplate();
      } else if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        appStore.set({ printOpen: true });
      } else if (isNewLabelKey(e)) {
        // The File menu has the same shortcut. requestNewLabel does nothing when the dialog is already open.
        e.preventDefault();
        requestNewLabel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const battery = batteryPercent(p.info.batteryLevel);
  const modelName = p.info.model?.name;

  return (
    <div className="app" key={language}>
      <nav className="rail">
        <div className="logo" title="OwnYourNiimbot">
          <img src={logoUrl} alt="OwnYourNiimbot" width={40} height={40} draggable={false} />
        </div>
        {NAV.map((n) => (
          <button key={n.view} className={state.view === n.view ? 'active' : ''} onClick={() => appStore.set({ view: n.view })}>
            <n.icon size={20} />
            {t(n.label)}
          </button>
        ))}
        <div className="spacer" />
        <LanguageMenu />
        <button className={state.view === 'settings' ? 'active' : ''} onClick={() => appStore.set({ view: 'settings' })}>
          <SettingsIcon size={20} />
          {t('app.nav.settings')}
        </button>
      </nav>

      <div className="main">
        <header className="topbar">
          {state.view === 'design' ? (
            <input
              className="title-input"
              value={state.template.name}
              onChange={(e) => appStore.set({ template: { ...state.template, name: e.target.value }, dirty: true })}
              onKeyDown={(e) => e.stopPropagation()}
              aria-label={t('app.labelName')}
            />
          ) : (
            <h1>{t(NAV.find((n) => n.view === state.view)?.label ?? 'app.nav.settings')}</h1>
          )}
          {state.view === 'design' && state.dirty && <span className="muted">{t('app.notSaved')}</span>}
          <div className="grow" />
          {state.view === 'design' && (
            <>
              <button className="btn" onClick={requestNewLabel} title={t('app.newLabelTitle')}>
                <FilePlus2 size={16} /> {t('labels.newLabel')}
              </button>
              <button className="btn" onClick={() => void saveTemplate()} title={t('app.saveTitle')}>
                <Save size={16} /> {t('common.save')}
              </button>
            </>
          )}
          <UpdatePill />
          <button className="printer-pill" onClick={() => (p.connected ? appStore.set({ view: 'printer' }) : appStore.set({ connectOpen: true }))}>
            <span className={`dot${p.connected ? ' on' : ''}`} />
            {p.connected ? (
              <>
                {p.transport?.kind === 'bluetooth' ? <Bluetooth size={14} /> : <Usb size={14} />}
                <span>{modelName ?? p.transport?.name ?? t('app.printer')}</span>
                {battery !== undefined && (
                  <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                    <BatteryMedium size={14} /> {battery}%
                  </span>
                )}
              </>
            ) : (
              <span>{t('app.connectPrinter')}</span>
            )}
          </button>
          <button className="btn primary" onClick={() => appStore.set({ printOpen: true })} title={t('app.printTitle')}>
            <PrinterIcon size={16} /> {t('app.print')}
          </button>
        </header>

        <UpdateBanner />

        <section className="content">
          {state.view === 'design' && <DesignView />}
          {state.view === 'library' && <LibraryView />}
          {state.view === 'templates' && <TemplatesView />}
          {state.view === 'data' && <DataView />}
          {state.view === 'printer' && <PrinterView />}
          {state.view === 'history' && <HistoryView />}
          {state.view === 'settings' && <SettingsView />}
        </section>
      </div>

      {state.printOpen && <PrintDialog onClose={() => appStore.set({ printOpen: false })} />}
      {state.connectOpen && <ConnectDialog onClose={() => appStore.set({ connectOpen: false })} />}
      <NewLabelDialog />
      <WhatsNew />
      {state.toast && (
        <div className={`toast ${state.toast.kind}`}>
          {state.toast.kind === 'error' ? <CircleAlert size={16} /> : state.toast.kind === 'success' ? <CircleCheck size={16} /> : <Info size={16} />}
          {state.toast.text}
        </div>
      )}
    </div>
  );
}
