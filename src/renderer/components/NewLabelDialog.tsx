import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { appStore, newTemplate, nextUntitledName } from '../state/app';
import { newLabelCornerRadius, newLabelDefaults } from '../state/newLabel';
import { activeModel, usePrinter } from '../state/printer';
import { turnedModel } from '../../printer/models';
import { defaultNoPrintEdges, rollNoPrintEdges, rollEditorSize, rollStore } from '../state/roll';
import type { NoPrintEdges } from '../../printer/printArea';
import { editor } from '../editor/EditorController';
import { LABEL_TYPE_NAMES, labelTypeName } from '../../printer/protocol';
import { LabelPicker } from './LabelPicker';
import { Field, Modal, NumberInput } from './ui';
import { t } from '../i18n';

const near = (a: number, b: number) => Math.abs(a - b) < 0.3;

const close = () => appStore.set({ newLabel: undefined });

/**
 * Asks for the name, size and type of the new label. The name starts as
 * "Untitled label", with a number when that name is in use. The size and type
 * start as those of the last label, or of the roll in the printer when new
 * labels take the roll size.
 */
function SizeDialog() {
  usePrinter();
  const { roll } = rollStore.use();
  // The values of the open label when the dialog opens. The editor has the size while the design view is open.
  const [last] = useState(() => {
    const { template } = appStore.get();
    const live = Boolean(editor.canvas);
    return {
      widthMm: live ? editor.widthMm : template.widthMm,
      heightMm: live ? editor.heightMm : template.heightMm,
      labelType: template.labelType,
      cornerRadiusMm: template.cornerRadiusMm,
      noPrintMm: template.noPrintMm,
      turned: template.turned,
    };
  });
  // A new label is turned as the last label is ("Turn the design 90°"), so its size and edges stay right.
  const model = turnedModel(activeModel(), last.turned);
  const [start] = useState(() => {
    const r = rollStore.get().roll;
    const size = r ? rollEditorSize(r, model) : undefined;
    return newLabelDefaults(last, size && { ...size, labelType: r?.labelType }, appStore.get().settings.autoLabelSize);
  });
  const [w, setW] = useState(start.widthMm);
  const [h, setH] = useState(start.heightMm);
  const [labelType, setLabelType] = useState(start.labelType);
  // The clear edges of a wrap label belong to the size that they came with. A size that the user types has none.
  const [picked, setPicked] = useState<{ w: number; h: number; noPrintMm?: NoPrintEdges }>(() => {
    const r = rollStore.get().roll;
    const size = r ? rollEditorSize(r, model) : undefined;
    if (size && near(size.widthMm, start.widthMm) && near(size.heightMm, start.heightMm)) return { w: size.widthMm, h: size.heightMm, noPrintMm: rollNoPrintEdges(r, model) };
    return { w: last.widthMm, h: last.heightMm, noPrintMm: last.noPrintMm };
  });
  const noPrintMm = near(picked.w, w) && near(picked.h, h) ? picked.noPrintMm : defaultNoPrintEdges(w, h, model);
  const [name, setName] = useState(() => t('labels.untitled'));
  const nameEdited = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  // The saved labels are read from the data folder, so the numbered name comes a moment later.
  useEffect(() => {
    void nextUntitledName().then((next) => {
      if (!nameEdited.current) setName(next);
    });
  }, []);
  // Until the user types, the whole name stays selected, so that typing replaces it.
  useLayoutEffect(() => {
    if (!nameEdited.current && document.activeElement === nameRef.current) nameRef.current?.select();
  }, [name]);
  const rollSize = roll ? rollEditorSize(roll, model) : undefined;
  const rollChosen = Boolean(rollSize && near(rollSize.widthMm, w) && near(rollSize.heightMm, h));

  const create = async () => {
    await newTemplate(w, h, labelType, newLabelCornerRadius(last, w, h), name.trim() || (await nextUntitledName()), noPrintMm, last.turned);
    // The design view no longer needs to offer the roll size when the new label has it.
    const { suggestion } = rollStore.get();
    const offered = suggestion ? rollEditorSize(suggestion, model) : undefined;
    if (offered && near(offered.widthMm, w) && near(offered.heightMm, h)) rollStore.set({ suggestion: undefined });
    close();
  };

  return (
    <Modal
      title={t('labels.new.title')}
      icon={<FilePlus2 size={18} />}
      onClose={close}
      footer={
        <>
          <button className="btn" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" onClick={() => void create()}>
            {t('labels.new.create')}
          </button>
        </>
      }
    >
      <Field label={t('app.labelName')}>
        <input
          ref={nameRef}
          type="text"
          value={name}
          maxLength={200}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            nameEdited.current = true;
            setName(e.target.value);
          }}
          onKeyDown={(e) => {
            // Enter makes the label, as the Create button does.
            if (e.key === 'Enter') {
              e.preventDefault();
              void create();
            }
          }}
        />
      </Field>
      <Field label={t('labels.new.roll', { model: model.name })} hint={rollChosen ? t('labels.new.rollSelected') : undefined}>
        <LabelPicker
          model={model}
          widthMm={w}
          heightMm={h}
          labelType={labelType}
          onPick={(p) => {
            setW(p.widthMm);
            setH(p.heightMm);
            setPicked({ w: p.widthMm, h: p.heightMm, noPrintMm: p.noPrintMm });
            if (p.labelType !== undefined) setLabelType(p.labelType);
          }}
        />
      </Field>
      <div className="field-row">
        <Field label={t('labels.new.width')}>
          <NumberInput unit="mm" min={5} max={300} value={w} onChange={setW} />
        </Field>
        <Field label={t('labels.new.height')}>
          <NumberInput unit="mm" min={5} max={500} value={h} onChange={setH} />
        </Field>
      </div>
      <Field label={t('props.label.type')}>
        <select value={labelType} onChange={(e) => setLabelType(Number(e.target.value))}>
          {Object.entries(LABEL_TYPE_NAMES).map(([k, v]) => {
            const name = labelTypeName(Number(k)) ?? v;
            const listed = !model.paperTypes.length || model.paperTypes.includes(Number(k));
            return (
              <option key={k} value={k}>
                {listed ? name : t('props.label.typeNotListed', { type: name })}
              </option>
            );
          })}
        </select>
      </Field>
    </Modal>
  );
}

/** The size and type of a new label, which opens in a new tab. requestNewLabel() in state/app.ts opens the dialog. */
export function NewLabelDialog() {
  const { newLabel } = appStore.use();
  return newLabel === 'size' ? <SizeDialog /> : null;
}
