import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Loader2, Printer as PrinterIcon, TriangleAlert } from 'lucide-react';
import { Modal, Field, NumberInput, Check } from './ui';
import { appStore, captureTemplate, currentTabs, labelThumbnail, toast, updateSettings } from '../state/app';
import { activeModel, activeVariant, usePrinter } from '../state/printer';
import { buildPrintImage, monoToCanvas } from '../editor/render';
import type { RecordContext } from '../editor/placeholders';
import type { Dataset } from '../editor/template';
import { LABEL_TYPE_NAMES, labelTypeName } from '../../printer/protocol';
import { MODELS, PRINT_VARIANTS, printheadDots, type PrintVariant } from '../../printer/models';
import { MAX_LABELS_PER_JOB, type PrintPage, type PrintProgress } from '../../printer/client';
import { api, newId } from '../api';
import { PrintAreaOverlay } from './PrintAreaOverlay';
import { rollEditorSize, rollPrintArea, rollPrintRotation, rotateAreaForPrint, rollStore } from '../state/roll';
import { t, tn, tr } from '../i18n';

const BUILT_INS = new Set(['date', 'time', 'datetime', 'index']);

function placeholderNames(json: unknown): string[] {
  const text = JSON.stringify(json);
  const names = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
    const n = m[1].trim().toLowerCase();
    if (!BUILT_INS.has(n) && !n.startsWith('date:')) names.add(n);
  }
  return [...names];
}

export interface HistoryEntry {
  id: string;
  time: number;
  name: string;
  labels: number;
  modelName: string;
  thumbnail?: string;
  template: ReturnType<typeof captureTemplate>;
}

/** The label and data of a tab, as they are when the print dialog opens. The active tab has the newest content of the editor. */
function printSource(key: string, active: string): { template: ReturnType<typeof captureTemplate>; dataset: Dataset | undefined; active: boolean } {
  if (key === active) return { template: captureTemplate(), dataset: appStore.get().dataset, active: true };
  const tab = currentTabs().find((item) => item.key === key);
  if (!tab) return { template: captureTemplate(), dataset: appStore.get().dataset, active: true };
  return { template: tab.template, dataset: tab.dataset, active: false };
}

export function PrintDialog(props: { onClose: () => void }) {
  const { settings, activeTab } = appStore.use();
  const p = usePrinter();
  // The active tab prints, unless the user chooses another open label.
  const [tabKey, setTabKey] = useState(activeTab);
  const [openTabs] = useState(() => currentTabs());
  const source = useMemo(() => printSource(tabKey, appStore.get().activeTab), [tabKey]);
  const { template, dataset } = source;
  const connectedModel = p.info.model;
  const [modelName, setModelName] = useState(activeModel().name);
  const model = connectedModel ?? MODELS.find((m) => m.name === modelName) ?? activeModel();

  const fields = useMemo(() => placeholderNames(template.canvas), [template]);
  const dataColumns = new Set((dataset?.columns ?? []).map((c) => c.trim().toLowerCase()));
  const usesData = Boolean(dataset && fields.some((f) => dataColumns.has(f)));
  const missingFields = fields.filter((f) => !dataColumns.has(f));
  const hasSerial = JSON.stringify(template.canvas).includes('"kind":"serial"');

  const rowCount = dataset?.rows.length ?? 0;
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(Math.max(1, rowCount));
  const [labelCount, setLabelCount] = useState(1);
  const [copies, setCopies] = useState(1);
  const [density, setDensity] = useState(settings.densityByModel[model.name] ?? model.density.default);
  const { roll } = rollStore.use();
  const rollSize = roll ? rollEditorSize(roll) : undefined;
  const sizeMismatch = rollSize && (Math.abs(rollSize.widthMm - template.widthMm) >= 0.5 || Math.abs(rollSize.heightMm - template.heightMm) >= 0.5);
  const preferredType = roll?.labelType && model.paperTypes.includes(roll.labelType) ? roll.labelType : template.labelType;
  const defaultType = model.paperTypes.includes(preferredType) ? preferredType : (model.paperTypes[0] ?? 1);
  const [labelType, setLabelType] = useState(defaultType);
  const [variant, setVariant] = useState<'auto' | PrintVariant>(settings.variant);
  const [flip, setFlip] = useState(settings.flip180);
  const printRotation = rollPrintRotation(template.widthMm, template.heightMm, roll, template.rollProfileBarcode);
  const editorArea = rollPrintArea(template.widthMm, template.heightMm, model, flip, roll, template.rollProfileBarcode);
  const previewArea = rotateAreaForPrint(editorArea, template.widthMm, template.heightMm, printRotation);
  const previewWidthMm = printRotation ? template.heightMm : template.widthMm;
  const previewHeightMm = printRotation ? template.widthMm : template.heightMm;
  const [previewIndex, setPreviewIndex] = useState(0);
  const [progress, setProgress] = useState<PrintProgress | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const previewRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    setDensity(Math.min(model.density.max, Math.max(model.density.min, settings.densityByModel[model.name] ?? model.density.default)));
  }, [model.name]);

  // Another label: start again with its rows and label type.
  const firstSource = useRef(true);
  useEffect(() => {
    if (firstSource.current) {
      firstSource.current = false;
      return;
    }
    setFrom(1);
    setTo(Math.max(1, rowCount));
    setLabelCount(1);
    setPreviewIndex(0);
    setLabelType(defaultType);
    setError(undefined);
  }, [source]);

  const records = useMemo<RecordContext[]>(() => {
    const now = new Date();
    if (usesData && dataset) {
      const a = Math.max(1, Math.min(from, rowCount));
      const b = Math.max(a, Math.min(to, rowCount));
      const out: RecordContext[] = [];
      for (let i = a - 1; i < b; i++) {
        const row: Record<string, string> = {};
        dataset.columns.forEach((c, j) => (row[c] = dataset.rows[i]?.[j] ?? ''));
        out.push({ index: out.length, row, now });
      }
      return out;
    }
    const n = hasSerial ? Math.max(1, Math.min(9999, labelCount)) : 1;
    return Array.from({ length: n }, (_, i) => ({ index: i, now }));
  }, [usesData, dataset, from, to, rowCount, hasSerial, labelCount]);

  const total = records.length * copies;
  const effectiveVariant = variant === 'auto' ? activeVariant(model) : variant;

  useEffect(() => {
    let cancelled = false;
    const idx = Math.min(previewIndex, records.length - 1);
    void buildPrintImage(template, model, records[idx] ?? { index: 0 }, { threshold: settings.threshold, printRotation }).then(({ printPreview }) => {
      if (cancelled || !previewRef.current) return;
      previewRef.current.replaceChildren(monoToCanvas(printPreview));
    });
    return () => {
      cancelled = true;
    };
  }, [template, model, records, previewIndex, settings.threshold, printRotation]);

  const doPrint = async () => {
    setError(undefined);
    if (total > MAX_LABELS_PER_JOB) {
      setError(t('print.tooMany', { max: MAX_LABELS_PER_JOB.toLocaleString('en-AU') }));
      return;
    }
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      // Each page is rendered just before the printer needs it.
      const pages: PrintPage[] = records.map((rec) => ({
        image: async () => (await buildPrintImage(template, model, rec, { threshold: settings.threshold, flip180: flip, printRotation })).mono,
        copies,
      }));
      updateSettings({ densityByModel: { ...settings.densityByModel, [model.name]: density }, flip180: flip });
      await p.print(
        { pages, density, labelType, variant: effectiveVariant, headDots: printheadDots(model) },
        setProgress,
        ctrl.signal,
      );
      // A label from another tab has no new picture from the editor.
      const thumbnail = source.active ? template.thumbnail : ((await labelThumbnail(template)) ?? template.thumbnail);
      const entry: HistoryEntry = {
        id: newId(),
        time: Date.now(),
        name: template.name,
        labels: total,
        modelName: model.name,
        thumbnail,
        template: { ...template, dataset: dataset && dataset.rows.length <= 5000 ? dataset : undefined, thumbnail: undefined },
      };
      void api.store.put('history', entry.id, entry);
      toast(tn('print.printed', total), 'success');
      props.onClose();
    } catch (err) {
      const e = err as Error;
      setError(e.name === 'AbortError' ? t('print.cancelled') : e.message);
    } finally {
      setBusy(false);
      abortRef.current = undefined;
    }
  };

  const savePng = async () => {
    const { printPreview } = await buildPrintImage(template, model, records[Math.min(previewIndex, records.length - 1)] ?? { index: 0 }, { threshold: settings.threshold, printRotation });
    const data = monoToCanvas(printPreview).toDataURL('image/png').split(',')[1];
    await api.files.save({ defaultName: `${template.name || 'label'}.png`, filters: [{ name: t('print.pngFile'), extensions: ['png'] }], data, encoding: 'base64' });
  };

  const unsupported = model.protocol !== 'niimbot';
  const pct = progress && progress.total ? Math.round((progress.printed / progress.total) * 100) : 0;

  return (
    <Modal
      title={t('print.title')}
      icon={<PrinterIcon size={18} />}
      wide
      onClose={() => {
        if (busy) abortRef.current?.abort();
        else props.onClose();
      }}
      footer={
        <>
          <button className="btn ghost" onClick={() => void savePng()} disabled={busy}>
            <Download size={15} /> {t('print.savePng')}
          </button>
          <div style={{ flex: 1 }} />
          {busy ? (
            <button className="btn danger" onClick={() => abortRef.current?.abort()}>
              {t('common.cancel')}
            </button>
          ) : (
            <button className="btn" onClick={props.onClose}>
              {t('common.close')}
            </button>
          )}
          {p.connected ? (
            <button className="btn primary" disabled={busy || unsupported || records.length === 0} onClick={() => void doPrint()}>
              {busy ? <Loader2 size={15} className="spin" /> : <PrinterIcon size={15} />}
              {tn('print.printButton', total)}
            </button>
          ) : (
            <button className="btn primary" onClick={() => appStore.set({ connectOpen: true })}>
              {t('print.connect')}
            </button>
          )}
        </>
      }
    >
      <div className="print-layout">
        <div>
          <div className="preview-box">
            <div className="preview-frame">
              <div ref={previewRef} />
              <PrintAreaOverlay widthMm={previewWidthMm} heightMm={previewHeightMm} area={previewArea} />
            </div>
            {previewArea.clipped && <p className="muted small-note">{t('print.shaded')}</p>}
            {records.length > 1 && (
              <div className="btn-row">
                <button className="btn small icon" disabled={previewIndex === 0} onClick={() => setPreviewIndex(previewIndex - 1)}>
                  <ChevronLeft size={15} />
                </button>
                <span className="muted">{t('print.previewIndex', { number: Math.min(previewIndex, records.length - 1) + 1, total: records.length })}</span>
                <button className="btn small icon" disabled={previewIndex >= records.length - 1} onClick={() => setPreviewIndex(previewIndex + 1)}>
                  <ChevronRight size={15} />
                </button>
              </div>
            )}
            <small className="muted">{t('print.previewNote', { dpi: model.dpi })}</small>
          </div>
          {busy && progress && (
            <div style={{ marginTop: 14 }}>
              <div className="progress">
                <div style={{ width: `${pct}%` }} />
              </div>
              <p className="muted">{t('print.progress', { message: progress.message, printed: progress.printed, total: progress.total })}</p>
            </div>
          )}
          {error && (
            <div className="notice error" style={{ marginTop: 14 }}>
              <TriangleAlert size={16} /> {error}
            </div>
          )}
        </div>

        <div>
          {openTabs.length > 1 && (
            <Field label={t('print.whichLabel')}>
              <select value={tabKey} disabled={busy} onChange={(e) => setTabKey(e.target.value)}>
                {openTabs.map((tab) => (
                  <option key={tab.key} value={tab.key}>
                    {[tab.template.name.trim() || t('labels.untitled'), `${tab.template.widthMm} × ${tab.template.heightMm} mm`, tab.dirty ? t('app.notSaved') : ''].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {!connectedModel && (
            <Field label={t('print.model')} hint={t('print.modelHint')}>
              <select value={modelName} onChange={(e) => setModelName(e.target.value)}>
                {MODELS.filter((m) => m.protocol === 'niimbot').map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {connectedModel && (
            <p className="muted" style={{ marginTop: 0 }}>
              {tr(p.transport?.kind === 'bluetooth' ? 'print.connectedBluetooth' : 'print.connectedUsb', { b: (s) => <strong>{s}</strong> }, { model: connectedModel.name })}
            </p>
          )}
          {sizeMismatch && roll && rollSize && (
            <div className="notice warn">
              {t('print.sizeMismatch', { rollWidth: rollSize.widthMm, rollHeight: rollSize.heightMm, width: template.widthMm, height: template.heightMm })}
            </div>
          )}
          {unsupported && <div className="notice warn">{t('print.unsupported', { model: model.name, protocol: model.protocol })}</div>}

          {usesData && dataset ? (
            <Field label={t('print.dataRows', { count: rowCount, name: dataset.name })}>
              <div className="field-row">
                <label className="sub-field">
                  <small className="muted">{t('print.rowFrom')}</small>
                  <NumberInput value={from} min={1} max={rowCount} step={1} decimals={0} onChange={(v) => setFrom(Math.round(v))} />
                </label>
                <label className="sub-field">
                  <small className="muted">{t('print.rowTo')}</small>
                  <NumberInput value={to} min={1} max={rowCount} step={1} decimals={0} onChange={(v) => setTo(Math.round(v))} />
                </label>
              </div>
            </Field>
          ) : hasSerial ? (
            <Field label={t('print.serialCount')}>
              <NumberInput value={labelCount} min={1} max={9999} step={1} decimals={0} onChange={(v) => setLabelCount(Math.round(v))} />
            </Field>
          ) : null}
          {missingFields.length > 0 && (
            <div className="notice warn">{t('print.missingFields', { fields: missingFields.map((f) => `{{${f}}}`).join(', ') })}</div>
          )}

          <Field label={t('print.copies')}>
            <NumberInput value={copies} min={1} max={999} step={1} decimals={0} onChange={(v) => setCopies(Math.round(v))} />
          </Field>
          <Field label={t('print.density', { density, min: model.density.min, max: model.density.max })}>
            <input type="range" min={model.density.min} max={model.density.max} step={1} value={density} onChange={(e) => setDensity(Number(e.target.value))} />
          </Field>
          <Field label={t('print.labelType')}>
            <select value={labelType} onChange={(e) => setLabelType(Number(e.target.value))}>
              {(model.paperTypes.length ? model.paperTypes : Object.keys(LABEL_TYPE_NAMES).map(Number)).map((type) => (
                <option key={type} value={type}>
                  {labelTypeName(type) ?? t('print.labelTypeNumber', { type })}
                </option>
              ))}
            </select>
          </Field>
          <details>
            <summary className="muted" style={{ cursor: 'pointer', marginBottom: 8 }}>
              {t('print.advanced')}
            </summary>
            <Field
              label={t('print.commandSet')}
              hint={t('print.commandSetHint', { variant: ((v) => (v ? t(v.labelKey) : ''))(PRINT_VARIANTS.find((v) => v.value === activeVariant(model))), model: model.name })}
            >
              <select value={variant} onChange={(e) => setVariant(e.target.value as 'auto' | PrintVariant)}>
                <option value="auto">{t('print.auto')}</option>
                {PRINT_VARIANTS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {t(v.labelKey)}
                  </option>
                ))}
              </select>
            </Field>
            <Check checked={flip} onChange={setFlip}>
              {t('print.flip')}
            </Check>
          </details>
        </div>
      </div>
    </Modal>
  );
}
