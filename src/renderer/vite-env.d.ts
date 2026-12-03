/// <reference types="vite/client" />

/** The folder of the pdf.js image decoder scripts, relative to the page. Set in vite.config.mts. */
declare const __PDF_DECODERS__: string;

declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}
