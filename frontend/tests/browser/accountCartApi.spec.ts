import { randomUUID } from 'node:crypto';
import { createCategory, expect, token } from './catalogSupport';
import {
  accountCartApi, accountCartPaths, bodyLimitBytes, cartApi, cartQuantities, cartTableCounts, deactivateProduct,
  expectAccountCartError, expectAccountCartOk, maxLines, paddedJson, repriceProduct, seedCartProduct, storedAccountCart, test,
} from './cartSupport';
import { assertAwayFromDhakaMidnight, dhakaToday, discountApi, discountDraft } from './discountSupport';
import { setAccountState } from './profileSupport';
import { seedSearchCatalog, word } from './searchSupport';
import { publicCatalog, staffOnlyFields } from './storefrontSupport';
import { registerThroughApi } from './support';
import { apiUrl } from './testApi';

/**
 * Ticket 24 E2E-24-09: the `/api/user/me/cart` contract through the real jar and PostgreSQL (plan §4.1–4.5). Row locks,
 * statement counts, concurrent merges and log contents are proven in the backend ITs; this file proves what a caller
 * can observe. No Product id, merge id or request body is written to a title or log.
 *
 * Written test-first: before the routes exist every call is answered by the deny-by-default rule or a `404`, so each
 * test fails on its first status assertion.
 */
const t5 = (...extra: string[]) => ({ tag: ['@t24', '@t24-T5', '@t24-api', ...extra] });

test.beforeEach(() => assertAwayFromDhakaMidnight());

const emptyCart = () => ({
  cart: { lines: [], summary: { items: '0.00', saving: '0.00', availableLines: 0, unavailableLines: 0 }, pricedOn: dhakaToday() },
  seenPrices: [], accountState: 'ACTIVE', merge: null,
});

test.describe('E2E-24-09 account cart contract', () => {
  test('E2E-24-09 every route answers 401 with a Bearer challenge to a caller without a valid token',
    t5('@security', '@cross-03-24'), async ({ api }) => {
      const id = randomUUID();
      const mergeId = randomUUID();
      const json = { 'Content-Type': 'application/json' };
      const routes: [string, string, string | undefined][] = [
        ['GET', accountCartPaths.cart, undefined],
        ['PUT', accountCartPaths.line(id), JSON.stringify({ quantity: 1 })],
        ['DELETE', accountCartPaths.line(id), undefined],
        ['POST', accountCartPaths.merges, JSON.stringify({ mergeId, lines: [{ productId: id, quantity: 1 }] })],
        ['PUT', accountCartPaths.seenPrices, undefined],
      ];
      const before = cartTableCounts();
      for (const authorization of [undefined, 'Bearer not-a-token', 'Basic dXNlcjpwYXNz']) {
        for (const [method, path, data] of routes) {
          const response = await api.fetch(`${apiUrl}${path}`, {
            method, data, headers: { ...(data ? json : {}), ...(authorization ? { Authorization: authorization } : {}) },
          });
          await expectAccountCartError(response, 401, 'AUTHENTICATION_REQUIRED', [id, mergeId]);
        }
      }
      // Authentication is checked before validation: a malformed body or path is still 401, never 400.
      await expectAccountCartError(await api.fetch(`${apiUrl}${accountCartPaths.line('not-a-uuid')}`,
        { method: 'PUT', data: '{', headers: json }), 401, 'AUTHENTICATION_REQUIRED');
      expect(cartTableCounts(), 'an unauthenticated caller writes nothing').toEqual(before);
    });

  test('E2E-24-09 a cart response is the guest quote of its lines plus seenPrices and merge, with explicit nulls',
    t5('@cross-23-24', '@cross-14-24', '@cross-16-24'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Shape ${token()}`);
      const discounted = await seedCartProduct(admin, category.id, `${word()} Cetrizol`, '30.00', '45.00');
      await discountApi(admin).create(discountDraft('PRODUCT', discounted.id, { kind: 'PERCENTAGE', value: '10' }));
      const plain = await seedCartProduct(admin, category.id, `${word()} Glucosense`, '135.00', null,
        { saleUnit: 'Box of 50 strips' });
      const account = accountCartApi(api, await registerThroughApi(api));

      expect(await account.get(), 'a new account has an empty cart').toEqual(emptyCart());
      expect(await account.seen(), 'acknowledging an empty cart is allowed').toEqual(emptyCart());

      const first = await account.put(discounted.id.toUpperCase(), 2);
      expect(cartQuantities(first), 'the id is stored in lower case').toEqual([[discounted.id, 2]]);
      const body = await account.put(plain.id, 3);
      expect(cartQuantities(body), 'lines keep the order they were added in').toEqual([[discounted.id, 2], [plain.id, 3]]);
      expect(body.merge, 'only a merge answer carries merge').toBeNull();
      expect(body.seenPrices, 'nothing was seen yet').toEqual([]);
      const lines = [{ productId: discounted.id, quantity: 2 }, { productId: plain.id, quantity: 3 }];
      expect(body.cart, 'the cart equals the guest quote of the same lines (V1)').toEqual(await cartApi(api).quote(lines));
      expect(body.cart.summary).toEqual({ items: '459.00', saving: '6.00', availableLines: 2, unavailableLines: 0 });
      expect(await account.get()).toEqual(body);

      const listed = await publicCatalog(api).categoryPage(category.id);
      for (const line of body.cart.lines) {
        const card = listed.items.find((item) => item.id === line.productId)!;
        expect(line.price, 'the line price equals the public card price').toEqual(card.price);
      }
      const text = await (await account.rawGet()).text();
      for (const field of staffOnlyFields.filter((f) => f !== 'kind' && f !== 'status')) {
        expect(text.includes(`"${field}":`), `no staff field ${field}`).toBe(false);
      }
      for (const field of ['userId', 'username', 'position', 'createdAt', 'updatedAt', 'version']) {
        expect(text.includes(`"${field}":`), `no stored field ${field}`).toBe(false);
      }

      await test.step('PUT sets an absolute quantity and is idempotent; the order does not change', async () => {
        expect(cartQuantities(await account.put(discounted.id, 5))).toEqual([[discounted.id, 5], [plain.id, 3]]);
        expect(cartQuantities(await account.put(discounted.id, 5))).toEqual([[discounted.id, 5], [plain.id, 3]]);
        expect(cartQuantities(await account.put(plain.id, 99)), 'the largest quantity').toEqual([[discounted.id, 5], [plain.id, 99]]);
        expect(cartQuantities(await account.put(plain.id, 1)), 'the smallest quantity').toEqual([[discounted.id, 5], [plain.id, 1]]);
      });

      await test.step('seen prices are recorded by the server at the current price and follow a later change', async () => {
        const seen = await account.seen();
        expect(seen.seenPrices).toEqual([
          { productId: discounted.id, price: '27.00' }, { productId: plain.id, price: '135.00' },
        ]);
        expect(cartQuantities(seen), 'acknowledging changes no line').toEqual([[discounted.id, 5], [plain.id, 1]]);
        await repriceProduct(admin, plain.id, '140.00');
        const changed = await account.get();
        expect(changed.cart.lines[1].price!.price, 'the current price').toBe('140.00');
        expect(changed.seenPrices[1], 'the last seen price is kept until acknowledged').toEqual({ productId: plain.id, price: '135.00' });
        expect((await account.seen()).seenPrices[1]).toEqual({ productId: plain.id, price: '140.00' });
        expect((await account.put(plain.id, 2)).seenPrices, 'a quantity change keeps the seen price').toHaveLength(2);
        // A body is not part of the route; whatever a client sends, no client price is stored (V3).
        const forged = await account.raw('PUT', accountCartPaths.seenPrices, { seenPrices: [{ productId: plain.id, price: '1.00' }] });
        if (forged.status() === 200) {
          expect((await expectAccountCartOk(forged)).seenPrices[1]).toEqual({ productId: plain.id, price: '140.00' });
        } else {
          await expectAccountCartError(forged, 400, 'INVALID_REQUEST', ['1.00']);
        }
        expect((await account.get()).seenPrices[1], 'the forged price is not stored').toEqual({ productId: plain.id, price: '140.00' });
      });

      await test.step('DELETE removes the line and its seen price and is idempotent', async () => {
        const removed = await account.remove(discounted.id);
        expect(cartQuantities(removed)).toEqual([[plain.id, 2]]);
        expect(removed.seenPrices).toEqual([{ productId: plain.id, price: '140.00' }]);
        expect(cartQuantities(await account.remove(discounted.id)), 'removing an absent line answers the cart').toEqual([[plain.id, 2]]);
        expect(cartQuantities(await account.remove(randomUUID())), 'an unknown id is also absent').toEqual([[plain.id, 2]]);
        const again = await account.put(discounted.id, 1);
        expect(cartQuantities(again), 'a line added again goes to the end').toEqual([[plain.id, 2], [discounted.id, 1]]);
        expect(again.seenPrices, 'with no seen price').toEqual([{ productId: plain.id, price: '140.00' }]);
      });
    });

  test('E2E-24-09 malformed line commands are refused with 400 or 415 and change nothing',
    t5('@security'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Invalid ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} valid`, '30.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.put(p.id, 2);
      const mark = word();

      const bodies: [string, unknown][] = [
        ['quantity 0', { quantity: 0 }], ['quantity 100', { quantity: 100 }], ['a negative quantity', { quantity: -1 }],
        ['a fractional quantity', { quantity: 1.5 }], ['a string quantity', { quantity: '2' }], ['a null quantity', { quantity: null }],
        ['no quantity', {}], ['a client price', { quantity: 1, price: '1.00' }], ['a seen price', { quantity: 1, seenPrice: '1.00' }],
        ['a product id in the body', { quantity: 1, productId: p.id }], ['an unknown key', { quantity: 1, [mark]: true }],
        ['an array', [{ quantity: 1 }]], ['a JSON string', JSON.stringify('quantity')], ['broken JSON', '{"quantity":'],
        ['an empty body', ''], ['a huge quantity', '{"quantity":1e40}'], ['quantity 500', { quantity: 500 }],
        ['a nested quantity', { quantity: { value: 1 } }], ['deep nesting', `${'{"quantity":'.repeat(200)}1${'}'.repeat(200)}`],
        ['a body one byte over 16 KiB', paddedJson({ quantity: 1 }, bodyLimitBytes + 1)],
      ];
      for (const [label, body] of bodies) {
        const response = await account.rawPut(p.id, body);
        expect(response.status(), label).toBe(400);
        await expectAccountCartError(response, 400, 'INVALID_REQUEST', [mark, '1.00']);
      }
      for (const [label, id] of [['a word', mark], ['a short id', p.id.slice(0, 35)], ['braces', `{${p.id}}`]] as const) {
        expect((await account.rawPut(id, { quantity: 1 })).status(), `PUT path id: ${label}`).toBe(400);
        await expectAccountCartError(await account.rawDelete(id), 400, 'INVALID_REQUEST', [mark]);
      }
      expect(cartQuantities(await expectAccountCartOk(await account.rawPut(p.id, paddedJson({ quantity: 2 }, bodyLimitBytes)))),
        'a body of exactly 16 KiB is read').toEqual([[p.id, 2]]);
      await expectAccountCartError(await account.rawPut(p.id, 'quantity=1', 'text/plain'), 415, 'INVALID_REQUEST');
      await expectAccountCartError(await account.rawPut(p.id, 'quantity=1', 'application/x-www-form-urlencoded'), 415,
        'INVALID_REQUEST');
      expect(storedAccountCart(customer.username), 'no refused command changed the cart').toEqual({ lines: [[p.id, 2]], merges: 0 });
    });

  test('E2E-24-09 malformed merges are refused with 400 or 415, record no merge id and change nothing',
    t5('@security'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Bad merge ${token()}`);
      const p = await seedCartProduct(admin, category.id, `${word()} valid`, '30.00');
      const q = await seedCartProduct(admin, category.id, `${word()} second`, '40.00');
      const customer = await registerThroughApi(api);
      const other = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.put(p.id, 2);
      const mergeId = randomUUID();
      const line = (fields: Record<string, unknown> = {}) => ({ productId: q.id, quantity: 1, ...fields });
      const unknown = (count: number) => Array.from({ length: count }, () => ({ productId: randomUUID(), quantity: 1 }));

      const bodies: [string, unknown][] = [
        ['a client price', { mergeId, lines: [line({ price: '1.00' })] }],
        ['a seen price', { mergeId, lines: [line({ seenPrice: '1.00' })] }],
        ['a name', { mergeId, lines: [line({ name: 'x' })] }],
        ['a userId', { mergeId, userId: other.username, lines: [line()] }],
        ['a username', { mergeId, username: other.username, lines: [line()] }],
        ['no mergeId', { lines: [line()] }],
        ['a null mergeId', { mergeId: null, lines: [line()] }],
        ['a mergeId that is not a UUID', { mergeId: 'merge-1', lines: [line()] }],
        ['no lines', { mergeId }],
        ['zero lines', { mergeId, lines: [] }],
        ['51 lines', { mergeId, lines: unknown(maxLines + 1) }],
        ['a duplicate Product', { mergeId, lines: [line(), line({ quantity: 2 })] }],
        ['the same Product in another case', { mergeId, lines: [line(), line({ productId: q.id.toUpperCase() })] }],
        ['quantity 0', { mergeId, lines: [line({ quantity: 0 })] }],
        ['quantity 100', { mergeId, lines: [line({ quantity: 100 })] }],
        ['quantity 500', { mergeId, lines: [line({ quantity: 500 })] }],
        ['a body one byte over 16 KiB', paddedJson({ mergeId, lines: [line()] }, bodyLimitBytes + 1)],
        ['deep nesting', `{"mergeId":"${mergeId}","lines":${'['.repeat(200)}${']'.repeat(200)}}`],
        ['an unknown top-level key', { mergeId, lines: [line()], replayed: false }],
        ['a string quantity', { mergeId, lines: [line({ quantity: '1' })] }],
        ['a productId that is not a UUID', { mergeId, lines: [{ productId: 'abc', quantity: 1 }] }],
        ['no productId', { mergeId, lines: [{ quantity: 1 }] }],
        ['lines that is not an array', { mergeId, lines: line() }],
        ['an array body', [{ mergeId, lines: [line()] }]],
        ['broken JSON', '{"mergeId":'],
        ['an empty body', ''],
      ];
      for (const [label, body] of bodies) {
        const response = await account.rawMerge(body);
        expect(response.status(), label).toBe(400);
        await expectAccountCartError(response, 400, 'INVALID_REQUEST', [mergeId, other.username, '1.00']);
      }
      await expectAccountCartError(await account.rawMerge(`mergeId=${mergeId}`, 'text/plain'), 415, 'INVALID_REQUEST', [mergeId]);
      expect(storedAccountCart(customer.username), 'nothing merged, no merge id recorded').toEqual({ lines: [[p.id, 2]], merges: 0 });
      expect(storedAccountCart(other.username), 'the named User is untouched').toEqual({ lines: [], merges: 0 });

      // The refused id was never recorded, so the same id still merges for the first time; 50 lines is accepted.
      const merged = await account.merge(mergeId, [line(), ...unknown(maxLines - 1)]);
      expect(merged.merge).toMatchObject({ mergeId, replayed: false, merged: [q.id], capped: [] });
      expect(merged.merge!.notMerged).toHaveLength(maxLines - 1);
      expect(cartQuantities(merged)).toEqual([[p.id, 2], [q.id, 1]]);
    });

  test('E2E-24-09 an unknown and an inactive Product get the same 404; an existing line can still be changed or removed',
    t5('@security', '@cross-14-24'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Missing ${token()}`);
      const kept = await seedCartProduct(admin, category.id, `${word()} kept`, '30.00');
      const gone = await seedCartProduct(admin, category.id, `${word()} retired`, '20.00');
      const never = await seedCartProduct(admin, category.id, `${word()} never`, '25.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: kept.id, quantity: 1 }, { productId: gone.id, quantity: 2 }]);
      await account.seen();
      await deactivateProduct(admin, gone.id);
      await deactivateProduct(admin, never.id);

      const unknown = await account.rawPut(randomUUID(), { quantity: 1 });
      const inactive = await account.rawPut(never.id, { quantity: 1 });
      await expectAccountCartError(unknown, 404, 'NOT_FOUND');
      await expectAccountCartError(inactive, 404, 'NOT_FOUND', [never.id, never.name]);
      const [first, second] = [await unknown.json(), await inactive.json()] as { code: string; message: string }[];
      expect([first.code, first.message], 'the two answers cannot be told apart').toEqual([second.code, second.message]);

      const body = await account.get();
      expect(body.cart.lines[1], 'the saved line of a deactivated Product stays, unavailable').toEqual({
        productId: gone.id, quantity: 2, status: 'UNAVAILABLE', product: null, price: null, lineTotal: null, lineSaving: null,
      });
      expect(body.cart.summary).toEqual({ items: '30.00', saving: '0.00', availableLines: 1, unavailableLines: 1 });
      expect(body.seenPrices.map((seen) => seen.productId), 'its seen price is kept').toEqual([kept.id, gone.id]);
      expect(cartQuantities(await account.put(gone.id, 1)), 'an existing line may be lowered (E7)').toEqual([[kept.id, 1], [gone.id, 1]]);
      expect(cartQuantities(await account.remove(gone.id))).toEqual([[kept.id, 1]]);
      await expectAccountCartError(await account.rawPut(gone.id, { quantity: 1 }), 404, 'NOT_FOUND');
      expect(storedAccountCart(customer.username).lines).toEqual([[kept.id, 1]]);
    });

  test('E2E-24-09 the 51st Product is refused with 409 CART_FULL; existing lines stay editable',
    t5('@cross-23-24'), async ({ api, actors }) => {
      test.setTimeout(240_000);
      const admin = await actors('admin');
      const category = await createCategory(admin, `Full ${token()}`);
      expect(seedSearchCatalog(category.id, word(), 48)).toBe(48);
      const catalog = publicCatalog(api);
      const fillers = [...(await catalog.categoryPage(category.id, 0)).items, ...(await catalog.categoryPage(category.id, 1)).items];
      const extras = await createCategory(admin, `Extra ${token()}`);
      const [x, y, z] = [
        await seedCartProduct(admin, extras.id, `${word()} x`, '10.00'), await seedCartProduct(admin, extras.id, `${word()} y`, '11.00'),
        await seedCartProduct(admin, extras.id, `${word()} z`, '12.00'),
      ];
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([...fillers.map((card) => ({ productId: card.id, quantity: 1 })), { productId: x.id, quantity: 1 }]);
      const full = await account.put(y.id, 1);
      expect(full.cart.lines, 'the 50th line is accepted').toHaveLength(maxLines);

      await expectAccountCartError(await account.rawPut(z.id, { quantity: 1 }), 409, 'CART_FULL', [z.id, z.name]);
      expect(cartQuantities(await account.get())).toEqual(cartQuantities(full));
      expect((await account.put(y.id, 7)).cart.lines, 'a line already in the cart can change').toHaveLength(maxLines);

      const mergeId = randomUUID();
      const merged = await account.merge(mergeId, [{ productId: z.id, quantity: 1 }, { productId: y.id, quantity: 95 }]);
      expect(merged.merge, 'a merge into a full cart sums existing lines and lists the rest').toEqual({
        mergeId, replayed: false, merged: [y.id], capped: [y.id], notMerged: [{ productId: z.id, reason: 'CART_FULL' }],
      });
      expect(Object.fromEntries(cartQuantities(merged))[y.id]).toBe(99);
      expect(merged.cart.lines).toHaveLength(maxLines);

      expect((await account.remove(x.id)).cart.lines).toHaveLength(maxLines - 1);
      expect((await account.put(z.id, 1)).cart.lines, 'after a removal there is room again').toHaveLength(maxLines);
    });

  test('E2E-24-09 a closing account reads its cart and is refused every write with 409 ACCOUNT_CLOSING',
    t5('@security', '@cross-11-24'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Closing ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} saved`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} refused`, '40.00');
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }]);
      await account.seen();
      const mergeId = randomUUID();
      setAccountState(customer.username, 'CLOSURE_REQUESTED');
      try {
        const read = await account.get();
        expect(cartQuantities(read), 'reading is allowed (P4)').toEqual([[a.id, 2]]);
        const writes = [
          await account.rawPut(a.id, { quantity: 3 }), await account.rawPut(b.id, { quantity: 1 }),
          await account.rawDelete(a.id), await account.rawDelete(b.id), await account.rawSeen(),
          await account.rawMerge({ mergeId, lines: [{ productId: b.id, quantity: 1 }] }),
        ];
        for (const response of writes) await expectAccountCartError(response, 409, 'ACCOUNT_CLOSING', [mergeId]);
        // The state is checked before the Product and before validation of an otherwise valid route.
        await expectAccountCartError(await account.rawPut(randomUUID(), { quantity: 1 }), 409, 'ACCOUNT_CLOSING');
        expect(await account.get(), 'nothing changed').toEqual(read);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 2]], merges: 0 });
      } finally {
        setAccountState(customer.username, 'ACTIVE');
      }
      const merged = await account.merge(mergeId, [{ productId: b.id, quantity: 1 }]);
      expect(merged.merge, 'the refused merge id was not consumed').toMatchObject({ mergeId, replayed: false, merged: [b.id] });
    });

  test('E2E-24-09 a merge adds quantities, caps at 99, lists what was not merged and replays by merge id',
    t5('@cross-23-24', '@regression'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Merge ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} summed`, '30.00');
      const c = await seedCartProduct(admin, category.id, `${word()} capped`, '10.00');
      const n = await seedCartProduct(admin, category.id, `${word()} new`, '20.00');
      const gone = await seedCartProduct(admin, category.id, `${word()} retired`, '5.00');
      await deactivateProduct(admin, gone.id);
      const unknown = randomUUID();
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      await account.seed([{ productId: a.id, quantity: 2 }, { productId: c.id, quantity: 98 }]);
      await account.seen();
      const mergeId = randomUUID();
      const lines = [
        { productId: n.id, quantity: 4 }, { productId: c.id, quantity: 2 }, { productId: gone.id, quantity: 1 },
        { productId: a.id.toUpperCase(), quantity: 3 }, { productId: unknown, quantity: 1 },
      ];

      const merged = await account.merge(mergeId.toUpperCase(), lines);
      expect(merged.merge, 'ids are answered in lower case, in request order').toEqual({
        mergeId, replayed: false, merged: [n.id, c.id, a.id], capped: [c.id],
        notMerged: [{ productId: gone.id, reason: 'UNAVAILABLE' }, { productId: unknown, reason: 'UNAVAILABLE' }],
      });
      expect(cartQuantities(merged), 'account lines first, then the new guest line').toEqual([[a.id, 5], [c.id, 99], [n.id, 4]]);
      expect(merged.seenPrices.map((seen) => seen.productId), 'a merge records no seen price').toEqual([a.id, c.id]);

      await test.step('the same id again is a replay with the stored lists and the current cart', async () => {
        const replay = await account.merge(mergeId, lines);
        expect(replay.merge).toEqual({ ...merged.merge, replayed: true });
        expect(cartQuantities(replay)).toEqual(cartQuantities(merged));
        await account.put(a.id, 1);
        await account.remove(n.id);
        const later = await account.merge(mergeId, [{ productId: n.id, quantity: 9 }]);
        expect(later.merge, 'a replay never re-applies, whatever lines it carries').toEqual({ ...merged.merge, replayed: true });
        expect(cartQuantities(later)).toEqual([[a.id, 1], [c.id, 99]]);
        expect(storedAccountCart(customer.username)).toEqual({ lines: [[a.id, 1], [c.id, 99]], merges: 1 });
      });

      await test.step('a new merge id is a new merge', async () => {
        const second = randomUUID();
        const again = await account.merge(second, [{ productId: a.id, quantity: 98 }, { productId: c.id, quantity: 1 }]);
        expect(again.merge).toEqual({ mergeId: second, replayed: false, merged: [a.id, c.id], capped: [c.id], notMerged: [] });
        expect(cartQuantities(again), 'exactly 99 is not capped; above 99 is').toEqual([[a.id, 99], [c.id, 99]]);
        expect(storedAccountCart(customer.username).merges).toBe(2);
      });

      await test.step('a merge whose every line is unavailable is recorded and changes no line', async () => {
        const third = randomUUID();
        const none = await account.merge(third, [{ productId: gone.id, quantity: 1 }]);
        expect(none.merge).toEqual({
          mergeId: third, replayed: false, merged: [], capped: [], notMerged: [{ productId: gone.id, reason: 'UNAVAILABLE' }],
        });
        expect(cartQuantities(none)).toEqual([[a.id, 99], [c.id, 99]]);
      });
    });

  test('E2E-24-09 one Customer never reads, changes or replays another Customer\'s cart',
    t5('@security', '@cross-03-24'), async ({ api, actors }) => {
      const admin = await actors('admin');
      const category = await createCategory(admin, `Owner ${token()}`);
      const a = await seedCartProduct(admin, category.id, `${word()} mine`, '30.00');
      const b = await seedCartProduct(admin, category.id, `${word()} theirs`, '40.00');
      const first = await registerThroughApi(api);
      const second = await registerThroughApi(api);
      const mine = accountCartApi(api, first);
      const theirs = accountCartApi(api, second);
      const mergeId = randomUUID();
      const merged = await mine.merge(mergeId, [{ productId: a.id, quantity: 2 }]);
      await mine.seen();

      expect(await theirs.get(), 'the other Customer starts empty').toEqual(emptyCart());
      await theirs.put(b.id, 1);
      await theirs.remove(a.id);
      const reused = await theirs.merge(mergeId, [{ productId: a.id, quantity: 5 }]);
      expect(reused.merge, 'a merge id is per User: the other Customer\'s use of it is a first merge').toMatchObject({
        mergeId, replayed: false, merged: [a.id],
      });
      expect(cartQuantities(reused)).toEqual([[b.id, 1], [a.id, 5]]);
      expect(reused.seenPrices, 'no seen price leaks').toEqual([]);

      const again = await mine.get();
      expect(cartQuantities(again), 'my cart is unchanged').toEqual(cartQuantities(merged));
      expect(again.seenPrices).toEqual([{ productId: a.id, price: '30.00' }]);
      expect((await mine.merge(mergeId, [{ productId: a.id, quantity: 2 }])).merge!.replayed, 'and my id still replays').toBe(true);
      expect(storedAccountCart(first.username)).toEqual({ lines: [[a.id, 2]], merges: 1 });
      expect(storedAccountCart(second.username)).toEqual({ lines: [[b.id, 1], [a.id, 5]], merges: 1 });

      // Staff have a cart of their own like any User; a staff token opens no one else's.
      const staffCart = await api.get(`${apiUrl}${accountCartPaths.cart}`, { headers: await admin.authorization() });
      expect(cartQuantities(await expectAccountCartOk(staffCart)), 'a staff token reads only its own cart').toEqual([]);
    });

  test('E2E-24-09 other methods and unknown sub-paths are not cart routes',
    t5('@security'), async ({ api }) => {
      const customer = await registerThroughApi(api);
      const account = accountCartApi(api, customer);
      const id = randomUUID();
      const attempts: ['GET' | 'PUT' | 'POST' | 'DELETE', string][] = [
        ['POST', accountCartPaths.cart], ['PUT', accountCartPaths.cart], ['DELETE', accountCartPaths.cart],
        ['GET', accountCartPaths.line(id)], ['POST', accountCartPaths.line(id)], ['GET', accountCartPaths.merges],
        ['DELETE', accountCartPaths.merges], ['GET', accountCartPaths.seenPrices], ['DELETE', accountCartPaths.seenPrices],
        ['GET', `${accountCartPaths.cart}/lines`], ['DELETE', `${accountCartPaths.cart}/lines`],
      ];
      for (const [method, path] of attempts) {
        const response = await account.raw(method, path, method === 'GET' || method === 'DELETE' ? undefined : {});
        // Outside the exact cart routes the token is not read: the deny-all rule answers 401, and the CSRF filter
        // stops an unsafe method with 403 first. Either way it is a bounded refusal that changes nothing.
        expect([401, 403, 404, 405], `${method} on a path that is not a cart route`).toContain(response.status());
        // The CSRF refusal issues its own token cookie; nothing else may be set.
        const cookie = response.headers()['set-cookie'];
        if (response.status() === 403) expect(cookie ?? 'XSRF-TOKEN=').toMatch(/^XSRF-TOKEN=[^\n]*$/);
        else expect(cookie).toBeUndefined();
        expect((await response.text()).length).toBeLessThan(512);
      }
      expect(storedAccountCart(customer.username)).toEqual({ lines: [], merges: 0 });
    });
});
