import { useState } from 'react';
import { Save } from 'lucide-react';
import { appStore, closeTabsNow, currentTabs, saveTabs } from '../state/app';
import { Modal } from './ui';
import { t, tn } from '../i18n';

/**
 * Asks before tabs with changes that are not saved close: Save (or Save all),
 * Don't save, or Cancel. requestCloseTabs() in state/app.ts opens it.
 */
export function CloseTabsDialog() {
  const { closing } = appStore.use();
  const [busy, setBusy] = useState(false);
  if (!closing) return null;
  const unsaved = currentTabs().filter((tab) => closing.includes(tab.key) && tab.dirty);
  const names = unsaved.map((tab) => tab.template.name.trim() || t('labels.untitled'));
  const cancel = () => {
    if (!busy) appStore.set({ closing: undefined });
  };
  const save = async () => {
    setBusy(true);
    try {
      // A label that does not save keeps its tab open, and the error shows.
      if (await saveTabs(unsaved.map((tab) => tab.key))) closeTabsNow(closing);
    } finally {
      setBusy(false);
    }
  };
  const one = names.length === 1;
  return (
    <Modal
      title={t('labels.new.saveTitle')}
      icon={<Save size={18} />}
      onClose={cancel}
      footer={
        <>
          <button className="btn" onClick={cancel} disabled={busy}>
            {t('common.cancel')}
          </button>
          <button className="btn" onClick={() => closeTabsNow(closing)} disabled={busy}>
            {t('labels.new.dontSave')}
          </button>
          <button className="btn primary" autoFocus disabled={busy} onClick={() => void save()}>
            {one ? t('common.save') : t('tabs.saveAll')}
          </button>
        </>
      }
    >
      {one ? (
        <p style={{ margin: 0 }}>{t('tabs.unsavedOne', { name: names[0] })}</p>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>{tn('tabs.unsavedMany', names.length)}</p>
          <ul className="close-list">
            {names.map((name, i) => (
              <li key={unsaved[i].key}>{name}</li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
