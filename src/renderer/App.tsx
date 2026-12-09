import { useEffect, useState } from 'react';
import { BatteryMedium, Bluetooth, CircleAlert, CircleCheck, FilePlus2, Info, Pencil, Printer as PrinterIcon, Save, SaveAll, Settings as SettingsIcon, Usb } from 'lucide-react';
// The app icon artwork, made by scripts/make-icon.mjs with build/icon.png. The dev build has a warm tile.
import logoUrl from './logo.svg';
import devLogoUrl from './logo-dev.svg';
import { appStore, hasUnsavedTabs, loadSettings, markDirty, requestNewLabel, saveAllTabs, saveTemplate, tabKey, tabMenu, toast } from './state/app';
import { startSessionSaving } from './state/session';
import { isNewLabelKey } from './state/newLabel';
import { tabShortcut } from './editor/shortcuts';
import { usePrinter } from './state/printer';
import { api } from './api';
import { logEvent } from './state/diagnostics';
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
import { CloseTabsDialog } from './components/CloseTabsDialog';
import { t, useLanguage } from './i18n';

/** Save all: saves every open label with changes that are not saved. */
function saveAll(): Promise<void> {
  return saveAllTabs().catch((err: unknown) => toast((err as Error).message, 'error'));
}

/** True in the dev build that installs next to the release (electron-builder.dev.yml). */
function useDevChannel(): boolean {
  const [dev, setDev] = useState(false);
  useEffect(() => {
    void api.app
      .info()
      .then((info) => setDev(info.channel === 'dev'))
      .catch(() => undefined);
  }, []);
  return dev;
}

export function App() {
  const state = appStore.use();
  const p = usePrinter();
  // A new language mounts the content again, so that every text changes.
  const language = useLanguage();

  // The page that shows, for the troubleshooting log.
  useEffect(() => logEvent('info', `View: ${state.view}`), [state.view]);

  useEffect(() => {
    void loadSettings();
    startRollTracking();
    startMcpHandlers();
    startUpdateTracking();
    startSessionSaving();
    const offMenu = api.app.onNewLabel(() => requestNewLabel());
    const offSaveAll = api.app.onSaveAll(() => void saveAll());
    const offTabs = api.app.onTabCommand((type) => tabMenu({ type }));
    const offContent = editor.onContentChange(() => markDirty());
    return () => {
      offMenu();
      offSaveAll();
      offTabs();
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
      const inDialog = Boolean((e.target as HTMLElement | null)?.closest?.('[role="dialog"]'));
      const tab = tabShortcut(e);
      if (tab) {
        // The tab shortcuts work on every page, but not in a dialog. Prevented here, so that the menu item does not run them again.
        e.preventDefault();
        if (!inDialog) tabKey(tab);
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!appStore.get().closing) void saveTemplate().catch((err: unknown) => toast((err as Error).message, 'error'));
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

  const dev = useDevChannel();
  const unsaved = hasUnsavedTabs();
  const battery = batteryPercent(p.info.batteryLevel);
  const modelName = p.info.model?.name;

  return (
    <div className="app" key={language}>
      <nav className="rail">
        <div className="logo" title={dev ? 'OwnYourNiimbot Dev' : 'OwnYourNiimbot'}>
          <img src={dev ? devLogoUrl : logoUrl} alt={dev ? 'OwnYourNiimbot Dev' : 'OwnYourNiimbot'} width={40} height={40} draggable={false} />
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
            // The name of the active label. It has its own colour and a pencil, so that it reads as the place to rename the label (the tabs only show the name).
            <label className="title-edit" title={t('app.labelName')}>
              <input
                className="title-input"
                value={state.template.name}
                maxLength={200}
                spellCheck={false}
                onChange={(e) => appStore.set({ template: { ...state.template, name: e.target.value }, dirty: true })}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  // Enter and Escape end the change of the name.
                  if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
                }}
                aria-label={t('app.labelName')}
              />
              <Pencil size={14} aria-hidden="true" />
            </label>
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
              <button className="btn" onClick={() => void saveTemplate().catch((err: unknown) => toast((err as Error).message, 'error'))} title={t('app.saveTitle')}>
                <Save size={16} /> {t('common.save')}
              </button>
              <button className="btn" onClick={() => void saveAll()} disabled={!unsaved} title={t('app.saveAllTitle')}>
                <SaveAll size={16} /> {t('tabs.saveAll')}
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
      <CloseTabsDialog />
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
