import { describe, expect, it, vi } from 'vitest';
import { originRule, parseJourneyArguments, runHostedJourney } from '../tools/hosted-journey';

// U-57-11 to U-57-13: the Ticket 57 hosted checks and journey against a mocked fetch that plays one site. No server is
// started.

const origin = 'https://shop.example.test';
const fee = '60.00';
const tablet = { id: '7b0d0f5e-0000-4000-8000-000000000002', name: 'Journey Test Tablet',
  price: { sellingPrice: '100.00', mrp: null, price: '90.00', saving: '10.00', discount: null } };
const otherTablet = { ...tablet, id: '7b0d0f5e-0000-4000-8000-000000000001', name: 'Journey Test Tablet Plus',
  price: { ...tablet.price, price: '500.00' } };
const total = '150.00';
const orderId = '7b0d0f5e-0000-4000-8000-000000000003';
const trackingNumber = 'MW-7K3D-9QXA';

const journeySteps = ['health 200', 'product 200', 'fee 200', 'register 201', 'sign in 200', 'cart 200',
  'order 201', 'read back 200', 'refused 403'];
const checkSteps = ['liveness 200', 'readiness 200', 'home 200', 'metrics 404'];
const passed = (steps: string[]) => steps.map((step) => `${step} - pass`);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const placed = (orderTotal: string) => json({ replayed: false,
  order: { trackingNumber, status: 'PLACED', paymentMethod: 'COD', summary: { total: orderTotal } } }, 201);

type Order = { paymentMethod: string; expectedTotal: string; lines: unknown; address: { mobile: string } };
type Answer = (init: RequestInit) => Response;

/** One site with the answers the hosted stack gives; `changed` replaces the answer of a `METHOD /path`. */
function fakeSite(changed: Record<string, Answer> = {}) {
  const users = new Map<string, string>();
  const tokens = new Set<string>();
  const orders: Order[] = [];
  let cart = '';
  const signedIn = (init: RequestInit) =>
    tokens.has(new Headers(init.headers).get('authorization')?.replace(/^Bearer /, '') ?? '');
  const own = (answer: Answer): Answer => (init) => signedIn(init) ? answer(init) : json({}, 401);
  const body = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, string>;
  const answers: Record<string, Answer> = {
    'GET /actuator/health/liveness': () => json({ status: 'UP' }),
    'GET /actuator/health/readiness': () => json({ status: 'UP' }),
    'GET /actuator/metrics': () => json({}, 404),
    'GET /': () => new Response('<html></html>'),
    'POST /api/products/search': (init) => json({ items: body(init).q === tablet.name ? [otherTablet, tablet] : [] }),
    'GET /api/checkout/delivery-fee': () => json({ deliveryFee: fee }),
    'POST /api/auth/register': (init) => {
      users.set(body(init).username ?? '', body(init).password ?? '');
      return json({}, 201);
    },
    'POST /api/auth/login': (init) => {
      const { identifier = '', password } = body(init);
      if (users.get(identifier) !== password) return json({}, 401);
      const accessToken = `synthetic-token-${tokens.size}`;
      tokens.add(accessToken);
      return json({ accessToken });
    },
    [`PUT /api/user/me/cart/lines/${tablet.id}`]: own((init) => {
      cart = JSON.stringify([{ productId: tablet.id, quantity: Number(body(init).quantity) }]);
      return json({});
    }),
    'POST /api/user/me/orders': own((init) => {
      const order = JSON.parse(String(init.body)) as Order;
      orders.push(order);
      return order.expectedTotal === total && JSON.stringify(order.lines) === cart ? placed(total)
        : json({ code: 'CHECKOUT_CHANGED' }, 409);
    }),
    'GET /api/user/me/orders': own(() => json({ items: [{ id: orderId, trackingNumber, total }], totalItems: 1 })),
    [`GET /api/user/me/orders/${orderId}`]: own(() => json({ id: orderId, trackingNumber, summary: { total } })),
    'GET /api/staff/me': own(() => json({ code: 'ACCESS_DENIED' }, 403)),
    ...changed,
  };
  const fetch = vi.fn(async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const answer = url.origin === origin ? answers[`${init.method ?? 'GET'} ${url.pathname}`] : undefined;
    if (!answer) throw new TypeError('fetch failed');
    return answer(init);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, orders };
}

function captured() {
  const lines: string[] = [];
  return { lines, output: { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) } };
}

describe('parseJourneyArguments', () => {
  it.each([
    [['https://shop.example.test', fee], { mode: 'journey', origin: 'https://shop.example.test', fee }],
    [['check', 'http://localhost:8080/'], { mode: 'check', origin: 'http://localhost:8080' }],
    [['check', 'http://127.0.0.1:18080'], { mode: 'check', origin: 'http://127.0.0.1:18080' }],
    [['http://[::1]:18080', fee], { mode: 'journey', origin: 'http://[::1]:18080', fee }],
  ])('U-57-11 accepts %j', (args, command) => {
    expect(parseJourneyArguments(args)).toEqual(command);
  });
});

describe('runHostedJourney', () => {
  it.each([
    ['http to another host', 'http://shop.example.test'],
    ['user info', 'https://probe:Secret-pw@shop.example.test'],
    ['a path', 'https://shop.example.test/api'],
    ['a query', 'https://shop.example.test/?token=abc'],
  ])('U-57-11 refuses %s before any request, without echoing it', async (_, value) => {
    for (const args of [['check', value], [value, fee]]) {
      const site = fakeSite();
      const { lines, output } = captured();

      expect(await runHostedJourney(args, output, { fetch: site.fetch, waitMs: 0 })).toBe(1);
      expect(lines).toEqual([originRule]);
      expect(site.fetch).not.toHaveBeenCalled();
    }
  });

  it.each<[string, string, Answer, number, string]>([
    ['only another Product is found', 'POST /api/products/search', () => json({ items: [otherTablet] }), 1,
      'product 200'],
    ['the delivery fee differs', 'GET /api/checkout/delivery-fee', () => json({ deliveryFee: '70.00' }), 2, 'fee 200'],
    ['the Order total differs', 'POST /api/user/me/orders', () => placed('999.00'), 6, 'order 201'],
    ['the Order cannot be read', `GET /api/user/me/orders/${orderId}`, () => json({}, 404), 7, 'read back 404'],
    ['the staff route answers', 'GET /api/staff/me', () => json({}), 8, 'refused 200'],
  ])('U-57-12 stops the journey when %s', async (_, route, answer, before, failed) => {
    const site = fakeSite({ [route]: answer });
    const { lines, output } = captured();

    expect(await runHostedJourney([origin, fee], output, { fetch: site.fetch })).toBe(1);
    expect(lines.join('\n').split('\n')).toEqual([...passed(journeySteps.slice(0, before)), `${failed} - FAIL`]);
  });

  it.each<[string, Answer, number, string]>([
    ['GET /actuator/health/readiness', () => json({ status: 'DOWN' }, 503), 1, 'readiness 503'],
    ['GET /actuator/metrics', () => json({}), 3, 'metrics 200'],
  ])('U-57-12 fails the check on the answer of %s', async (route, answer, before, failed) => {
    const site = fakeSite({ [route]: answer });
    const { lines, output } = captured();

    expect(await runHostedJourney(['check', origin], output, { fetch: site.fetch, waitMs: 0 })).toBe(1);
    expect(lines.join('\n').split('\n')).toEqual([...passed(checkSteps.slice(0, before)), `${failed} - FAIL`]);
  });

  it('U-57-13 passes a good journey, printing step names and statuses only', async () => {
    const site = fakeSite();
    const { lines, output } = captured();

    expect(await runHostedJourney([origin, fee], output, { fetch: site.fetch })).toBe(0);
    expect(await runHostedJourney([origin, fee], output, { fetch: site.fetch })).toBe(0);
    expect(lines.join('\n').split('\n')).toEqual([...passed(journeySteps), ...passed(journeySteps)]);
    expect(site.orders[0]).toMatchObject({ paymentMethod: 'COD', expectedTotal: total,
      lines: [{ productId: tablet.id, quantity: 1 }] });
    // Every run delivers to the one synthetic mobile.
    expect(site.orders[0]?.address.mobile).toMatch(/^01\d{9}$/);
    expect(site.orders[1]?.address.mobile).toBe(site.orders[0]?.address.mobile);
  });

  it('U-57-13 keeps the text of a failed request out of the output', async () => {
    const site = fakeSite({ [`GET /api/user/me/orders/${orderId}`]: (init) => {
      throw new RangeError(`${new Headers(init.headers).get('authorization')} ${trackingNumber}`);
    } });
    const { lines, output } = captured();

    expect(await runHostedJourney([origin, fee], output, { fetch: site.fetch })).toBe(1);
    expect(lines.join('\n').split('\n'))
      .toEqual([...passed(journeySteps.slice(0, 7)), 'read back unreachable - FAIL']);
  });

  it('U-57-13 passes the check of a site that answers only after a while', async () => {
    const site = fakeSite();
    vi.mocked(site.fetch).mockRejectedValueOnce(new TypeError('fetch failed'));
    const { lines, output } = captured();

    expect(await runHostedJourney(['check', origin], output, { fetch: site.fetch, waitMs: 5_000, intervalMs: 1 }))
      .toBe(0);
    expect(lines.join('\n').split('\n').slice(-checkSteps.length)).toEqual(passed(checkSteps));
  });
});
