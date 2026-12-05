// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartLine } from '../src/cart/cartStore';
import {
  buildMergeItems, clearMergeNotice, holdMergeNotice, mergeNoticeKey, parseMergeNotice, readMergeNotice, releaseMergeNotice,
  resetMergeNoticeForTests, writeMergeNotice,
} from '../src/cart/mergeNotice';
import { projectAccountCart } from '../src/lib/accountCart';
import { accountCartBody } from './fakeApi';

const ids = ['01', '02', '03', '04', '05'].map((end) => `7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e${end}`);
const guestLine = (productId: string, name: string, seenPrice = '10.00'): CartLine =>
  ({ productId, quantity: 1, seenPrice, name, saleUnit: 'Box of 50 strips' });
const guest = [guestLine(ids[0], 'Capped'), guestLine(ids[1], 'Gone'), guestLine(ids[2], 'Extra'), guestLine(ids[3], 'Moved', '50.00'),
  guestLine(ids[4], 'Clean')];
const catalog = Object.fromEntries([ids[0], ids[3], ids[4]].map((id, index) =>
  [id, { name: `Server ${index}`, saleUnit: 'Box', price: id === ids[3] ? '60.00' : '10.00' }]));
const answer = (replayed: boolean) => projectAccountCart(accountCartBody(
  [ids[0], ids[3], ids[4]].map((productId) => ({ productId, quantity: 1, seenPrice: null })), catalog,
  {
    mergeId: '3f2b8c1d-6e4a-4b9f-8c2d-1a2b3c4d5e6f', replayed, merged: [ids[0], ids[3], ids[4]], capped: [ids[0]],
    notMerged: [{ productId: ids[1], reason: 'UNAVAILABLE' }, { productId: ids[2], reason: 'CART_FULL' }],
  },
))!;

beforeEach(() => {
  sessionStorage.clear();
  resetMergeNoticeForTests();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('merge notice items (T24 U-F21, U-F23)', () => {
  it('T24 U-F21 names capped, full and unavailable Products and a changed price with the guest tab\'s names', () => {
    const result = answer(false);
    expect(buildMergeItems(result.merge!, guest, result.cart)).toEqual([
      { kind: 'capped', name: 'Capped', saleUnit: 'Box of 50 strips' },
      { kind: 'unavailable', name: 'Gone' },
      { kind: 'full', name: 'Extra' },
      { kind: 'price', name: 'Moved', price: '60.00', previous: '50.00' },
    ]);
  });

  it('T24 U-F21 a clean merge has no items and writes nothing', () => {
    const result = answer(false);
    const clean = { ...result.merge!, capped: [], notMerged: [], merged: [ids[4]] };
    const items = buildMergeItems(clean, [guest[4]], result.cart);
    expect(items).toEqual([]);
    writeMergeNotice(items);
    expect(sessionStorage.getItem(mergeNoticeKey)).toBeNull();
    expect(readMergeNotice()).toBeNull();
  });

  it('T24 U-F23 a replayed outcome gives the same items', () => {
    const first = answer(false);
    const replay = answer(true);
    expect(buildMergeItems(replay.merge!, guest, replay.cart)).toEqual(buildMergeItems(first.merge!, guest, first.cart));
  });
});

describe('stored merge notice (T24 U-F22)', () => {
  const valid = { v: 1, items: [{ kind: 'unavailable', name: 'Gone' }, { kind: 'capped', name: 'Capped', saleUnit: 'Box' }] };

  it('reads back what was written and is cleared by clear', () => {
    writeMergeNotice(valid.items as never);
    expect(JSON.parse(sessionStorage.getItem(mergeNoticeKey)!)).toEqual(valid);
    resetMergeNoticeForTests();
    expect(readMergeNotice()).toEqual(valid.items);
    clearMergeNotice();
    expect(readMergeNotice()).toBeNull();
    expect(sessionStorage.getItem(mergeNoticeKey)).toBeNull();
  });

  it.each([
    ['bad JSON', '{"v":1,'],
    ['another version', JSON.stringify({ ...valid, v: 2 })],
    ['items not a list', JSON.stringify({ v: 1, items: 'x' })],
    ['no items', JSON.stringify({ v: 1, items: [] })],
    ['an unknown kind', JSON.stringify({ v: 1, items: [{ kind: 'UNAVAILABLE', name: 'x' }] })],
    ['a name object', JSON.stringify({ v: 1, items: [{ kind: 'full', name: { text: 'x' } }] })],
    ['a 161-character name', JSON.stringify({ v: 1, items: [{ kind: 'full', name: 'n'.repeat(161) }] })],
    ['an 81-character Sale Unit', JSON.stringify({ v: 1, items: [{ kind: 'capped', name: 'x', saleUnit: 's'.repeat(81) }] })],
    ['a capped item with no Sale Unit', JSON.stringify({ v: 1, items: [{ kind: 'capped', name: 'x' }] })],
    ['a price that is not money', JSON.stringify({ v: 1, items: [{ kind: 'price', name: 'x', price: '<b>', previous: '1.00' }] })],
    ['101 items', JSON.stringify({ v: 1, items: Array.from({ length: 101 }, () => ({ kind: 'full', name: 'x' })) })],
  ])('T24 U-F22 ignores %s', (_name, raw) => {
    expect(parseMergeNotice(raw)).toBeNull();
  });

  it('keeps public text only: unknown keys are dropped and the longest text is accepted', () => {
    const raw = JSON.stringify({ v: 1, items: [{ kind: 'capped', name: 'n'.repeat(160), saleUnit: 's'.repeat(80), html: '<b>' }] });
    expect(parseMergeNotice(raw)).toEqual([{ kind: 'capped', name: 'n'.repeat(160), saleUnit: 's'.repeat(80) }]);
  });

  it('once shown it is no longer stored, and leaving /cart forgets it unless the page shows it again at once', () => {
    vi.useFakeTimers();
    writeMergeNotice(valid.items as never);
    holdMergeNotice();
    expect(sessionStorage.getItem(mergeNoticeKey)).toBeNull();
    releaseMergeNotice();
    holdMergeNotice();
    vi.runAllTimers();
    expect(readMergeNotice()).toEqual(valid.items);
    releaseMergeNotice();
    vi.runAllTimers();
    expect(readMergeNotice()).toBeNull();
  });
});
