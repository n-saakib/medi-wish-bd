'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { errorMessageKey, type ErrorMessageKey } from '../lib/api';
import type { ProductFilter } from '../lib/catalog';
import { createCatalogExportClient, saveFile, type ExportFormat } from '../lib/catalogExport';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';

type Props = { open: boolean; filter: ProductFilter; total: number; onClose(): void; onDone(): void };

const formats: { value: ExportFormat; label: 'exportCsv' | 'exportXlsx' }[] = [
  { value: 'csv', label: 'exportCsv' }, { value: 'xlsx', label: 'exportXlsx' },
];

/** Chooses the export format and downloads every Product matching the applied filters as one file. */
export function ProductExportDialog({ open, filter, total, onClose, onDone }: Props) {
  const t = useTranslations('catalog');
  const errors = useTranslations('errors');
  const { authenticatedFetch } = useSession();
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ErrorMessageKey | null>(null);
  const pendingRef = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    const element = dialog.current;
    // The dialog is always mounted, so only an open one is closed.
    if (open) element?.showModal();
    else if (element?.open) element.close();
    return () => { if (element?.open) element.close(); };
  }, [open]);
  // Every opening starts fresh: adjusted during render, as React advises for state that follows a prop.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setFormat('csv'); setBusy(false); setFailure(null); }
  }

  function close() {
    if (pendingRef.current) return;
    // Release the native modal's inert background before its opener receives focus.
    dialog.current?.close();
    onClose();
  }
  async function download() {
    if (pendingRef.current) return;
    pendingRef.current = true; setBusy(true); setFailure(null);
    try {
      const file = await createCatalogExportClient({ authenticatedFetch })
        .download(format, { ...filter, page: undefined, size: undefined });
      // A page left while the request ran saves nothing.
      if (!mounted.current) return;
      saveFile(file.blob, file.fileName);
      pendingRef.current = false;
      onDone();
      close();
    } catch (reason) {
      if (mounted.current) setFailure(errorMessageKey(reason));
    } finally { pendingRef.current = false; if (mounted.current) setBusy(false); }
  }
  /**
   * Chromium can close a modal natively (a repeated Esc after a prevented cancel). While a download is pending the
   * dialog is shown again so its busy state and result stay visible; otherwise the parent learns it closed.
   */
  function closedNatively() {
    if (pendingRef.current) dialog.current?.showModal();
    else if (open) onClose();
  }

  return <dialog ref={dialog} className="profile-dialog" aria-labelledby="export-dialog-title"
    aria-describedby="export-dialog-scope" onClose={closedNatively}
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <div className="stack">
      <h2 id="export-dialog-title">{t('exportTitle')}</h2>
      <p id="export-dialog-scope">{t('exportScope', { count: total })}</p>
      <fieldset className="stack-s">
        <legend className="profile-label">{t('exportFormat')}</legend>
        <div className="grid-2">{formats.map((option) =>
          <label key={option.value} className={format === option.value ? 'choice is-selected' : 'choice'}>
            <input type="radio" name="export-format" value={option.value} checked={format === option.value}
              disabled={busy} onChange={() => setFormat(option.value)} />
            <span>{t(option.label)}</span>
          </label>)}</div>
      </fieldset>
      <p className="hint">{t('exportHint')}</p>
      {failure && <Alert tone="danger" focusOnShow>{errors(failure)}</Alert>}
      <p className="sr-only" role="status">{busy ? t('exportPreparing') : ''}</p>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void download()}>
          <Icon name="download" />{t(busy ? 'exportPreparing' : 'exportDownload')}</button>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>{t('exportCancel')}</button>
      </div>
    </div>
  </dialog>;
}
