import { boundedError, invalidResponse, requestFailure } from './api';
import type { CatalogSession, ProductFilter } from './catalog';

export type ExportFormat = 'csv' | 'xlsx';

const contentTypes: Record<ExportFormat, string> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const fileNamePattern = /^medi-wish-catalog-\d{8}\.(csv|xlsx)$/;
/** Revoking the object URL right after `click()` can cancel the download in Chromium, so it waits. */
export const revokeDelayMs = 10_000;

/** The export route for `format` and the applied filters; `page` and `size` are never sent. */
export function exportPath(format: ExportFormat, filter: ProductFilter): string {
  const params = new URLSearchParams({ format });
  if (filter.q) params.set('q', filter.q);
  if (filter.categoryId) params.set('categoryId', filter.categoryId);
  if (filter.status) params.set('status', filter.status);
  if (filter.reviewRequired) params.set('reviewRequired', 'true');
  return `/api/staff/products/export?${params}`;
}

/** The server's file name when it is the expected pattern for `format`, otherwise a fixed fallback. */
function fileNameOf(response: Response, format: ExportFormat): string {
  const name = /filename="([^"]*)"/.exec(response.headers.get('Content-Disposition') ?? '')?.[1];
  return name && fileNamePattern.test(name) && name.endsWith(`.${format}`) ? name : `medi-wish-catalog.${format}`;
}

export function createCatalogExportClient(session: CatalogSession) {
  return {
    download(format: ExportFormat, filter: ProductFilter): Promise<{ blob: Blob; fileName: string }> {
      return session.authenticatedFetch(exportPath(format, filter), { method: 'GET' }, async (response) => {
        if (!response.ok) throw await boundedError(response);
        const mediaType = (response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
        if (mediaType !== contentTypes[format]) {
          throw invalidResponse(response.status);
        }
        let blob: Blob;
        try { blob = await response.blob(); } catch { throw requestFailure(); }
        return { blob, fileName: fileNameOf(response, format) };
      });
    },
  };
}

/** Saves `blob` through a temporary download link. The object URL is revoked after the click has started the download. */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
}
