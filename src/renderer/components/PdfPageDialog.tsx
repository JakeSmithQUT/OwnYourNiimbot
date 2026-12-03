import { useEffect, useState } from 'react';
import { FileText } from 'lucide-react';
import { Modal } from './ui';
import { answerPageRequest, usePageRequest } from '../editor/pickPdf';
import { t } from '../i18n';

/** Pages with a picture in the dialog. Later pages show only their number. */
const MAX_THUMBNAILS = 60;
const THUMB_PX = 150;

/** Asks which page of a PDF with more than one page to add. insertPdf() in pickPdf.ts opens it. */
export function PdfPageDialog() {
  const request = usePageRequest();
  const [page, setPage] = useState(1);
  const [thumbs, setThumbs] = useState<Record<number, string>>({});

  useEffect(() => {
    setPage(request?.initial ?? 1);
    setThumbs({});
    if (!request) return;
    let stop = false;
    const doc = request.file.doc;
    void (async () => {
      for (let n = 1; n <= Math.min(doc.pageCount, MAX_THUMBNAILS) && !stop; n++) {
        try {
          const size = await doc.pageSize(n);
          const scale = THUMB_PX / Math.max(size.w, size.h);
          const canvas = await doc.render(n, { x: 0, y: 0, w: size.w, h: size.h }, size.w * scale * 2, size.h * scale * 2);
          const url = canvas.toDataURL('image/png');
          canvas.width = canvas.height = 0;
          if (!stop) setThumbs((prev) => ({ ...prev, [n]: url }));
        } catch {
          // A page that cannot be drawn shows its number only.
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [request]);

  if (!request) return null;
  const count = request.file.doc.pageCount;
  return (
    <Modal
      title={t('pdfPages.title')}
      icon={<FileText size={18} />}
      wide
      onClose={() => answerPageRequest(null)}
      footer={
        <>
          <button className="btn" onClick={() => answerPageRequest(null)}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" autoFocus onClick={() => answerPageRequest(page)}>
            {t(request.replace ? 'pdfPages.use' : 'pdfPages.add', { page })}
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>{t(request.replace ? 'pdfPages.hintReplace' : 'pdfPages.hint', { name: request.file.name, count })}</p>
      <div className="pdf-pages" role="listbox" aria-label={t('pdfPages.title')}>
        {Array.from({ length: count }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="option"
            aria-selected={n === page}
            className={`pdf-page${n === page ? ' selected' : ''}`}
            onClick={() => setPage(n)}
            onDoubleClick={() => answerPageRequest(n)}
          >
            <span className="pdf-thumb">{thumbs[n] ? <img src={thumbs[n]} alt="" /> : null}</span>
            <span>{t('pdfPages.page', { page: n })}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
