'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useSession } from '../auth/SessionProvider';
import { useSessionRedirect } from '../auth/sessionRedirect';
import { ApiError, errorMessageKey } from '../lib/api';
import { createCatalogImportClient, precheckImportFile, type ImportReport } from '../lib/catalogImport';
import { Alert } from '../shell/Alert';
import { Icon } from '../shell/Icon';

type Message = { text: string; retry: (() => void) | null; key: number };
type Outcome = { created: number; updated: number; derived: number; key: number };

/**
 * The staff catalog import: choose a file, see its preview, then import every row or nothing. One import id is kept per
 * chosen file, so a retried Import is recognised by the server; a late answer for a removed or replaced file is ignored.
 */
export function CatalogImport() {
  const t = useTranslations('catalogImport');
  const format = useFormatter();
  const errors = useTranslations('errors');
  const session = useSession();
  useSessionRedirect('staff');
  const ready = !!session.profile && session.staff === true;
  const { authenticatedFetch } = session;
  const client = useMemo(() => createCatalogImportClient({ authenticatedFetch }), [authenticatedFetch]);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState<'checking' | 'importing' | null>(null);
  const [failure, setFailure] = useState<Message | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const importId = useRef<string | null>(null);
  const generation = useRef(0);
  const pending = useRef(false);
  const messages = useRef(0);
  const focusChoose = useRef(false);

  useEffect(() => {
    if (focusChoose.current && chooseButton.current) { focusChoose.current = false; chooseButton.current.focus(); }
  }, [file]);

  function fail(reason: unknown, retry: () => void) {
    const retryable = reason instanceof ApiError && (reason.status === 0 || reason.status === 503);
    setFailure({ text: errors(errorMessageKey(reason)), retry: retryable ? retry : null, key: ++messages.current });
  }

  async function check(chosen: File, current: number) {
    pending.current = true; setBusy('checking'); setFailure(null);
    try {
      const value = await client.preview(chosen);
      if (current !== generation.current) return;
      setReport(value);
    } catch (reason) {
      if (current !== generation.current) return;
      const id = importId.current;
      setFile(null); importId.current = null;
      fail(reason, () => { const next = ++generation.current; importId.current = id; setFile(chosen); void check(chosen, next); });
    } finally {
      if (current === generation.current) { pending.current = false; setBusy(null); }
    }
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0]; event.target.value = '';
    if (!chosen) return;
    const current = ++generation.current;
    pending.current = false; setBusy(null); setReport(null); setOutcome(null); setFailure(null);
    const refusal = precheckImportFile(chosen);
    if (refusal) {
      setFile(null); importId.current = null;
      setFailure({ text: t(refusal), retry: null, key: ++messages.current });
      return;
    }
    importId.current = crypto.randomUUID(); setFile(chosen);
    void check(chosen, current);
  }

  async function send(chosen: File, id: string) {
    if (pending.current) return;
    const current = generation.current;
    pending.current = true; setBusy('importing'); setFailure(null);
    try {
      const value = await client.apply(id, chosen);
      if (current !== generation.current) return;
      if (value.applied) {
        setFile(null); setReport(null); importId.current = null;
        setOutcome({ created: value.created, updated: value.updated, derived: value.derivedCellsIgnored,
          key: ++messages.current });
      } else {
        setReport(value);
      }
    } catch (reason) {
      if (current !== generation.current) return;
      fail(reason, () => void send(chosen, id));
    } finally {
      if (current === generation.current) { pending.current = false; setBusy(null); }
    }
  }

  function remove() {
    generation.current += 1; pending.current = false; importId.current = null; focusChoose.current = true;
    setBusy(null); setFile(null); setReport(null); setFailure(null);
  }

  const changes = report ? report.created + report.updated : 0;
  const shownRows = report ? new Set(report.problems.map((problem) => problem.row)).size : 0;
  return <main className="container page">
    <div className="page-head"><div><h1>{t('title')}</h1><p>{t('lead')}</p></div></div>
    {ready && <section className="card" aria-busy={busy !== null}>
      <div className="card-head row-between"><h2>{t('card')}</h2>
        <a className="btn btn-ghost" href="/catalog-import-template.csv" download>{t('template')}</a></div>
      <div className="card-body stack">
        <input ref={fileInput} type="file" accept=".csv,.xlsx" hidden disabled={busy !== null} onChange={choose} />
        {failure && <Alert key={failure.key} tone="danger" focusOnShow>{failure.text}{failure.retry && <> <button
          className="btn btn-secondary" onClick={failure.retry}>{t('tryAgain')}</button></>}</Alert>}
        {outcome && <Alert key={outcome.key} tone="success" focusOnShow>
          {t('success', { created: outcome.created, updated: outcome.updated })}</Alert>}
        {outcome && outcome.derived > 0 && <p className="small muted">{t('derivedNotice', { count: outcome.derived })}</p>}
        {file ? <div className="row-between small"><span>{file.name}</span>
          <button className="btn btn-ghost" type="button" disabled={busy === 'importing'} onClick={remove}>{t('remove')}</button></div>
          : <button ref={chooseButton} className="empty-slot" type="button"
            onClick={() => fileInput.current?.click()}>
            <Icon name="upload" /><strong>{t('choose')}</strong><span className="small">{t('limits')}</span></button>}
        {busy === 'checking' && <p role="status">{t('checking')}</p>}
        {file && report && <>
          <div className="grid-3">
            <div className="kpi"><div className="label">{t('created')}</div><div className="value">{report.created}</div></div>
            <div className="kpi"><div className="label">{t('updated')}</div><div className="value">{report.updated}</div></div>
            <div className={report.problemRows > 0 ? 'kpi is-alert' : 'kpi'}><div className="label">{t('problemRows')}</div>
              <div className="value">{report.problemRows}</div></div>
          </div>
          {report.unchanged > 0 && <p className="small muted">{t('unchanged', { count: report.unchanged })}</p>}
          {/* Derived export columns are never imported; the server counts rows whose derived cells differ from today's values. */}
          {report.derivedCellsIgnored > 0
            && <p className="small muted">{t('derivedNotice', { count: report.derivedCellsIgnored })}</p>}
          {/* The server counts ignored price cells only for actors who may not set prices. */}
          {report.priceCellsIgnored > 0 && <div className="alert alert-warn"><Icon name="lock" />
            <p>{t('moderatorNotice', { count: report.priceCellsIgnored })}</p></div>}
          {report.problemRows > 0 && <>
            <div className="table-wrap card"><table className="table" aria-label={t('problemsLabel')}>
              <thead><tr><th scope="col">{t('row')}</th><th scope="col">{t('product')}</th><th scope="col">{t('problem')}</th></tr></thead>
              <tbody>{report.problems.map((problem, index) => {
                const reason = t(`problems.${problem.code}`);
                return <tr key={index}><td>{format.number(problem.row, { useGrouping: false })}</td><td>{problem.product ?? t('noProduct')}</td>
                  <td className="small">{problem.column ? t('problemInColumn', { column: problem.column, reason }) : reason}</td></tr>;
              })}</tbody>
            </table></div>
            {shownRows < report.problemRows && <p className="small muted">{t('truncated', { shown: shownRows, count: report.problemRows })}</p>}
            <p>{t('fixFile')}</p>
          </>}
          {report.problemRows === 0 && changes === 0 && <p>{t('nothingToImport')}</p>}
          <div className="row"><button className="btn btn-primary" type="button"
            disabled={busy !== null || report.problemRows > 0 || changes === 0}
            onClick={() => { if (importId.current) void send(file, importId.current); }}>{t('importRows', { count: changes })}</button></div>
        </>}
      </div>
    </section>}
  </main>;
}
