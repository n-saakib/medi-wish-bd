import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import path from 'node:path';
import type { APIRequestContext, Locator, Page, Request } from '@playwright/test';
import {
  copy, createCategory, createProduct, equipmentDraft, expect, expectJson, getProduct, openProduct,
  productEditor, tabTo, test, token, type ApiActor, type Product,
} from './catalogSupport';
import { largePng, maxImageBytes, validJpeg, validPng } from './imageFixtures';
import {
  expectImage, expectImageError, imagePath, imagesRoute, listImages, optimizedImage, optimizerUrl, publicImage, removeImage,
  reorderImages, storageFiles, updateAlt, uploadImage, type ImageView,
} from './productImageSupport';
import { signedInModerator } from './support';
import { accessTokenLifetimeMs, apiUrl, frontendUrl, removeRole, rolledBackSql } from './testApi';

/** Real browser/API journeys. Routes are intercepted only to delay requests or inject deliberate dependency failures. */
const text = {
  uploaded: 'Image uploaded.', uploading: 'Uploading image…', invalid: 'The file is not a valid JPG or PNG image within the size limits.',
  changed: 'The images changed in another session. The list has been refreshed.',
  alreadyRemoved: 'This image was already removed. The list has been refreshed.', denied: 'You don’t have permission to do that.',
};
type FilePayload = { name: string; mimeType: string; buffer: Buffer };
const png = (name = 'front.png'): FilePayload => ({ name, mimeType: 'image/png', buffer: validPng() });
const jpg = (name = 'front.jpg'): FilePayload => ({ name, mimeType: 'image/jpeg', buffer: validJpeg() });
const fakePng = (): FilePayload => ({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('Synthetic text, not a picture') });
const imagesPath = (id: string) => `/api/staff/products/${id}/images`;
function card(page: Page): Locator {
  return page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Images', exact: true }) });
}
const thumbnails = (page: Page) => card(page).getByRole('button', { name: /^Image [1-8]:/ });
const dialog = (page: Page) => page.getByRole('dialog');
const message = (page: Page, value: string) => card(page).getByText(value, { exact: true })
  .or(card(page).getByRole('status').filter({ hasText: value }));
const uploadControl = (page: Page) => card(page).getByRole('button', { name: 'Upload image', exact: true });

async function product(actor: ApiActor): Promise<Product> {
  return createProduct(actor, equipmentDraft((await createCategory(actor)).id));
}
async function seed(api: APIRequestContext, actor: ApiActor, productId: string,
                    options: { altText?: string } = {}): Promise<ImageView> {
  const response = await uploadImage(api, actor, productId, validPng(), options);
  expect(response.status()).toBe(201);
  const image = await response.json() as ImageView;
  expectImage(image);
  return image;
}
async function choose(page: Page, control: Locator, file: FilePayload = png(), keyboard = false): Promise<void> {
  const choosing = page.waitForEvent('filechooser');
  if (keyboard) { await tabTo(page, control); await page.keyboard.press('Enter'); }
  else await control.click();
  await (await choosing).setFiles(file);
}
async function upload(page: Page, file: FilePayload = png()): Promise<void> {
  const productId = new URL(page.url()).pathname.split('/').at(-1)!;
  // The shared session client retries one 401 after renewing an expired token. Await the command's final answer.
  const answered = page.waitForResponse((response) => isUpload(response.request(), productId) && response.status() !== 401);
  await choose(page, uploadControl(page), file);
  expect([200, 201]).toContain((await answered).status());
  await expect(message(page, text.uploaded)).toBeVisible();
}
async function expectIdle(page: Page, count: number): Promise<void> {
  await expect(thumbnails(page)).toHaveCount(count);
  await expect(card(page).getByText('Loading images…', { exact: true })).toHaveCount(0);
}
/** Responsive srcset density can alter natural dimensions; decode proves the rendered image is usable. */
async function expectDecodedImage(image: Locator): Promise<void> {
  await expect.poll(() => image.evaluate(async (element) => {
    const displayed = element as HTMLImageElement;
    try {
      await displayed.decode();
      return displayed.complete && displayed.naturalWidth > 0 && displayed.naturalHeight > 0;
    } catch { return false; }
  })).toBe(true);
}
/** The thumbnail shows exactly this public image through the built optimizer. */
async function expectOptimized(thumbnail: Locator, image: ImageView): Promise<void> {
  const displayed = thumbnail.getByRole('img');
  await expect(displayed).toHaveAttribute('src', /\/_next\/image\?/);
  const optimized = new URL(await displayed.getAttribute('src') as string, frontendUrl);
  expect(optimized.origin).toBe(frontendUrl);
  expect(optimized.pathname).toBe('/_next/image');
  expect(optimized.searchParams.get('url')).toBe(publicImage(image.url));
}
function isUpload(request: Request, productId: string): boolean {
  return request.method() === 'POST' && new URL(request.url()).pathname === imagesPath(productId);
}
/** Capture the actual serialized multipart Request before Chromium omits file bytes from CDP. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    type Upload = { url: string; contentType: string; body: Promise<string>; response: Promise<string> };
    const state = window as unknown as {
      __t15Uploads: Upload[]; __t15Dispatch: { method: string; dialogVisible: boolean }[];
      __t15DispatchProduct?: string;
    };
    state.__t15Uploads = []; state.__t15Dispatch = [];
    const originalFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = input instanceof globalThis.Request ? input.url : String(input);
      const method = (init?.method ?? (input instanceof globalThis.Request ? input.method : 'GET')).toUpperCase();
      const pathname = new URL(url, location.href).pathname;
      const prefix = `/api/staff/products/${state.__t15DispatchProduct}`;
      if ((method === 'POST' && pathname === `${prefix}/images`)
        || (method === 'DELETE' && pathname.startsWith(`${prefix}/images/`))
        || (method === 'PUT' && pathname === `${prefix}/image-order`)) {
        state.__t15Dispatch.push({ method, dialogVisible: [...document.querySelectorAll('dialog,[role="dialog"]')]
          .some((element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden') });
      }
      if (method !== 'POST' || !/^\/api\/staff\/products\/[^/]+\/images$/.test(pathname)) {
        return originalFetch.call(this, input, init);
      }
      const request = new globalThis.Request(input, init);
      const body = request.clone().blob().then((blob) => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      }));
      // Send exactly the Request whose bytes were captured; do not fulfill or alter a feature response.
      const response = originalFetch.call(this, request);
      const responseBody = response.then((answer) => answer.clone().text());
      // Abort journeys intentionally reject fetch; observing them must not create an unhandled rejection.
      void responseBody.catch(() => undefined);
      state.__t15Uploads.push({ url: request.url, contentType: request.headers.get('content-type') ?? '', body, response: responseBody });
      return response;
    };
  });
});

const observedBodies = new WeakMap<Request, Promise<Buffer>>();
async function observedUpload(request: Request, part: 'body' | 'response'): Promise<string> {
  return request.frame().page().evaluate(async ({ url, contentType, part }) => {
    const state = window as unknown as { __t15Uploads: {
      url: string; contentType: string; body: Promise<string>; response: Promise<string>;
    }[] };
    const upload = state.__t15Uploads.find((value) => value.url === url && value.contentType === contentType);
    if (!upload) throw new Error('No before-dispatch observation of this exact multipart boundary');
    return await upload[part];
  }, { url: request.url(), contentType: request.headers()['content-type'], part });
}
function requestBody(request: Request): Promise<Buffer> {
  let body = observedBodies.get(request);
  if (!body) { body = observedUpload(request, 'body').then((value) => Buffer.from(value, 'base64')); observedBodies.set(request, body); }
  return body;
}

function recordUploads(page: Page, productId: string): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => {
    if (!isUpload(request, productId)) return;
    requests.push(request);
    // Cache while this document is live, so reloads cannot erase an earlier command's bytes.
    void requestBody(request).catch(() => undefined);
  });
  return requests;
}
/** Every image command of one Product, and those still in flight. */
function watchCommands(page: Page, productId: string): { requests: Request[]; pending: Set<Request> } {
  const requests: Request[] = [];
  const pending = new Set<Request>();
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (['POST', 'PUT', 'DELETE'].includes(request.method()) &&
      (pathname.startsWith(imagesPath(productId)) || pathname === `/api/staff/products/${productId}/image-order`)) {
      requests.push(request); pending.add(request);
    }
  });
  page.on('requestfinished', (request) => pending.delete(request));
  page.on('requestfailed', (request) => pending.delete(request));
  return { requests, pending };
}
/** Count command attempts while allowing only the shared client's one proven 401 retry per attempt. */
async function commandAttempts(requests: Request[]): Promise<Request[]> {
  const commands: Request[] = [];
  let unauthorized: Request | undefined;
  for (const request of requests) {
    if ((await request.response())?.status() === 401) {
      expect(unauthorized, 'at most one silent renewal per command attempt').toBeUndefined();
      unauthorized = request;
      continue;
    }
    if (unauthorized) {
      expect(request.method()).toBe(unauthorized.method());
      expect(request.url()).toBe(unauthorized.url());
      if ((unauthorized.headers()['content-type'] ?? '').startsWith('multipart/form-data')) {
        expect(await multipartFile(request)).toEqual(await multipartFile(unauthorized));
        expect(await multipartFields(request)).toEqual(await multipartFields(unauthorized));
      } else {
        expect(request.headers()['content-type']).toBe(unauthorized.headers()['content-type']);
        expect(request.postDataJSON()).toEqual(unauthorized.postDataJSON());
      }
      unauthorized = undefined;
    }
    commands.push(request);
  }
  expect(unauthorized, 'every 401 must be followed by its command retry').toBeUndefined();
  return commands;
}
/** Read a plain multipart field without assuming the random boundary the browser chose. */
async function field(request: Request, name: string): Promise<string | null> {
  const body = (await requestBody(request)).toString('latin1');
  return new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r\\n]*)`).exec(body)?.[1] ?? null;
}
/** Extract only the file part; compare bytes independently of the browser's regenerated multipart boundary. */
async function multipartFile(request: Request): Promise<FilePayload> {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(request.headers()['content-type'] ?? '');
  expect(boundary, 'upload has a multipart boundary').not.toBeNull();
  const body = await requestBody(request);
  expect(body, 'upload body is observable').not.toBeNull();
  const header = /Content-Disposition: form-data; name="file"; filename="([^"]*)"\r\nContent-Type: ([^\r\n]+)\r\n\r\n/.exec(body!.toString('latin1'));
  expect(header, 'upload contains its file part with a filename and MIME type').not.toBeNull();
  const start = header!.index + header![0].length;
  const end = body!.indexOf(Buffer.from(`\r\n--${boundary![1] ?? boundary![2]}`), start);
  expect(end).toBeGreaterThanOrEqual(start);
  return { name: header![1], mimeType: header![2], buffer: body!.subarray(start, end) };
}
/** Preserve every ordinary multipart field, including duplicate fields, independently of the boundary. */
async function multipartFields(request: Request): Promise<string[][]> {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(request.headers()['content-type'] ?? '');
  expect(boundary, 'command has a multipart boundary').not.toBeNull();
  const body = await requestBody(request);
  expect(body, 'command body is observable').not.toBeNull();
  return body!.toString('latin1').split(`--${boundary![1] ?? boundary![2]}`).flatMap((part) => {
    const match = /Content-Disposition: form-data; name="([^"]+)"\r\n\r\n([\s\S]*)\r\n$/.exec(part);
    return match ? [[match[1], match[2]]] : [];
  }).sort(([left], [right]) => left.localeCompare(right));
}
async function expectTargets(scope: Locator): Promise<void> {
  for (const field of await scope.locator('input:not([type="file"]),textarea,select').all()) {
    if (await field.isVisible()) await expect(field).toHaveAccessibleName(/\S/);
  }
  for (const target of await scope.locator('button,input:not([type="file"]),textarea,select').all()) {
    if (!await target.isVisible()) continue;
    const box = await target.boundingBox();
    expect(box, 'visible interactive target has a measurable box').not.toBeNull();
    expect(box!.width, 'minimum target width').toBeGreaterThanOrEqual(44);
    expect(box!.height, 'minimum target height').toBeGreaterThanOrEqual(44);
  }
}
function rowCount(productId: string): number {
  const outcome = rolledBackSql(`SELECT count(*) FROM product_images WHERE product_id = '${productId}';`);
  expect(outcome.error).toBe('');
  return Number(outcome.output);
}
function productFiles(productId: string): string[] {
  return storageFiles().filter((file) => file.startsWith(`products/${productId}/`));
}

test('E2E-15-14 E2E-15-17 E2E-15-18 E2E-15-19 a Moderator uploads a PNG, replaces it with a JPEG, describes, makes main and removes; it survives a reload, the picture decodes, the Product version and history stay the same and a Product edit still saves',
  { tag: ['@t15', '@t15-T7', '@smoke', '@cross-14-15'] }, async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');
    const saved = await product(actor);
    const catalogBefore = await getProduct(actor, saved.id);
    await openProduct(page, saved);

    const expectThumbnailOrder = async (expected: ImageView[]) => {
      await expectIdle(page, expected.length);
      for (const [index, image] of expected.entries()) {
        const thumbnail = thumbnails(page).nth(index);
        await expect(thumbnail).toHaveCSS('border-width', index === 0 ? '2px' : '0px');
        if (index === 0) {
          await expect(thumbnail).toHaveCSS('border-style', 'solid');
          await expect(thumbnail).toHaveCSS('border-color', 'rgb(23, 107, 86)');
        }
        await expectOptimized(thumbnail, image);
      }
    };

    await test.step('upload a PNG and see it after a reload; a Customer is refused', async () => {
      await upload(page);
      await expectIdle(page, 1);
      const [image] = (await listImages(actor, saved.id)).images;
      expect(image).toBeDefined();
      await page.reload();
      await expectIdle(page, 1);
      const displayed = thumbnails(page).first().getByRole('img');
      await expect(displayed).toHaveAttribute('alt', `${saved.name}, image 1`);
      await expect(displayed).toHaveAttribute('width', String(image.width));
      await expect(displayed).toHaveAttribute('height', String(image.height));
      await expectDecodedImage(displayed);
      await expectOptimized(thumbnails(page).first(), image);
      await expectImageError(await uploadImage(api, await actors('customer'), saved.id, validPng()), 403, 'ACCESS_DENIED');
      expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual([image.id]);
    });

    await upload(page, png('second.png'));
    const original = (await listImages(actor, saved.id)).images;
    await expectThumbnailOrder(original);

    const dispatched: string[] = [];
    const observeDispatch = (productId: string) => {
      const state = window as unknown as {
        __t15DispatchProduct: string; __t15Dispatch: { method: string; dialogVisible: boolean }[];
      };
      state.__t15DispatchProduct = productId; state.__t15Dispatch = [];
    };
    await page.addInitScript(observeDispatch, saved.id);
    await page.evaluate(observeDispatch, saved.id);
    const expectClosedAtDispatch = async (method: string) => {
      const observations = await page.evaluate(() => {
        const state = window as unknown as { __t15Dispatch: { method: string; dialogVisible: boolean }[] };
        return state.__t15Dispatch.splice(0);
      });
      expect(observations.length, 'command was synchronously observed in browser transport').toBeGreaterThan(0);
      for (const observation of observations) {
        expect(observation.method).toBe(method);
        expect(observation.dialogVisible, 'dialog is closed before fetch/XHR dispatch').toBe(false);
        dispatched.push(observation.method);
      }
    };

    await test.step('make the second image main', async () => {
      await thumbnails(page).first().click();
      await expect(dialog(page).getByRole('button', { name: 'Make main image' })).toHaveCount(0);
      await dialog(page).getByRole('button', { name: 'Close', exact: true }).last().click();
      await thumbnails(page).nth(1).click();
      await dialog(page).getByRole('button', { name: 'Make main image' }).click();
      await expect(dialog(page)).not.toBeVisible();
      await expect(card(page).getByRole('status').filter({ hasText: /main image/i })).toBeVisible();
      await expect(thumbnails(page).first()).toBeFocused();
      expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual([original[1].id, original[0].id]);
      await expectThumbnailOrder([original[1], original[0]]);
      await expectClosedAtDispatch('PUT');
      await page.reload();
      await expectThumbnailOrder([original[1], original[0]]);
    });

    let replaced: ImageView[] = [];
    await test.step('replace it with a JPEG that decodes after a reload', async () => {
      await thumbnails(page).first().click();
      await choose(page, dialog(page).getByRole('button', { name: 'Replace image' }), jpg('replacement.jpg'));
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, 'Image replaced.')).toBeVisible();
      await expect(thumbnails(page).first()).toBeFocused();
      replaced = (await listImages(actor, saved.id)).images;
      expect(replaced[0].id).not.toBe(original[1].id);
      expect(replaced[0].url).not.toBe(original[1].url);
      expect(replaced[1].id).toBe(original[0].id);
      expect(replaced[0]).toMatchObject({ contentType: 'image/jpeg', width: 8, height: 6 });
      expect(replaced[0].url).toMatch(/\.jpg$/);
      await expectThumbnailOrder(replaced);
      expect((await api.get(publicImage(original[1].url))).status()).toBe(404);
      await expectClosedAtDispatch('POST');
      await page.reload();
      await expectThumbnailOrder(replaced);
      const displayed = thumbnails(page).first().getByRole('img');
      await expect(displayed).toHaveAttribute('alt', `${saved.name}, image 1`);
      await expect(displayed).toHaveAttribute('width', '8');
      await expect(displayed).toHaveAttribute('height', '6');
      await expectDecodedImage(displayed);
    });

    await test.step('a description persists and a blank one falls back to the numbered name', async () => {
      await thumbnails(page).nth(1).click();
      const description = 'Synthetic strip, front';
      await dialog(page).getByLabel('Description (alt text)').fill(`  ${description}  `);
      await dialog(page).getByRole('button', { name: 'Save description' }).click();
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, 'Description saved.')).toBeVisible();
      await expect(thumbnails(page).nth(1)).toBeFocused();
      expect((await listImages(actor, saved.id)).images[1].altText).toBe(description);
      await expect(thumbnails(page).nth(1)).toHaveAccessibleName(`Image 2: ${description}`);
      await expect(thumbnails(page).nth(1).getByRole('img')).toHaveAttribute('alt', description);
      await page.reload();
      await expect(thumbnails(page).nth(1).getByRole('img')).toHaveAttribute('alt', description);
      await thumbnails(page).nth(1).click();
      await expect(dialog(page).getByLabel('Description (alt text)')).toHaveValue(description);
      await expect(dialog(page).getByText('Leave empty to use the product name.', { exact: true })).toBeVisible();
      await dialog(page).getByLabel('Description (alt text)').fill('   ');
      await dialog(page).getByRole('button', { name: 'Save description' }).click();
      await expect(message(page, 'Description saved.')).toBeVisible();
      await expect(thumbnails(page).nth(1)).toHaveAccessibleName(`Image 2: ${saved.name}, image 2`);
      await expect(thumbnails(page).nth(1).getByRole('img')).toHaveAttribute('alt', `${saved.name}, image 2`);
      await page.reload();
      await expect(thumbnails(page).nth(1).getByRole('img')).toHaveAttribute('alt', `${saved.name}, image 2`);
      expect((await listImages(actor, saved.id)).images[1].altText).toBeNull();
    });

    await test.step('removal is confirmed and persists', async () => {
      await thumbnails(page).first().click();
      await dialog(page).getByRole('button', { name: 'Remove image' }).click();
      await expect(dialog(page).getByText('Remove this image? Customers will no longer see it.', { exact: true })).toBeVisible();
      await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click();
      expect((await listImages(actor, saved.id)).images).toHaveLength(2);
      await dialog(page).getByRole('button', { name: 'Remove image' }).click();
      await dialog(page).getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, 'Image removed.')).toBeVisible();
      await expect(thumbnails(page).first()).toBeFocused();
      expect((await api.get(publicImage(replaced[0].url))).status()).toBe(404);
      await expectClosedAtDispatch('DELETE');
      await page.reload();
      expect((await listImages(actor, saved.id)).images.map(({ id, position }) => ({ id, position })))
        .toEqual([{ id: original[0].id, position: 0 }]);
      await expectThumbnailOrder([original[0]]);
    });

    await test.step('image commands left the Product version and history alone, and a Product edit still saves', async () => {
      const unchanged = await getProduct(actor, saved.id);
      expect(unchanged.version).toBe(catalogBefore.version);
      expect(unchanged.history).toEqual(catalogBefore.history);
      expect(unchanged.updatedAt).toBe(catalogBefore.updatedAt);
      const editor = productEditor(page);
      const brandName = `Image brand ${token()}`;
      const name = `Renamed image Product ${token()}`;
      await editor.brandName.fill(brandName);
      await editor.name.fill(name);
      await editor.save.click();
      await expect(editor.status(copy.productSaved)).toBeVisible();
      const changed = await getProduct(actor, saved.id);
      expect(changed).toMatchObject({ name, brandName, version: catalogBefore.version + 1 });
      expect(changed.history).toHaveLength(catalogBefore.history.length + 1);
      await expect(thumbnails(page).first().getByRole('img')).toHaveAttribute('alt', `${name}, image 1`);
      expect((await listImages(actor, saved.id)).images[0].altText).toBeNull();
      expect((await api.get(publicImage(original[0].url))).status()).toBe(200);
      await page.reload();
      await expectIdle(page, 1);
    });

    await test.step('removing the last image focuses the upload control', async () => {
      await thumbnails(page).first().click();
      await dialog(page).getByRole('button', { name: 'Remove image' }).click();
      await dialog(page).getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(uploadControl(page)).toBeFocused();
      await expectClosedAtDispatch('DELETE');
      expect(new Set(dispatched)).toEqual(new Set(['PUT', 'POST', 'DELETE']));
      expect(dispatched.filter((method) => method === 'DELETE').length).toBeGreaterThanOrEqual(2);
      await page.reload();
      await expectIdle(page, 0);
    });
  });

test('E2E-15-15 E2E-15-16 a wrong type, too large and fake PNG are refused with focus on the message; the same file name works after correction and exactly 3 MiB is accepted; a refused replacement keeps the old image; a refused next file drops the old retry; every file input is empty after each choice',
  { tag: ['@t15', '@t15-T5'] }, async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');
    const saved = await product(actor);
    await openProduct(page, saved);
    await expectIdle(page, 0);
    const requests = recordUploads(page, saved.id);
    const uploadPath = `${apiUrl}${imagesPath(saved.id)}`;
    const fileInputs = page.locator('input[type="file"]');
    // Choosing the same name again cannot prove the reset: setInputFiles always fires the change event.
    const expectEmptyInputs = async () => {
      await expect(fileInputs).toHaveCount(1);
      await expect(fileInputs).toHaveValue('');
    };
    const abortUpload = () => page.route(uploadPath, (route) => route.request().method() === 'POST'
      ? route.abort('failed') : route.continue());
    const replaceFirst = async (file: FilePayload) => {
      await thumbnails(page).first().click();
      await choose(page, dialog(page).getByRole('button', { name: 'Replace image' }), file);
    };
    const tryAgain = card(page).getByRole('button', { name: 'Try again' });

    await test.step('size, type and extension are refused without sending', async () => {
      for (const file of [
        { name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(3_145_729) },
        { name: 'photo.webp', mimeType: 'image/webp', buffer: Buffer.from('RIFF synthetic WEBP') },
        { name: 'wrong.png', mimeType: 'image/jpeg', buffer: validPng() },
        { name: 'photo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') },
      ]) {
        await choose(page, uploadControl(page), file);
        await expect(card(page).getByRole('status')).toBeVisible();
        await expect(card(page).getByRole('status')).toBeFocused();
        await expect(card(page).getByRole('status')).toHaveText(file.buffer.length > 3_145_728 ? /3 MB/ : /JPG or PNG/);
        expect(requests).toHaveLength(0);
        await expect(tryAgain).toHaveCount(0);
        await expectEmptyInputs();
      }
      expect((await listImages(actor, saved.id)).images).toEqual([]);
    });

    await test.step('a fake PNG is refused by the server and adds nothing', async () => {
      await choose(page, uploadControl(page), fakePng());
      await expect(message(page, text.invalid)).toBeFocused();
      await expectEmptyInputs();
      expect(await commandAttempts(requests)).toHaveLength(1);
      await expect(tryAgain).toHaveCount(0);
      expect((await listImages(actor, saved.id)).images).toEqual([]);
      await page.reload();
      await expectIdle(page, 0);
      await expect(uploadControl(page)).toBeVisible();
    });

    await test.step('the refused name works once corrected, at exactly 3 MiB', async () => {
      // A complete PNG followed by padding discarded by re-encoding.
      const bytes = Buffer.alloc(maxImageBytes);
      validPng().copy(bytes);
      expect(bytes.length).toBe(3_145_728);
      await upload(page, { name: 'large.png', mimeType: 'image/png', buffer: bytes });
      await expectEmptyInputs();
      expect(await commandAttempts(requests)).toHaveLength(2);
      const persisted = (await listImages(actor, saved.id)).images;
      expect(persisted).toHaveLength(1);
      expect(persisted[0]).toMatchObject({ contentType: 'image/png', width: 32, height: 24 });
      expect(persisted[0].byteSize).toBeLessThan(maxImageBytes);
      await page.reload();
      await expectIdle(page, 1);
      expect((await listImages(actor, saved.id)).images).toEqual(persisted);
      const displayed = thumbnails(page).first().getByRole('img');
      await expect(displayed).toHaveAttribute('alt', `${saved.name}, image 1`);
      await expectOptimized(thumbnails(page).first(), persisted[0]);
      await expect(displayed).toHaveAttribute('width', String(persisted[0].width));
      await expect(displayed).toHaveAttribute('height', String(persisted[0].height));
      await expectDecodedImage(displayed);
    });

    await test.step('a replacement the server refuses keeps every image', async () => {
      await seed(api, actor, saved.id);
      await page.reload();
      await expectIdle(page, 2);
      const original = (await listImages(actor, saved.id)).images;
      const originalBytes = await Promise.all(original.map(async (image) => (await api.get(publicImage(image.url))).body()));
      const start = requests.length;
      const file = fakePng();
      await thumbnails(page).first().click();
      const answered = page.waitForResponse((response) => isUpload(response.request(), saved.id) && response.status() !== 401);
      await choose(page, dialog(page).getByRole('button', { name: 'Replace image' }), file);
      const refusal = await answered;
      expect(refusal.status()).toBe(400);
      expect(JSON.parse(await observedUpload(refusal.request(), 'response'))).toMatchObject({ code: 'IMAGE_INVALID' });
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, text.invalid)).toBeFocused();
      await expectEmptyInputs();
      await expect(tryAgain).toHaveCount(0);
      expect(await commandAttempts(requests.slice(start))).toHaveLength(1);
      for (const request of requests.slice(start)) {
        expect(await multipartFile(request)).toEqual(file);
        expect(await field(request, 'replaces')).toBe(original[0].id);
      }
      expect((await listImages(actor, saved.id)).images).toEqual(original);
      const expectOriginalThumbnails = async () => {
        await expectIdle(page, original.length);
        for (const [index, image] of original.entries()) {
          const thumbnail = thumbnails(page).nth(index);
          await expect(thumbnail).toHaveAccessibleName(`Image ${index + 1}: ${saved.name}, image ${index + 1}`);
          await expectOptimized(thumbnail, image);
        }
      };
      // A reload must not repair an incorrectly cleared or repointed card after refusal.
      await expectOriginalThumbnails();
      await page.reload();
      await expectOriginalThumbnails();
      expect((await listImages(actor, saved.id)).images).toEqual(original);
      for (let index = 0; index < original.length; index += 1) {
        const bytes = await api.get(publicImage(original[index].url));
        expect(bytes.status()).toBe(200);
        expect(await bytes.body()).toEqual(originalBytes[index]);
      }
    });

    for (const precheck of ['size', 'type', 'extension'] as const) {
      await test.step(`a replacement refused for its ${precheck} keeps the old image; the corrected file replaces it`, async () => {
        const before = (await listImages(actor, saved.id)).images;
        const [original, other] = before;
        const originalBytes = await (await api.get(publicImage(original.url))).body();
        const start = requests.length;
        const corrected = precheck === 'extension' ? jpg('corrected.jpg') : png('corrected.png');
        const invalid = precheck === 'size' ? { ...corrected, buffer: Buffer.alloc(3_145_729) }
          : { ...corrected, mimeType: precheck === 'type' ? 'image/webp' : 'image/png' };
        await replaceFirst(invalid);
        await expect(card(page).getByRole('status')).toHaveText(precheck === 'size' ? /3 MB/ : /JPG or PNG/);
        expect(requests).toHaveLength(start);
        await expect(tryAgain).toHaveCount(0);
        await expectEmptyInputs();
        expect((await listImages(actor, saved.id)).images).toEqual(before);
        const publicOriginal = await api.get(publicImage(original.url));
        expect(publicOriginal.status()).toBe(200);
        expect(await publicOriginal.body()).toEqual(originalBytes);
        // The accepted precheck contract does not prescribe whether the dialog stays open on refusal.
        if (await dialog(page).isVisible()) await dialog(page).getByRole('button', { name: 'Close', exact: true }).last().click();
        await replaceFirst(corrected);
        await expect(message(page, 'Image replaced.')).toBeVisible();
        await expectEmptyInputs();
        expect(await commandAttempts(requests.slice(start))).toHaveLength(1);
        for (const request of requests.slice(start)) {
          expect(await multipartFile(request)).toEqual(corrected);
          expect(await field(request, 'replaces')).toBe(original.id);
        }
        const persisted = (await listImages(actor, saved.id)).images;
        expect(persisted).toHaveLength(2);
        expect(persisted[0].id).not.toBe(original.id);
        expect(persisted[1]).toEqual(other);
        expect((await api.get(publicImage(original.url))).status()).toBe(404);
      });
    }

    await test.step('a new choice discards a failed upload, and the same file twice gets two ids', async () => {
      const start = requests.length;
      await abortUpload();
      await choose(page, uploadControl(page));
      await expect(tryAgain).toBeVisible();
      await expectEmptyInputs();
      await page.unroute(uploadPath);
      await upload(page, png('front.png'));
      await expect(tryAgain).toHaveCount(0);
      await expectEmptyInputs();
      await upload(page, png('front.png'));
      await expectEmptyInputs();
      const attempts = await commandAttempts(requests.slice(start));
      expect(attempts).toHaveLength(3);
      expect(new Set(await Promise.all(attempts.map((request) => field(request, 'id')))).size).toBe(3);
      expect((await listImages(actor, saved.id)).images).toHaveLength(4);
    });

    await test.step('a refused next file also drops the failed replacement', async () => {
      await expectIdle(page, 4);
      const before = (await listImages(actor, saved.id)).images;
      const [original] = before;
      const catalogBefore = await getProduct(actor, saved.id);
      const originalBytes = await (await api.get(publicImage(original.url))).body();
      const start = requests.length;
      await abortUpload();
      await replaceFirst(png('failed.png'));
      await expect(dialog(page)).not.toBeVisible();
      await expect(tryAgain).toBeVisible();
      expect(await commandAttempts(requests.slice(start))).toHaveLength(1);
      const failedId = await field(requests[start], 'id');
      expect(failedId).toBeTruthy();
      await page.unroute(uploadPath);
      const corrected = png('fresh.png');
      await replaceFirst({ ...corrected, mimeType: 'image/jpeg' });
      await expect(card(page).getByRole('status')).toHaveText(/JPG or PNG/);
      await expect(tryAgain).toHaveCount(0);
      expect(requests).toHaveLength(start + 1);
      await expectEmptyInputs();
      expect((await listImages(actor, saved.id)).images).toEqual(before);
      expect(await getProduct(actor, saved.id)).toEqual(catalogBefore);
      const publicOriginal = await api.get(publicImage(original.url));
      expect(publicOriginal.status()).toBe(200);
      expect(await publicOriginal.body()).toEqual(originalBytes);
      if (await dialog(page).isVisible()) await dialog(page).getByRole('button', { name: 'Close', exact: true }).last().click();
      const answered = page.waitForResponse((response) => isUpload(response.request(), saved.id) && response.status() !== 401);
      await replaceFirst(corrected);
      expect((await answered).status()).toBe(201);
      await expect(message(page, 'Image replaced.')).toBeVisible();
      await expectIdle(page, 4);
      await expectEmptyInputs();
      const attempts = await commandAttempts(requests.slice(start));
      expect(attempts).toHaveLength(2);
      const freshId = await field(attempts[1], 'id');
      expect(freshId).toBeTruthy();
      expect(freshId).not.toBe(failedId);
      for (const request of requests.slice(start + 1)) {
        expect(await multipartFile(request)).toEqual(corrected);
        expect(await field(request, 'id')).toBe(freshId);
        expect(await field(request, 'replaces')).toBe(original.id);
      }
      await expect(tryAgain).toHaveCount(0);
      expect((await listImages(actor, saved.id)).images.map(({ id }) => id))
        .toEqual([freshId, ...before.slice(1).map(({ id }) => id)]);
      expect(await getProduct(actor, saved.id)).toEqual(catalogBefore);
    });
  });

test('E2E-15-20 upload, dialog, description, make main and remove by keyboard, with modal focus, Escape and focus return',
  { tag: ['@t15', '@t15-T7'] }, async ({ page, actors }) => {
    await signedInModerator(page);
    const saved = await product(await actors('moderator'));
    await openProduct(page, saved);
    await tabTo(page, uploadControl(page));
    const focusRing = await uploadControl(page).evaluate((element) => {
      const style = getComputedStyle(element);
      return { color: style.outlineColor, width: parseFloat(style.outlineWidth), style: style.outlineStyle };
    });
    expect(focusRing.color).toBe('rgb(227, 155, 46)');
    expect(focusRing.width).toBeGreaterThanOrEqual(2);
    expect(focusRing.style).toBe('solid');
    await choose(page, uploadControl(page), png(), true);
    await expect(message(page, text.uploaded)).toBeVisible();
    await expect(thumbnails(page).first()).toBeFocused();
    await expectTargets(card(page));
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    expect(await dialog(page).evaluate((element) => element.contains(document.activeElement))).toBe(true);
    await expectTargets(dialog(page));
    // Native modal tabbing can visit browser chrome, but never the inert editor.
    const modalFocus = () => dialog(page).evaluate((element) => {
      const controls = [...element.querySelectorAll<HTMLElement>('button,input:not([type="file"]),textarea,select')]
        .filter((control) => control.checkVisibility({ visibilityProperty: true }) && control.tabIndex >= 0
          && !(control as HTMLButtonElement).disabled);
      return { count: controls.length, index: controls.indexOf(document.activeElement as HTMLElement),
        inside: element.contains(document.activeElement),
        browserChrome: document.activeElement === document.body && !document.hasFocus() };
    });
    const controlCount = (await modalFocus()).count;
    expect(controlCount).toBeGreaterThan(0);
    for (const key of ['Tab', 'Shift+Tab']) {
      const visited = new Set<number>();
      let leftDocument = false;
      for (let index = 0; index < controlCount + 2; index += 1) {
        await page.keyboard.press(key);
        const focus = await modalFocus();
        expect(focus.inside || focus.browserChrome, 'focus cannot reach the background editor').toBe(true);
        if (leftDocument) expect(focus.inside, 'tabbing from browser chrome returns to the modal').toBe(true);
        if (focus.index >= 0) visited.add(focus.index);
        leftDocument = focus.browserChrome;
      }
      if (leftDocument) {
        await page.keyboard.press(key);
        expect((await modalFocus()).inside, 'tabbing from browser chrome returns to the modal').toBe(true);
      }
      expect(visited.size, `${key} reaches every visible enabled modal control`).toBe(controlCount);
    }
    await tabTo(page, dialog(page).getByLabel('Description (alt text)'));
    await page.keyboard.type('Keyboard synthetic image');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Save description' }));
    await page.keyboard.press('Enter');
    await expect(thumbnails(page).first()).toBeFocused();
    await expect(message(page, 'Description saved.')).toBeVisible();
    await choose(page, uploadControl(page), png('keyboard-second.png'), true);
    await expect(message(page, text.uploaded)).toBeVisible();
    await expect(thumbnails(page).nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 2');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Make main image' }));
    await page.keyboard.press('Enter');
    await expect(dialog(page)).not.toBeVisible();
    await expect(thumbnails(page).first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Remove image' }));
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Cancel', exact: true }));
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await expect(dialog(page).getByRole('button', { name: 'Remove image' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(thumbnails(page).first()).toBeFocused();
    await page.keyboard.press('Enter');
    await choose(page, dialog(page).getByRole('button', { name: 'Replace image' }), png('keyboard.png'), true);
    await expect(message(page, 'Image replaced.')).toBeVisible();
    await expect(thumbnails(page).first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Remove image' }));
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await expectTargets(dialog(page));
    await tabTo(page, dialog(page).getByRole('button', { name: 'Remove', exact: true }));
    await page.keyboard.press('Enter');
    await expect(message(page, 'Image removed.')).toBeVisible();
    await expect(thumbnails(page).first()).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Remove image' }));
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toHaveAccessibleName('Image 1');
    await tabTo(page, dialog(page).getByRole('button', { name: 'Remove', exact: true }));
    await page.keyboard.press('Enter');
    await expect(uploadControl(page)).toBeFocused();
    // Status announcements must be polite and the placeholder has a meaningful accessible name.
    const status = card(page).getByRole('status');
    await expect(status).toContainText('Image removed.');
    expect([null, 'polite'], 'role=status is implicitly polite; explicit off/assertive is invalid')
      .toContain(await status.getAttribute('aria-live'));
  });

test('E2E-15-21 the image card and dialog fit at 375 and 1280 px', { tag: ['@t15', '@t15-T7'] },
  async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');
    const saved = await product(actor);
    for (let index = 0; index < 4; index += 1) await seed(api, actor, saved.id);
    for (const width of [375, 1280]) {
      await test.step(`${width} px`, async () => {
        await page.setViewportSize({ width, height: 900 });
        await openProduct(page, saved);
        await expectIdle(page, 4);
        const expectNoScroll = async () => expect(await page.evaluate(() =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
        await expectNoScroll();
        const columns = await thumbnails(page).first().evaluate((element) =>
          getComputedStyle(element.parentElement!).gridTemplateColumns.split(/\s+/).length);
        expect(columns).toBe(width === 375 ? 2 : 4);
        await thumbnails(page).first().click();
        await expect(dialog(page)).toBeVisible();
        const box = await dialog(page).boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        await expectNoScroll();
        await expectTargets(dialog(page));
      });
    }
  });

test('E2E-15-23 a Moderator who lost the role on an open Product page can change no image',
  { tag: ['@chrome-only', '@t15', '@t15-T6', '@cross-08-15', '@regression'] }, async ({ page, actors, api }) => {
    const user = await signedInModerator(page);
    const admin = await actors('admin');
    const saved = await product(admin);
    const existing = await seed(api, admin, saved.id);

    await test.step('the open page refuses the next upload', async () => {
      await openProduct(page, saved);
      await expectIdle(page, 1);
      removeRole(user.username, 'MODERATOR');
      const response = page.waitForResponse((answer) => isUpload(answer.request(), saved.id) && answer.status() !== 401);
      await choose(page, uploadControl(page));
      expect((await response).status()).toBe(403);
      await expect(message(page, text.denied)).toBeFocused();
      await expect(card(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
      expect((await listImages(admin, saved.id)).images.map(({ id }) => id)).toEqual([existing.id]);
    });

    await test.step('every staff image route refuses a demoted bearer before its token expires', async () => {
      const before = await listImages(admin, saved.id);
      const beforeProduct = await getProduct(admin, saved.id);
      const files = storageFiles();
      const moderator = await actors('moderator');
      // Direct requests deliberately reuse the verified token's old role claim, with no refresh after demotion.
      const headers = await moderator.authorization();
      const claims = JSON.parse(Buffer.from(headers.Authorization.split('.')[1], 'base64url').toString()) as { exp: number };
      const expiresAt = claims.exp * 1000;
      expect(Number.isFinite(expiresAt)).toBe(true);
      expect(expiresAt).toBeGreaterThan(Date.now());
      expect((await api.get(imagesRoute(saved.id), { headers })).status()).toBe(200);
      removeRole(moderator.username, 'MODERATOR');
      const responses = await Promise.all([
        api.get(imagesRoute(saved.id), { headers }),
        api.post(imagesRoute(saved.id), { headers, multipart: {
          id: randomUUID(), file: { name: 'front.png', mimeType: 'image/png', buffer: validPng() },
        } }),
        api.put(`${imagesRoute(saved.id)}/${existing.id}`, { headers, data: { altText: 'Denied', version: existing.version } }),
        api.put(`/api/staff/products/${saved.id}/image-order`, { headers,
          data: { imageIds: [existing.id], expectedImageIds: [existing.id] } }),
        api.delete(`${imagesRoute(saved.id)}/${existing.id}`, { headers }),
      ]);
      for (const response of responses) await expectImageError(response, 403, 'ACCESS_DENIED');
      expect(Date.now(), 'all calls complete before the captured token expires').toBeLessThan(expiresAt);
      expect(await listImages(admin, saved.id)).toEqual(before);
      expect(rowCount(saved.id)).toBe(1);
      expect(storageFiles()).toEqual(files);
      expect(await getProduct(admin, saved.id)).toEqual(beforeProduct);
    });
  });

test('E2E-15-24 a 2.5 MB upload with an expired token refreshes once and saves one image', { tag: ['@t15', '@t15-T6'] },
  async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');
    const saved = await product(actor);
    await seed(api, actor, saved.id);
    await openProduct(page, saved);
    await expectIdle(page, 1);
    const requests = recordUploads(page, saved.id);
    // Establish the page session's exact last token issuance, then let it expire without another API interaction.
    const refresh = page.waitForResponse((answer) => new URL(answer.url()).pathname === '/api/auth/refresh' && answer.status() === 200);
    await page.reload();
    await refresh;
    await expectIdle(page, 1);
    await page.waitForTimeout(accessTokenLifetimeMs + 250);
    const refreshes: number[] = [];
    page.on('response', (answer) => {
      if (new URL(answer.url()).pathname === '/api/auth/refresh') refreshes.push(answer.status());
    });
    const file = largePng();
    expect(file.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(file.length).toBeLessThanOrEqual(3_145_728);
    await upload(page, { name: 'large-valid.png', mimeType: 'image/png', buffer: file });
    expect(refreshes).toEqual([200]);
    expect(requests).toHaveLength(2); // 401 from the old token, then the same command after silent refresh.
    expect((await requests[0].response())?.status()).toBe(401);
    expect((await requests[1].response())?.status()).toBe(201);
    expect(await field(requests[0], 'id')).toBe(await field(requests[1], 'id'));
    for (const request of requests) {
      expect(await multipartFile(request)).toEqual({ name: 'large-valid.png', mimeType: 'image/png', buffer: file });
      expect(await field(request, 'altText')).toBeNull();
      expect(await field(request, 'replaces')).toBeNull();
    }
    expect((await listImages(actor, saved.id)).images).toHaveLength(2);
    await page.reload();
    await expectIdle(page, 2);
  });

test('pending description, make main and remove each send one command, and a refused one keeps the images; after an upload the card stays off until its list refresh ends',
  { tag: ['@chrome-only', '@t15', '@t15-T6'] }, async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');
    const openWithImages = async (count: number) => {
      const saved = await product(actor);
      const original: ImageView[] = [];
      for (let index = 0; index < count; index += 1) original.push(await seed(api, actor, saved.id));
      await openProduct(page, saved);
      await expectIdle(page, count);
      return { saved, original };
    };
    const commandOf = (operation: 'make-main' | 'remove', productId: string, original: ImageView[]) => ({
      method: operation === 'make-main' ? 'PUT' : 'DELETE',
      path: operation === 'make-main' ? `/api/staff/products/${productId}/image-order`
        : `${imagesPath(productId)}/${original[1].id}`,
      expected: operation === 'make-main' ? [original[1].id, original[0].id, original[2].id]
        : [original[0].id, original[2].id],
    });

    for (const operation of ['make-main', 'remove'] as const) {
      await test.step(`a pending ${operation} disables every image control and double activation sends one command`, async () => {
        const { saved, original } = await openWithImages(3);
        const { method, path: commandPath, expected } = commandOf(operation, saved.id, original);
        const { requests, pending } = watchCommands(page, saved.id);
        let release!: () => void;
        const blocked = new Promise<void>((resolve) => { release = resolve; });
        let received!: () => void;
        const arrived = new Promise<void>((resolve) => { received = resolve; });
        await page.route(`${apiUrl}${commandPath}`, async (route) => {
          if (route.request().method() !== method) return route.continue();
          received(); await blocked; await route.continue();
        });
        await thumbnails(page).nth(1).click();
        if (operation === 'remove') await dialog(page).getByRole('button', { name: 'Remove image' }).click();
        const command = dialog(page).getByRole('button', { name: operation === 'make-main' ? 'Make main image' : 'Remove', exact: true });
        try {
          // Dispatch both activations in one browser task, before a render can mask a missing synchronous guard.
          await command.evaluate((element) => {
            element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
          });
          await arrived;
          await expect(dialog(page)).not.toBeVisible();
          for (const button of await card(page).getByRole('button').all()) {
            await expect(button).toBeDisabled();
            await button.dispatchEvent('click');
          }
          await expect(dialog(page)).not.toBeVisible();
          expect((await listImages(actor, saved.id)).images).toEqual(original);
        } finally { release(); }
        await expect(card(page).getByRole('status')).toHaveText(operation === 'make-main' ? /main image/i : 'Image removed.');
        await expect.poll(() => pending.size, 'all attempted image commands settle').toBe(0);
        const attempts = await commandAttempts(requests);
        expect(attempts).toHaveLength(1);
        expect(attempts[0].method()).toBe(method);
        expect(new URL(attempts[0].url()).pathname).toBe(commandPath);
        expect((await attempts[0].response())?.status()).toBe(operation === 'make-main' ? 200 : 204);
        if (operation === 'make-main') expect(attempts[0].postDataJSON()).toEqual({
          imageIds: [original[1].id, original[0].id, original[2].id], expectedImageIds: original.map(({ id }) => id),
        });
        expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual(expected);
        await expect(uploadControl(page)).toBeEnabled();
        for (const thumbnail of await thumbnails(page).all()) await expect(thumbnail).toBeEnabled();
        await page.unroute(`${apiUrl}${commandPath}`);
        await page.reload();
        await expectIdle(page, expected.length);
        const persisted = (await listImages(actor, saved.id)).images;
        expect(persisted.map(({ id }) => id)).toEqual(expected);
        for (let index = 0; index < persisted.length; index += 1) await expectOptimized(thumbnails(page).nth(index), persisted[index]);
      });
    }

    for (const operation of ['make-main', 'remove'] as const) {
      await test.step(`a failed ${operation} closes the dialog, keeps the card and permits a later real command`, async () => {
        const { saved, original } = await openWithImages(3);
        const originalBytes = await Promise.all(original.map(async (image) => {
          const response = await api.get(publicImage(image.url));
          expect(response.status()).toBe(200);
          return response.body();
        }));
        const { method, path: commandPath, expected } = commandOf(operation, saved.id, original);
        const { requests, pending } = watchCommands(page, saved.id);
        const activate = async () => {
          await thumbnails(page).nth(1).click();
          if (operation === 'remove') await dialog(page).getByRole('button', { name: 'Remove image' }).click();
          await dialog(page).getByRole('button', {
            name: operation === 'make-main' ? 'Make main image' : 'Remove', exact: true,
          }).click();
        };
        // Refuse only this command before forwarding any bytes to the real backend.
        await page.route(`${apiUrl}${commandPath}`, (route) => route.request().method() === method
          ? route.abort('failed') : route.continue());
        await activate();
        await expect(dialog(page)).not.toBeVisible();
        await expect(message(page, 'The request could not be completed.')).toBeFocused();
        await expect(card(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
        await expect.poll(() => pending.size, 'failed command transports settle').toBe(0);
        const failed = await commandAttempts(requests);
        expect(failed).toHaveLength(1);
        expect(failed[0].method()).toBe(method);
        expect(new URL(failed[0].url()).pathname).toBe(commandPath);
        expect(failed[0].failure()).not.toBeNull();
        expect(await failed[0].response()).toBeNull();
        expect((await listImages(actor, saved.id)).images).toEqual(original);
        // Inspect the current document before any reload can repair optimistic removal/reordering.
        await expectIdle(page, original.length);
        for (const [index, image] of original.entries()) {
          const thumbnail = thumbnails(page).nth(index);
          await expect(thumbnail).toHaveAccessibleName(`Image ${index + 1}: ${saved.name}, image ${index + 1}`);
          await expectOptimized(thumbnail, image);
          const response = await api.get(publicImage(image.url));
          expect(response.status()).toBe(200);
          expect(await response.body()).toEqual(originalBytes[index]);
        }
        for (const button of await card(page).getByRole('button').all()) await expect(button).toBeEnabled();
        await page.unroute(`${apiUrl}${commandPath}`);
        const answered = page.waitForResponse((response) => response.request().method() === method &&
          new URL(response.url()).pathname === commandPath && response.status() !== 401);
        await activate();
        expect((await answered).status()).toBe(operation === 'make-main' ? 200 : 204);
        await expect(dialog(page)).not.toBeVisible();
        await expect(card(page).getByRole('status')).toHaveText(operation === 'make-main' ? /main image/i : 'Image removed.');
        await expect.poll(() => pending.size, 'later real command transports settle').toBe(0);
        const attempts = await commandAttempts(requests);
        expect(attempts).toHaveLength(2);
        for (const attempt of attempts) {
          expect(attempt.method()).toBe(method);
          expect(new URL(attempt.url()).pathname).toBe(commandPath);
          if (operation === 'make-main') expect(attempt.postDataJSON()).toEqual({
            imageIds: [original[1].id, original[0].id, original[2].id], expectedImageIds: original.map(({ id }) => id),
          });
        }
        expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual(expected);
        await expectIdle(page, expected.length);
        await expect(uploadControl(page)).toBeEnabled();
      });
    }

    await test.step('a pending description locks the dialog, and a lost request keeps the typed text', async () => {
      const { saved, original: [first] } = await openWithImages(1);
      await thumbnails(page).first().click();
      const typed = 'Keep this description after a network refusal';
      const input = dialog(page).getByLabel('Description (alt text)');
      await input.fill(typed);
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => { release = resolve; });
      let received!: () => void;
      const arrived = new Promise<void>((resolve) => { received = resolve; });
      let routed = 0;
      const commandRequests: Request[] = [];
      const pending = new Set<Request>();
      const altPath = `${apiUrl}${imagesPath(saved.id)}/${first.id}`;
      page.on('request', (request) => {
        if (request.method() === 'PUT' && request.url() === altPath) { commandRequests.push(request); pending.add(request); }
      });
      page.on('requestfinished', (request) => pending.delete(request));
      page.on('requestfailed', (request) => pending.delete(request));
      await page.route(altPath, async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        routed += 1;
        received();
        await blocked;
        await route.abort('failed');
      });
      try {
        await dialog(page).getByRole('button', { name: 'Save description' }).click();
        await arrived;
        await expect(dialog(page)).toBeVisible();
        await expect(input).toBeDisabled();
        for (const button of await dialog(page).getByRole('button').all()) await expect(button).toBeDisabled();
        await dialog(page).getByRole('button', { name: 'Save description' }).dispatchEvent('click');
        expect((await listImages(actor, saved.id)).images[0]).toEqual(first);
      } finally { release(); }
      await expect(dialog(page).getByText('The request could not be completed.', { exact: true })).toBeFocused();
      await expect.poll(() => pending.size, 'description transports settle after the refusal').toBe(0);
      expect(routed).toBe(1);
      expect(await commandAttempts(commandRequests)).toHaveLength(1);
      await expect(input).toBeEnabled();
      await expect(input).toHaveValue(typed);
      await expect(dialog(page).getByRole('button', { name: 'Save description' })).toBeEnabled();
      await page.unroute(altPath);
      await dialog(page).getByRole('button', { name: 'Save description' }).click();
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, 'Description saved.')).toBeVisible();
      await expect.poll(() => pending.size, 'description transports settle after the final save').toBe(0);
      expect(await commandAttempts(commandRequests)).toHaveLength(2);
      await expect(thumbnails(page).first()).toBeFocused();
      expect((await listImages(actor, saved.id)).images[0]).toMatchObject({ altText: typed, version: first.version + 1 });
    });

    await test.step('the upload guard stays on through its held list refresh', async () => {
      const { saved } = await openWithImages(1);
      const uploads = recordUploads(page, saved.id);
      let postStarted = false;
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => { release = resolve; });
      let received!: () => void;
      const arrived = new Promise<void>((resolve) => { received = resolve; });
      const listPath = `${apiUrl}${imagesPath(saved.id)}`;
      await page.route(listPath, async (route) => {
        if (route.request().method() === 'POST') { postStarted = true; return route.continue(); }
        if (route.request().method() !== 'GET' || !postStarted) return route.continue();
        const answer = await route.fetch();
        if (answer.status() === 401) return route.fulfill({ response: answer });
        expect(answer.status()).toBe(200);
        received();
        await blocked;
        return route.fulfill({ response: answer });
      });
      try {
        await choose(page, uploadControl(page));
        await arrived;
        await expect(message(page, text.uploading)).toBeVisible();
        expect((await listImages(actor, saved.id)).images).toHaveLength(2);
        await expect(card(page).locator('button:enabled')).toHaveCount(0);
        for (const button of await card(page).getByRole('button').all()) {
          await expect(button).toBeDisabled();
          await button.dispatchEvent('click');
        }
      } finally { release(); }
      await expectIdle(page, 2);
      await expect(message(page, text.uploaded)).toBeVisible();
      await expect(uploadControl(page)).toBeEnabled();
      expect(await commandAttempts(uploads)).toHaveLength(1);
      await page.unroute(listPath);
    });
  });

test('E2E-15-39 an upload and a replacement whose saved answer is lost are retried with the same id and leave one image',
  { tag: ['@chrome-only', '@t15', '@t15-T6', '@regression'] }, async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');

    for (const operation of ['upload', 'replace'] as const) {
      await test.step(operation, async () => {
        const saved = await product(actor);
        // The replaced image is the second one, so a kept image and its slot can be compared.
        const kept = await seed(api, actor, saved.id);
        const original = operation === 'replace' ? await seed(api, actor, saved.id) : undefined;
        const beforeProduct = await getProduct(actor, saved.id);
        await openProduct(page, saved);
        await expectIdle(page, original ? 2 : 1);
        const requests = recordUploads(page, saved.id);
        const listPath = `${apiUrl}${imagesPath(saved.id)}`;
        await page.route(listPath, async (route) => {
          if (route.request().method() !== 'POST') return route.continue();
          const committed = await route.fetch();
          // Preserve genuine authentication renewal before deliberately losing a committed answer.
          if (committed.status() === 401) return route.fulfill({ response: committed });
          expect(committed.status()).toBe(201);
          await route.abort('failed');
        });
        const file = png();
        if (original) {
          await thumbnails(page).nth(1).click();
          await choose(page, dialog(page).getByRole('button', { name: 'Replace image' }), file);
        } else await choose(page, uploadControl(page), file);
        await expect(dialog(page)).not.toBeVisible();
        await expect(card(page).getByRole('button', { name: 'Try again' })).toBeVisible();
        await expect(card(page).getByRole('status')).toBeFocused();
        expect(await commandAttempts(requests)).toHaveLength(1);
        await page.unroute(listPath);
        const retriedResponse = page.waitForResponse((answer) => isUpload(answer.request(), saved.id) && answer.status() !== 401);
        await card(page).getByRole('button', { name: 'Try again' }).click();
        expect((await retriedResponse).status()).toBe(200);
        await expect(message(page, original ? 'Image replaced.' : text.uploaded)).toBeVisible();
        const attempts = await commandAttempts(requests);
        expect(attempts).toHaveLength(2);
        expect(await field(attempts[1], 'id')).toBe(await field(attempts[0], 'id'));
        for (const request of requests) {
          expect(await multipartFile(request)).toEqual(file);
          expect(await field(request, 'id')).toBe(await field(requests[0], 'id'));
          expect(await field(request, 'replaces')).toBe(original ? original.id : null);
          expect(await field(request, 'altText')).toBeNull();
          expect(await multipartFields(request)).toEqual(await multipartFields(requests[0]));
        }
        const persisted = (await listImages(actor, saved.id)).images;
        expect(persisted).toHaveLength(2);
        const commandId = await field(requests[0], 'id');
        expect(persisted.filter(({ id }) => id === commandId)).toHaveLength(1);
        expect(persisted[0]).toEqual(kept);
        expect(persisted[1]).toMatchObject({ id: commandId, position: 1 });
        expect(rowCount(saved.id)).toBe(2);
        expect(productFiles(saved.id)).toHaveLength(2);
        if (original) {
          expect(existsSync(imagePath(saved.id, original))).toBe(false);
          await expectImageError(await api.get(publicImage(original.url)), 404, 'NOT_FOUND');
          expect((await optimizedImage(api, publicImage(original.url))).status()).toBe(404);
        }
        expect(await getProduct(actor, saved.id)).toEqual(beforeProduct);
        for (const image of persisted) {
          const response = await api.get(publicImage(image.url));
          expect(response.status()).toBe(200);
          expect((await response.body()).length).toBe(image.byteSize);
        }
        await page.reload();
        await expectIdle(page, persisted.length);
      });
    }
  });

test('an order change and a removal made in another session show the message and the current images',
  { tag: ['@chrome-only', '@t15', '@t15-T6'] }, async ({ page, actors, api }) => {
    await signedInModerator(page);
    const actor = await actors('moderator');

    await test.step('a stale description and main-image intent refresh the list', async () => {
      const saved = await product(actor);
      const first = await seed(api, actor, saved.id);
      const second = await seed(api, actor, saved.id);
      const third = await seed(api, actor, saved.id);
      await openProduct(page, saved);
      await expectIdle(page, 3);
      const documentId = await page.evaluate(() => {
        const state = window as unknown as { __t15DocumentId: string };
        state.__t15DocumentId = crypto.randomUUID();
        return state.__t15DocumentId;
      });
      await thumbnails(page).first().click();
      await dialog(page).getByLabel('Description (alt text)').fill('Stale client description');
      expect((await updateAlt(actor, saved.id, first, 'Other session description')).status()).toBe(200);
      const staleAlt = page.waitForResponse((answer) => answer.request().method() === 'PUT' && answer.status() !== 401
        && new URL(answer.url()).pathname === `${imagesPath(saved.id)}/${first.id}`);
      await dialog(page).getByRole('button', { name: 'Save description' }).click();
      expect((await staleAlt).status()).toBe(409);
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, text.changed)).toBeVisible();
      expect((await listImages(actor, saved.id)).images[0].altText).toBe('Other session description');
      await expect(thumbnails(page).first()).toHaveAccessibleName('Image 1: Other session description');
      await thumbnails(page).nth(1).click();
      expect((await reorderImages(actor, saved.id, [third.id, second.id, first.id], [first.id, second.id, third.id])).status()).toBe(200);
      const staleOrder = page.waitForResponse((answer) => answer.request().method() === 'PUT' && answer.status() !== 401
        && new URL(answer.url()).pathname === `/api/staff/products/${saved.id}/image-order`);
      await dialog(page).getByRole('button', { name: 'Make main image' }).click();
      expect((await staleOrder).status()).toBe(409);
      await expect(message(page, text.changed)).toBeVisible();
      await expect(dialog(page)).not.toBeVisible();
      expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual([third.id, second.id, first.id]);
      const expected = [third, second, { ...first, altText: 'Other session description' }];
      const expectRefreshedImages = async () => {
        await expectIdle(page, 3);
        for (const [index, image] of expected.entries()) {
          await expect(thumbnails(page).nth(index)).toHaveAccessibleName(
            `Image ${index + 1}: ${image.altText ?? `${saved.name}, image ${index + 1}`}`);
          await expectOptimized(thumbnails(page).nth(index), image);
        }
      };
      await expectRefreshedImages();
      expect(await page.evaluate(() => (window as unknown as { __t15DocumentId?: string }).__t15DocumentId)).toBe(documentId);
      await page.reload();
      await expectRefreshedImages();
    });

    await test.step('an image removed elsewhere refreshes a stale description and cannot be made main', async () => {
      const saved = await product(actor);
      const first = await seed(api, actor, saved.id);
      const second = await seed(api, actor, saved.id);
      await openProduct(page, saved);
      await expectIdle(page, 2);
      await thumbnails(page).first().click();
      await dialog(page).getByLabel('Description (alt text)').fill('Description for a removed image');
      expect((await removeImage(actor, saved.id, first.id)).status()).toBe(204);
      const refused = page.waitForResponse((answer) => answer.request().method() === 'PUT'
        && answer.status() !== 401 && new URL(answer.url()).pathname === `${imagesPath(saved.id)}/${first.id}`);
      await dialog(page).getByRole('button', { name: 'Save description' }).click();
      expect((await refused).status()).toBe(404);
      await expect(dialog(page)).not.toBeVisible();
      await expectIdle(page, 1);
      await expect(card(page).getByRole('status')).toBeFocused();
      await expect(card(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
      expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual([second.id]);
      const third = await seed(api, actor, saved.id);
      await page.reload();
      await expectIdle(page, 2);
      await thumbnails(page).nth(1).click();
      expect((await removeImage(actor, saved.id, third.id)).status()).toBe(204);
      const stale = page.waitForResponse((answer) => answer.request().method() === 'PUT'
        && answer.status() !== 401 && new URL(answer.url()).pathname === `/api/staff/products/${saved.id}/image-order`);
      await dialog(page).getByRole('button', { name: 'Make main image' }).click();
      expect((await stale).status()).toBe(409);
      await expect(dialog(page)).not.toBeVisible();
      await expect(message(page, text.changed)).toBeFocused();
      await expectIdle(page, 1);
      expect((await listImages(actor, saved.id)).images.map(({ id }) => id)).toEqual([second.id]);
    });
  });

test('E2E-15-09 the image optimizer refuses other hosts, other paths and queries',
  { tag: ['@chrome-only', '@t15', '@t15-T5', '@security'] }, async ({ api, actors, page }) => {
    const admin = await actors('admin');
    const item = await product(admin);
    const image = await seed(api, admin, item.id);
    const jpeg = await expectJson<ImageView>(await uploadImage(api, admin, item.id, validJpeg(),
      { name: 'front.jpg', mimeType: 'image/jpeg' }), 201);
    expectImage(jpeg);
    const url = publicImage(image.url);
    await page.goto('/');
    for (const source of [image, jpeg]) {
      const allowed = await optimizedImage(api, publicImage(source.url));
      expect(allowed.status()).toBe(200);
      expect(allowed.headers()['content-type']).toBe('image/webp');
      const body = await allowed.body();
      expect(body.subarray(0, 4).toString()).toBe('RIFF');
      expect(body.subarray(8, 12).toString()).toBe('WEBP');
      expect(body.readUInt32LE(4) + 8).toBe(body.length);
      const decoded = await page.evaluate(async ({ original, optimized }) => {
        const pixels = async (bytes: number[]) => {
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(bytes)]));
          try {
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
            const context = canvas.getContext('2d');
            if (!context) throw new Error('No independent image decode context');
            context.drawImage(bitmap, 0, 0);
            return { width: bitmap.width, height: bitmap.height,
              data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
          } finally { bitmap.close(); }
        };
        const expected = await pixels(original);
        const actual = await pixels(optimized);
        if (actual.data.length !== expected.data.length) throw new Error('Optimizer pixel count changed');
        let rgbDifference = 0;
        let alphaMismatches = 0;
        for (let offset = 0; offset < expected.data.length; offset += 1) {
          if (offset % 4 === 3) alphaMismatches += Number(actual.data[offset] !== expected.data[offset]);
          else rgbDifference += Math.abs(actual.data[offset] - expected.data[offset]);
        }
        return { width: actual.width, height: actual.height, alphaMismatches,
          meanRgbDifference: rgbDifference / (expected.data.length / 4 * 3) };
      }, { original: [...(source === image ? validPng() : validJpeg())], optimized: [...body] });
      // withoutEnlargement retains these fixtures' dimensions; WebP q75 is deliberately lossy.
      expect({ width: decoded.width, height: decoded.height }).toEqual({ width: source.width, height: source.height });
      expect(decoded.alphaMismatches).toBe(0);
      // Pinned-codec means are 46.65 for this noisy PNG and 1.17 for this flat JPEG, in both browsers.
      expect(decoded.meanRgbDifference, 'optimizer preserves this uploaded fixture content')
        .toBeLessThanOrEqual(source === image ? 55 : 3);
      expect(allowed.headers()['x-request-id']).toBeUndefined();
    }

    // A reachable wrong-port source distinguishes allowlist refusal from a failed upstream fetch.
    let connections = 0;
    const listener = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(validPng());
    });
    listener.on('connection', () => { connections += 1; });
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    try {
      const address = listener.address();
      if (!address || typeof address === 'string') throw new Error('No controlled image listener address');
      const reachable = new URL(url);
      reachable.port = String(address.port);
      const response = await optimizedImage(api, reachable.href);
      expect(response.status(), 'reachable upstream with a disallowed port').toBe(400);
      expect(connections, 'optimizer refused the URL before any outbound connection').toBe(0);
    } finally {
      const closed = once(listener, 'close');
      listener.close();
      await closed;
    }

    const refused: [string, string, number, number][] = [
      ['protected API path', `${apiUrl}/api/staff/products`, 640, 75],
      ['external host', 'https://example.com/api/public/product-images/photo.png', 640, 75],
      ['cloud metadata', 'http://169.254.169.254/latest/meta-data/', 640, 75],
      ['upstream query', `${url}?x=1`, 640, 75],
      ['same-origin relative path', '/staff/products', 640, 75],
      ['same-origin absolute path', `${frontendUrl}/staff/products`, 640, 75],
      ['alternate loopback host', url.replace('127.0.0.1', 'localhost'), 640, 75],
      ['wrong upstream port', url.replace(new URL(apiUrl).origin, 'http://127.0.0.1:18116'), 640, 75],
      ['wrong upstream protocol', url.replace('http:', 'https:'), 640, 75],
      ['unaccepted quality', url, 640, 50],
      ['unaccepted width', url, 641, 75],
    ];
    for (const [label, upstream, width, quality] of refused) {
      const requestUrl = new URL(optimizerUrl(url, width, quality));
      requestUrl.searchParams.set('url', upstream);
      const response = await api.get(requestUrl.href,
        { headers: { Accept: 'image/webp,*/*' } });
      expect(response.status(), label).toBe(400);
      expect(response.headers()['x-request-id'], label).toBeUndefined();
      expect(response.headers()['content-type'] ?? '', label).not.toMatch(/application\/json|^image\//);
      expect(await response.text(), label).not.toContain('"requestId"');
    }
  });

test('E2E-15-25 the very next API and optimizer request for a removed or replaced image is 404, and browsers may keep a picture for 60 s at most',
  { tag: ['@chrome-only', '@t15', '@t15-T5', '@regression'] }, async ({ api, actors, page }) => {
    const admin = await actors('admin');

    for (const scenario of [
      { label: 'remove a PNG', original: 'png', replacement: undefined },
      { label: 'replace a JPEG with a PNG', original: 'jpg', replacement: 'png' },
    ] as const) {
      await test.step(scenario.label, async () => {
        const item = await product(admin);
        const uploadFormat = async (format: 'png' | 'jpg', replaces?: string) => {
          const image = await expectJson<ImageView>(await uploadImage(api, admin, item.id,
            format === 'png' ? validPng() : validJpeg(), {
              name: `front.${format}`, mimeType: format === 'png' ? 'image/png' : 'image/jpeg', replaces,
            }), 201);
          expectImage(image);
          expect(image).toMatchObject({ contentType: format === 'png' ? 'image/png' : 'image/jpeg',
            width: format === 'png' ? 32 : 8, height: format === 'png' ? 24 : 6 });
          expect(path.basename(imagePath(item.id, image))).toBe(`${image.id}.${format}`);
          return image;
        };
        const image = await uploadFormat(scenario.original);
        const oldPath = imagePath(item.id, image);
        expect(existsSync(oldPath)).toBe(true);
        const origin = await api.get(publicImage(image.url));
        expect(origin.status()).toBe(200);
        expect(origin.headers()['cache-control']).toBe('public, max-age=60');
        for (let request = 0; request < 2; request += 1) {
          const response = await optimizedImage(api, publicImage(image.url), 640, 75);
          expect(response.status()).toBe(200);
          expect(response.headers()['content-type']).toBe('image/webp');
          expect(response.headers()['x-nextjs-cache']).toBe('MISS');
          expect(response.headers()['cache-control']).toBe('public, max-age=60, must-revalidate');
        }
        let replacement: ImageView | undefined;
        if (!scenario.replacement) expect((await removeImage(admin, item.id, image.id)).status()).toBe(204);
        else replacement = await uploadFormat(scenario.replacement, image.id);
        // Check the exact key immediately after the mutation, before issuing any other request.
        expect(existsSync(oldPath), 'the request already deleted the retired object').toBe(false);
        // The very next optimizer request must fail. Polling would conceal a stale optimizer cache.
        expect((await optimizedImage(api, publicImage(image.url), 640, 75)).status()).toBe(404);
        await expectImageError(await api.get(publicImage(image.url)), 404, 'NOT_FOUND');
        expect((await listImages(admin, item.id)).images).toEqual(replacement ? [replacement] : []);
        expect(productFiles(item.id)).toEqual(replacement
          ? [`products/${item.id}/${path.basename(imagePath(item.id, replacement))}`] : []);
        if (replacement) {
          expect(replacement.id).not.toBe(image.id);
          expect(replacement.position).toBe(image.position);
          const stored = readFileSync(imagePath(item.id, replacement));
          const response = await api.get(publicImage(replacement.url));
          expect(response.status()).toBe(200);
          expect(response.headers()['content-type']).toBe(replacement.contentType);
          expect(await response.body()).toEqual(stored);
          const optimized = await optimizedImage(api, publicImage(replacement.url));
          expect(optimized.status()).toBe(200);
          expect(optimized.headers()['content-type']).toBe('image/webp');
          await page.goto('/');
          const dimensions = await page.evaluate(async (bytes) => {
            const decoded = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: 'image/webp' }));
            try { return { width: decoded.width, height: decoded.height }; }
            finally { decoded.close(); }
          }, [...await optimized.body()]);
          expect(dimensions).toEqual({ width: replacement.width, height: replacement.height });
        }
      });
    }
  });
