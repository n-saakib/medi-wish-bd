import { describe, expect, it } from 'vitest';
import { keys, projectAddressBook } from '../src/lib/addresses';
const book = { accountState: 'ACTIVE', limit: 3, changeAllowance: { perWeek: 5, perMonth: 10, remainingThisWeek: 4, remainingThisMonth: 9 }, items: [{ id: '4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a11', label: 'Home', recipientName: 'Rahim Uddin', mobile: '01711000000', addressLine: 'House 12, Road 5', city: 'Dhaka', isDefault: true, version: 0 }] };
describe('keys', () => {
  it('refuses null, an array, a missing key and an extra key', () => {
    expect(keys({ a: 1 }, ['a']), 'exact keys').toBe(true);
    expect(keys(null, ['a']), 'null').toBe(false);
    expect(keys('a', ['0']), 'text').toBe(false);
    expect(keys([1], ['0']), 'an array').toBe(false);
    expect(keys({ a: 1 }, ['a', 'b']), 'a missing key').toBe(false);
    expect(keys({ b: 1 }, ['a']), 'another key in its place').toBe(false);
    expect(keys({ a: 1, b: 2 }, ['a']), 'an extra key').toBe(false);
  });
});
describe('address book projection', () => {
  it('accepts the accepted contract and only trusted fields', () => { expect(projectAddressBook(book)).toEqual(book); });
});

it.each([
  ['an extra key', { ...book, extra: true }],
  ['limit 0', { ...book, limit: 0 }],
  // Ticket 47 B-UI5: a read that raced a completion may answer CLOSED, which this two-valued projection refuses once.
  ['account state CLOSED', { ...book, accountState: 'CLOSED' }],
  ['an extra item key', { ...book, items: [{ ...book.items[0], extra: true }] }],
  ['an upper-case id', { ...book, items: [{ ...book.items[0], id: book.items[0].id.toUpperCase() }] }],
  ['an extra allowance key', { ...book, changeAllowance: { ...book.changeAllowance, extra: true } }],
  ['per week 0', { ...book, changeAllowance: { ...book.changeAllowance, perWeek: 0 } }],
  ['remaining this week -1', { ...book, changeAllowance: { ...book.changeAllowance, remainingThisWeek: -1 } }],
  ['remaining this month 0.5', { ...book, changeAllowance: { ...book.changeAllowance, remainingThisMonth: 0.5 } }],
  ['more remaining this week than per week', { ...book, changeAllowance: { ...book.changeAllowance, remainingThisWeek: 6 } }],
  ['version -1', { ...book, items: [{ ...book.items[0], version: -1 }] }],
  ['no default address', { ...book, items: [{ ...book.items[0], isDefault: false }] }],
  ['a label over 40 characters', { ...book, items: [{ ...book.items[0], label: 'H'.repeat(41) }] }],
  ['a city over 60 characters', { ...book, items: [{ ...book.items[0], city: 'C'.repeat(61) }] }],
  ['a null book', null],
  ['a string limit', { ...book, limit: '3' }],
  ['a null allowance', { ...book, changeAllowance: null }],
  ['more remaining this month than per month', { ...book, changeAllowance: { ...book.changeAllowance, remainingThisMonth: 11 } }],
  ['items that are not an array', { ...book, items: {} }],
  ['more items than the limit', { ...book, limit: 1, items: [book.items[0], { ...book.items[0], id: '5d2a7a2f-7a4d-4bae-8e73-1c9a8a4c3b22', isDefault: false }] }],
  ['a null item', { ...book, items: [null] }],
  ['a missing item key', { ...book, items: [Object.fromEntries(Object.entries(book.items[0]).filter(([key]) => key !== 'city'))] }],
  ['a text field that is not a string', { ...book, items: [{ ...book.items[0], city: 5 }] }],
  ['a default flag that is not a boolean', { ...book, items: [{ ...book.items[0], isDefault: 'true' }] }],
  ['account state UNKNOWN', { ...book, accountState: 'UNKNOWN' }],
  ['a fractional limit', { ...book, limit: 3.5 }],
  ['a missing allowance key', { ...book, changeAllowance: Object.fromEntries(Object.entries(book.changeAllowance).filter(([key]) => key !== 'perWeek')) }],
  ['a string weekly allowance', { ...book, changeAllowance: { ...book.changeAllowance, perWeek: '5' } }],
  ['a fractional monthly allowance', { ...book, changeAllowance: { ...book.changeAllowance, perMonth: 10.5 } }],
  ['a string remaining allowance', { ...book, changeAllowance: { ...book.changeAllowance, remainingThisWeek: '4' } }],
  ['a numeric label', { ...book, items: [{ ...book.items[0], label: 5 }] }],
  ['a numeric recipient name', { ...book, items: [{ ...book.items[0], recipientName: 5 }] }],
  ['a numeric mobile', { ...book, items: [{ ...book.items[0], mobile: 1711000000 }] }],
  ['an address line that is an array', { ...book, items: [{ ...book.items[0], addressLine: ['House 12'] }] }],
  ['a null city', { ...book, items: [{ ...book.items[0], city: null }] }],
  ['a fractional version', { ...book, items: [{ ...book.items[0], version: 0.5 }] }],
  ['an id without dashes', { ...book, items: [{ ...book.items[0], id: book.items[0].id.replaceAll('-', '') }] }],
])('rejects an untrusted book: %s', (_label, invalid) => { expect(projectAddressBook(invalid)).toBeUndefined(); });
it('accepts zero remaining allowance without disabling valid projection', () => {
  expect(projectAddressBook({ ...book, changeAllowance: { perWeek: 7, perMonth: 12, remainingThisWeek: 0, remainingThisMonth: 0 } })?.changeAllowance).toEqual({ perWeek: 7, perMonth: 12, remainingThisWeek: 0, remainingThisMonth: 0 });
});

it('sends exact commands and accepts create replay; errors remain bounded', async () => {
  const { loadAddresses, createAddress, updateAddress, deleteAddress } = await import('../src/lib/addresses');
  const calls: { path: string; init: RequestInit }[] = [];
  let response = Response.json(book);
  const session = { authenticatedFetch: async <T,>(path: string, init: RequestInit, read: (response: Response) => Promise<T>) => { calls.push({ path, init }); return read(response.clone()); } };
  const draft = { label: 'Home', recipientName: 'Rahim Uddin', mobile: '01711000000', addressLine: 'House 12, Road 5', city: 'Dhaka', isDefault: true };
  expect(await loadAddresses(session)).toEqual(book);
  response = Response.json(book, { status: 201 }); expect(await createAddress(session, book.items[0].id, draft)).toEqual(book);
  response = Response.json(book); expect(await createAddress(session, book.items[0].id, draft)).toEqual(book);
  await updateAddress(session, book.items[0], draft); await deleteAddress(session, book.items[0]);
  expect(calls.map((call) => [call.path, call.init.method])).toEqual([
    ['/api/user/me/addresses', 'GET'], ['/api/user/me/addresses', 'POST'], ['/api/user/me/addresses', 'POST'],
    ['/api/user/me/addresses/4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a11', 'PUT'], ['/api/user/me/addresses/4c1f6f1e-6f3c-4a9e-9d62-0b8f7f3b2a11?version=0', 'DELETE'],
  ]);
  expect(JSON.parse(String(calls[1].init.body))).toEqual({ id: book.items[0].id, ...draft });
  expect(JSON.parse(String(calls[3].init.body))).toEqual({ ...draft, version: 0 });
  expect(calls[4].init.body).toBeUndefined();
  response = Response.json({ code: 'ADDRESS_BOOK_FULL', message: 'private diagnostic' }, { status: 409 });
  await expect(createAddress(session, book.items[0].id, draft)).rejects.toMatchObject({ code: 'ADDRESS_BOOK_FULL', status: 409, message: '' });
  response = new Response('private diagnostic', { status: 500 });
  await expect(loadAddresses(session)).rejects.toMatchObject({ code: 'REQUEST_FAILED', status: 500, message: '' });
});
