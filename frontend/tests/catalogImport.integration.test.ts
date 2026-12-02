import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createCatalogImportClient } from '../src/lib/catalogImport';
import { createSessionClient } from '../src/lib/session';
import { registerUser } from '../src/lib/user';

/** Real-backend probes of the Ticket 21 import routes; only a self-registered synthetic Customer is created. */
function apiOrigin(): string {
  const value = process.env.MEDI_WISH_API_URL;
  if (!value) throw new Error('Set MEDI_WISH_API_URL to the running test backend before integration tests.');
  return value;
}

const header = 'id,version,kind,name,brandName,genericName,dosageForm,manufacturer,category,saleUnit,description,'
  + 'requireValidation,active,sellingPrice,mrp\r\n';

function importFile(): File {
  return new File([header], 'synthetic.csv', { type: 'text/csv' });
}

it('ticket 21: anonymous multipart preview and apply are refused with the Bearer challenge', async () => {
  for (const [path, withId] of [['/api/staff/catalog-imports/preview', false], ['/api/staff/catalog-imports', true]] as const) {
    const body = new FormData();
    if (withId) body.append('id', randomUUID());
    body.append('file', importFile());
    const response = await fetch(`${apiOrigin()}${path}`, { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
    expect(response.status, path).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    const requestId = response.headers.get('x-request-id');
    expect(requestId).toBeTruthy();
    expect(await response.json()).toEqual({
      code: 'AUTHENTICATION_REQUIRED', message: 'Authentication is required.', requestId,
    });
  }
});

it('ticket 21: a signed-in Customer is refused on both routes through the real client', async () => {
  const baseUrl = apiOrigin();
  const customer = {
    username: `import.${randomBytes(4).toString('hex')}`,
    mobile: `018${randomInt(10_000_000, 100_000_000)}`,
    password: `Synthetic-${randomBytes(8).toString('hex')}`,
  };
  await registerUser(customer, { baseUrl });
  const session = createSessionClient({ baseUrl });
  await session.signIn(customer.username, customer.password);
  const imports = createCatalogImportClient(session);

  await expect(imports.preview(importFile())).rejects.toMatchObject({ status: 403, code: 'ACCESS_DENIED' });
  await expect(imports.apply(randomUUID(), importFile())).rejects.toMatchObject({ status: 403, code: 'ACCESS_DENIED' });
});
