import { useSyncExternalStore } from 'react';
import type { FabricObject } from 'fabric';
import { api } from '../api';
import { t } from '../i18n';
import { editor, pdfOf } from './EditorController';
import { openPdf, type PdfDoc } from './pdf';
import { MAX_PDF_BYTES, PdfError, pdfDataUrl } from './pdfData';

export interface PickedPdf {
  dataUrl: string;
  name: string;
  doc: PdfDoc;
}

/** The message for a PDF that could not be opened. Other errors keep their own message. */
export function pdfErrorMessage(err: unknown): string {
  if (!(err instanceof PdfError)) return (err as Error)?.message ?? String(err);
  switch (err.reason) {
    case 'notPdf':
      return t('editor.pdf.notPdf');
    case 'tooLarge':
      return t('editor.pdf.tooLarge', { size: MAX_PDF_BYTES / 1024 / 1024 });
    case 'password':
      return t('editor.pdf.password');
    case 'pageSize':
      return t('editor.pdf.pageSize');
    case 'timeout':
      return t('editor.pdf.timeout');
    default:
      return t('editor.pdf.damaged');
  }
}

/** Asks for a PDF file and opens it, or returns null if the user cancels. Errors have a message for the user. */
export async function pickPdf(): Promise<PickedPdf | null> {
  const file = await api.files.open({ filters: [{ name: t('editor.pdfFiles'), extensions: ['pdf'] }], binary: true });
  if (!file) return null;
  try {
    const dataUrl = pdfDataUrl(file.data);
    const doc = await openPdf(dataUrl);
    // The name without the folder and without ".pdf".
    const name = file.name.split(/[\\/]/).pop()!.replace(/\.pdf$/i, '').slice(0, 60);
    return { dataUrl, name, doc };
  } catch (err) {
    throw new Error(pdfErrorMessage(err));
  }
}

// ---------- page choice ----------

export interface PageRequest {
  file: PickedPdf;
  /** The page selected when the dialog opens. */
  initial: number;
  /** True when the page goes into an element that is already on the label. */
  replace: boolean;
  resolve: (page: number | null) => void;
}

let request: PageRequest | null = null;
const listeners = new Set<() => void>();

function setRequest(next: PageRequest | null): void {
  request = next;
  for (const fn of listeners) fn();
}

/** The open page choice, for the page dialog. */
export function usePageRequest(): PageRequest | null {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => request,
  );
}

/** Ends the page choice with a page number, or null to cancel. */
export function answerPageRequest(page: number | null): void {
  const current = request;
  if (!current) return;
  setRequest(null);
  current.resolve(page);
}

/** The page to use: 1 for a PDF with one page, else the choice of the user, or null if they cancel. */
function choosePage(file: PickedPdf, initial = 1, replace = false): Promise<number | null> {
  if (file.doc.pageCount <= 1) return Promise.resolve(1);
  answerPageRequest(null);
  return new Promise((resolve) => setRequest({ file, initial: Math.min(Math.max(1, initial), file.doc.pageCount), replace, resolve }));
}

/** Asks for a PDF file and a page, and adds it to the label. */
export async function insertPdf(): Promise<void> {
  const file = await pickPdf();
  if (!file) return;
  const page = await choosePage(file);
  if (page === null) return;
  await editor.addPdf(file.dataUrl, file.name, page);
}

/**
 * Asks for a PDF file and, for a file with more than one page, the page. The
 * page goes in the PDF element with the same crop, scale and position. The
 * page number of the element is selected first.
 */
export async function replacePdfFromFile(target: FabricObject): Promise<void> {
  const file = await pickPdf();
  if (!file) return;
  const page = await choosePage(file, pdfOf(target).page, true);
  if (page === null) return;
  await editor.replacePdf(target, file.dataUrl, file.name, page);
}

/** Asks for a PDF file and a page, and puts it in the place of another element. */
export async function replaceWithPdf(target: FabricObject): Promise<void> {
  const file = await pickPdf();
  if (!file) return;
  const page = await choosePage(file);
  if (page === null) return;
  await editor.replace(target, 'pdf', { pdf: file.dataUrl, name: file.name, page });
}
