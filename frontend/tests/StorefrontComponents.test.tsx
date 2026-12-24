// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CategoryPage from '../src/app/(store)/categories/[categoryId]/page';
import ProductPage from '../src/app/(store)/products/[productId]/page';
import RootNotFound from '../src/app/not-found';
import { Breadcrumb } from '../src/storefront/Breadcrumb';
import { CategoryNavLinks, CurrentCategoryMark, CurrentCategoryProvider } from '../src/storefront/CategoryNavLinks';
import { CategoryTiles } from '../src/storefront/CategoryTiles';
import { EmptyState } from '../src/storefront/EmptyState';
import { NotFoundView } from '../src/storefront/NotFoundView';
import { Pager } from '../src/storefront/Pager';
import { PriceBlock } from '../src/storefront/PriceBlock';
import { ProductAbout } from '../src/storefront/ProductAbout';
import { ProductCard } from '../src/storefront/ProductCard';
import { ProductDetailsView } from '../src/storefront/ProductDetailsView';
import { ProductGallery } from '../src/storefront/ProductGallery';
import { StorefrontError } from '../src/storefront/StorefrontError';
import type { PublicCard, PublicCategory, PublicProductDetails } from '../src/lib/storefront';
import { renderWithSession, requiredElement, unmountAll } from './renderWithSession';

const productPath = '/products/7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01';
const navigation = vi.hoisted(() => ({ pathname: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ push: vi.fn() }),
  notFound: () => { throw new Error('notFound'); },
  redirect: () => { throw new Error('redirect'); },
}));
const loaders = vi.hoisted(() => ({ loadCategoryPage: vi.fn(), loadProduct: vi.fn() }));
vi.mock('../src/storefront/loaders', () => loaders);
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
  getLocale: async () => 'en',
  getFormatter: async () => ({ number: (value: number) => String(value) }),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
  createElement('a', { href, ...props }, children) }));
vi.mock('next/image', () => ({ default: ({ preload, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & { preload?: boolean }) =>
  createElement('img', { ...props, 'data-preload': preload ? 'true' : undefined }) }));

beforeEach(() => { navigation.pathname = productPath; });
afterEach(unmountAll);

const category = (index: number): PublicCategory => ({
  id: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000001`, name: `Category ${index}`,
});
const firstImage = {
  url: '/api/public/product-images/2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.jpg',
  altText: null, width: 800, height: 800,
};
const secondImage = {
  url: '/api/public/product-images/4c5d6e7f-8091-4a2b-9c3d-4e5f6a7b8c02.png',
  altText: 'Back of the box', width: 600, height: 600,
};
const price = {
  sellingPrice: '150.00', mrp: '160.00', price: '135.00', saving: '15.00',
  discount: { targetType: 'CATEGORY' as const, kind: 'PERCENTAGE' as const, value: '10' },
};
const card: PublicCard = {
  id: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01', name: 'Paracetin 500', genericName: 'Paracetamol 500 mg',
  saleUnit: 'Strip of 10 tablets', image: firstImage, price,
};
const details: PublicProductDetails = {
  id: card.id, name: card.name, brandName: 'Acme', genericName: card.genericName, dosageForm: 'Tablet',
  manufacturer: 'Meghna Labs', saleUnit: card.saleUnit, description: 'First line\nSecond line', requireValidation: true,
  category: category(1), images: [firstImage, secondImage], price,
};

async function render(element: React.ReactElement): Promise<HTMLElement> {
  return renderWithSession(element);
}

describe('storefront cards and prices', () => {
  it('links a public Product card to its details and shows its public label and price', async () => {
    const view = await render(createElement(ProductCard, { product: card }));
    expect(requiredElement<HTMLAnchorElement>(view, '.product-card .name').getAttribute('href')).toBe(`/products/${card.id}`);
    expect(view.textContent).toContain('Paracetin 500');
    expect(view.textContent).toContain('Paracetamol 500 mg');
    expect(view.textContent).toContain('Strip of 10 tablets');
    expect(view.textContent).toContain('৳135.00');
    expect(requiredElement<HTMLImageElement>(view, '.product-card img').alt).toBe('Paracetin 500, image 1');
    // Ticket 23: the one cart control is the card's Add button (visible text "Add"); still no input.
    expect(Array.from(view.querySelectorAll('button'), (button) => button.getAttribute('aria-label')))
      .toEqual(['Add Paracetin 500 to cart']);
    expect(view.querySelector('input')).toBeNull();
    expect(view.textContent).not.toMatch(/stock|availab|add to cart/i);
    expect(view.querySelector('.product-card .rank')).toBeNull();
  });

  it('uses the existing image placeholder when a card has no main image', async () => {
    const view = await render(createElement(ProductCard, { product: { ...card, image: null } }));
    expect(view.querySelector('.product-card img')).toBeNull();
    expect(view.querySelector('.product-card [role="img"]')?.getAttribute('aria-label')).toBe(card.name);
  });

  it('shows discounted price, accessible former price, badge and unstruck MRP', async () => {
    const view = await render(createElement(PriceBlock, { price, size: 'card' }));
    expect(requiredElement(view, 's.price-was').textContent).toContain('৳150.00');
    expect(requiredElement(view, '.badge-sale').textContent).toBe('10% OFF');
    expect(requiredElement(view, '.mrp-label').textContent).toBe('MRP ৳160.00');
    expect(requiredElement(view, '.mrp-label').closest('s')).toBeNull();
    const flat = await render(createElement(PriceBlock, {
      price: { ...price, discount: { targetType: 'PRODUCT', kind: 'FLAT', value: '15.00' } }, size: 'large',
    }));
    expect(requiredElement(flat, '.badge-sale').textContent).toBe('৳15.00 OFF');
    const undiscounted = await render(createElement(PriceBlock, {
      price: { sellingPrice: '150.00', mrp: null, price: '150.00', saving: '0.00', discount: null }, size: 'card',
    }));
    expect(undiscounted.textContent).toContain('৳150.00');
    expect(undiscounted.querySelector('.badge-sale')).toBeNull();
    expect(undiscounted.querySelector('s.price-was')).toBeNull();
  });
});

describe('storefront navigation and states', () => {
  it('shows the first eight categories and the all-categories link', async () => {
    const view = await render(createElement(CategoryNavLinks, { categories: Array.from({ length: 12 }, (_, i) => category(i + 1)) }));
    const links = [...view.querySelectorAll('nav a')];
    expect(links).toHaveLength(9);
    expect(links.slice(0, 8).map((link) => link.textContent)).toEqual(Array.from({ length: 8 }, (_, i) => `Category ${i + 1}`));
    expect(links[8].textContent).toBe('All categories');
    expect(links[8].getAttribute('href')).toBe('/categories');
    expect(requiredElement(view, 'nav').getAttribute('aria-label')).toBe('Categories');
    expect(view.querySelector('nav a[aria-current], nav a.is-active')).toBeNull();
  });

  it('marks the category bar link that the rendered page declares as current', async () => {
    const withMark = (href: string, categories: PublicCategory[]) => createElement(CurrentCategoryProvider, null,
      createElement(CategoryNavLinks, { categories }), createElement(CurrentCategoryMark, { href }));
    const view = await render(withMark(`/categories/${category(2).id}`, [category(1), category(2)]));
    const current = [...view.querySelectorAll('nav a[aria-current="page"]')];
    expect(current.map((link) => link.textContent)).toEqual(['Category 2']);
    expect(current[0].classList.contains('is-active')).toBe(true);
    const all = await render(withMark('/categories', [category(1)]));
    expect([...all.querySelectorAll('nav a[aria-current="page"]')].map((link) => link.textContent)).toEqual(['All categories']);
  });

  it('keeps the newest mark when a page changes its mark or another page replaces it', async () => {
    let show: (step: number) => void = () => {};
    function Pages() {
      const [step, setStep] = useState(0);
      show = setStep;
      if (step === 0) return createElement(CurrentCategoryMark, { href: `/categories/${category(1).id}` });
      if (step === 1) return createElement(CurrentCategoryMark, { href: `/categories/${category(1).id}`, current: 'true' });
      return createElement('div', null, createElement(CurrentCategoryMark, { href: `/categories/${category(2).id}`, current: 'true' }));
    }
    const view = await render(createElement(CurrentCategoryProvider, null,
      createElement(CategoryNavLinks, { categories: [category(1), category(2)] }), createElement(Pages)));
    const marked = () => [...view.querySelectorAll('nav a.is-active')].map((link) => [link.textContent, link.getAttribute('aria-current')]);
    expect(marked()).toEqual([['Category 1', 'page']]);
    await act(async () => show(1));
    expect(marked()).toEqual([['Category 1', 'true']]);
    await act(async () => show(2));
    expect(marked()).toEqual([['Category 2', 'true']]);
  });

  it('has the category route mark its category as the page on page 1 and as belonging on later pages', async () => {
    loaders.loadCategoryPage.mockResolvedValue({ category: category(1), items: [card], page: 0, size: 24, totalItems: 30 });
    const route = async (page?: string) => render(createElement(CurrentCategoryProvider, null,
      createElement(CategoryNavLinks, { categories: [category(1), category(2)] }),
      await CategoryPage({ params: Promise.resolve({ categoryId: category(1).id }), searchParams: Promise.resolve({ page }) })));
    const marked = (view: HTMLElement, selector: string) =>
      [...view.querySelectorAll(`${selector} a[aria-current]`)].map((link) => [link.textContent, link.getAttribute('aria-current')]);
    const first = await route();
    expect(marked(first, '.catnav')).toEqual([['Category 1', 'page']]);
    expect(marked(first, '.breadcrumb')).toEqual([['Category 1', 'page']]);
    const second = await route('2');
    expect(loaders.loadCategoryPage).toHaveBeenLastCalledWith(category(1).id, 1);
    expect(marked(second, '.catnav')).toEqual([['Category 1', 'true']]);
    expect(marked(second, '.breadcrumb')).toEqual([['Category 1', 'true']]);
    // A direct load of a page past the end: the route answers 404 before any mark, and the 404 view marks nothing.
    loaders.loadCategoryPage.mockResolvedValue(null);
    navigation.pathname = `/categories/${category(1).id}`;
    await expect(route('99')).rejects.toThrow('notFound');
    expect(loaders.loadCategoryPage).toHaveBeenLastCalledWith(category(1).id, 98);
    const missing = await render(createElement(CurrentCategoryProvider, null,
      createElement(CategoryNavLinks, { categories: [category(1), category(2)] }), createElement(NotFoundView)));
    expect(missing.querySelectorAll('.catnav a')).toHaveLength(3);
    expect(missing.querySelector('.catnav a[aria-current], .catnav a.is-active')).toBeNull();
  });

  it('has the Product route mark its category as belonging, and nothing without a category', async () => {
    const route = async (product: PublicProductDetails) => {
      loaders.loadProduct.mockResolvedValue(product);
      return render(createElement(CurrentCategoryProvider, null,
        createElement(CategoryNavLinks, { categories: [category(1), category(2)] }),
        await ProductPage({ params: Promise.resolve({ productId: product.id }) })));
    };
    const withCategory = await route(details);
    expect([...withCategory.querySelectorAll('.catnav a.is-active')].map((link) => [link.textContent, link.getAttribute('aria-current')]))
      .toEqual([['Category 1', 'true']]);
    const withoutCategory = await route({ ...details, category: null });
    expect(withoutCategory.querySelector('.catnav a[aria-current], .catnav a.is-active')).toBeNull();
  });

  it('clears the category mark when the store 404 view replaces a marked page in the same tree', async () => {
    let showNotFound: () => void = () => {};
    function Pages() {
      const [notFound, setNotFound] = useState(false);
      showNotFound = () => setNotFound(true);
      return notFound ? createElement(NotFoundView) : createElement(CurrentCategoryMark, { href: `/categories/${category(1).id}` });
    }
    const view = await render(createElement(CurrentCategoryProvider, null,
      createElement(CategoryNavLinks, { categories: [category(1), category(2)] }), createElement(Pages)));
    expect(view.querySelectorAll('nav a.is-active')).toHaveLength(1);
    await act(async () => showNotFound());
    expect(view.querySelectorAll('nav a')).toHaveLength(3);
    expect(view.querySelector('nav a[aria-current], nav a.is-active')).toBeNull();
  });

  it('hides category navigation and renders the shared empty state for no categories', async () => {
    const nav = await render(createElement(CategoryNavLinks, { categories: [] }));
    expect(nav.querySelector('nav')).toBeNull();
    const empty = await render(createElement(EmptyState, { title: 'No categories yet', text: 'Try another page.', href: '/', linkText: 'Go to the home page' }));
    expect(empty.textContent).toContain('No categories yet');
    expect(requiredElement<HTMLAnchorElement>(empty, 'a').getAttribute('href')).toBe('/');
  });

  it('renders category tiles as labelled links to their category pages', async () => {
    const view = await render(createElement(CategoryTiles, { categories: [category(1), category(2)] }));
    expect([...view.querySelectorAll('.cat-tile')].map((link) => [link.getAttribute('href'), link.textContent]))
      .toEqual([
        ['/categories/00000001-0000-4000-8000-000000000001', 'Category 1'],
        ['/categories/00000002-0000-4000-8000-000000000001', 'Category 2'],
      ]);
  });

  it('builds pager links for first, middle and last pages and hides a one-page pager', async () => {
    const first = await render(createElement(Pager, { basePath: '/categories/cat-id', page: 1, totalPages: 3 }));
    expect(first.querySelector('a[rel="prev"]')).toBeNull();
    expect(requiredElement<HTMLAnchorElement>(first, 'a[rel="next"]').getAttribute('href')).toBe('/categories/cat-id?page=2');
    expect(requiredElement(first, 'nav').getAttribute('aria-label')).toBe('Pagination');
    const middle = await render(createElement(Pager, { basePath: '/categories/cat-id', page: 2, totalPages: 3 }));
    expect(requiredElement<HTMLAnchorElement>(middle, 'a[rel="prev"]').getAttribute('href')).toBe('/categories/cat-id');
    expect(requiredElement<HTMLAnchorElement>(middle, 'a[rel="next"]').getAttribute('href')).toBe('/categories/cat-id?page=3');
    const last = await render(createElement(Pager, { basePath: '/categories/cat-id', page: 3, totalPages: 3 }));
    expect(last.querySelector('a[rel="next"]')).toBeNull();
    const onePage = await render(createElement(Pager, { basePath: '/categories/cat-id', page: 1, totalPages: 1 }));
    expect(onePage.querySelector('nav')).toBeNull();
  });

  it('shows Home and an optional category breadcrumb', async () => {
    const withCategory = await render(createElement(Breadcrumb, { category: category(1) }));
    expect([...withCategory.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Home', 'Category 1']);
    expect(withCategory.querySelector('a[href="/categories/00000001-0000-4000-8000-000000000001"]')).not.toBeNull();
    const withoutCategory = await render(createElement(Breadcrumb, { category: null }));
    expect([...withoutCategory.querySelectorAll('a')].map((link) => link.textContent)).toEqual(['Home']);
    expect(withCategory.querySelector('a[aria-current]')).toBeNull();
    const onCategoryPage = await render(createElement(Breadcrumb, { category: category(1), current: 'page' }));
    expect([...onCategoryPage.querySelectorAll('a[aria-current="page"]')].map((link) => link.textContent)).toEqual(['Category 1']);
    const onLaterPage = await render(createElement(Breadcrumb, { category: category(1), current: 'true' }));
    expect(onLaterPage.querySelector('a[aria-current="page"]')).toBeNull();
    expect([...onLaterPage.querySelectorAll('a[aria-current="true"]')].map((link) => link.textContent)).toEqual(['Category 1']);
  });

  it('gives the root not-found page the store header with its Logo link home', async () => {
    const view = await render(createElement(RootNotFound));
    expect(requiredElement<HTMLAnchorElement>(view, 'header a.logo').getAttribute('href')).toBe('/');
    expect(requiredElement(view, 'main').textContent).toContain("We couldn't find that page.");
    expect([...view.querySelectorAll('main a')].map((link) => link.getAttribute('href'))).toEqual(['/']);
  });
});

describe('Product details and error recovery', () => {
  it('omits equipment-only medicine rows and preserves description newlines as text', async () => {
    const equipment: PublicProductDetails = {
      ...details, genericName: null, dosageForm: null, category: null, description: 'a\nb\n<img src=x onerror=alert(1)>',
    };
    const view = await render(createElement(ProductAbout, { product: equipment }));
    expect(view.textContent).toContain('a\nb\n<img src=x onerror=alert(1)>');
    expect(view.textContent).not.toContain('Generic name');
    expect(view.textContent).not.toContain('Dosage form');
    expect(view.querySelector('img')).toBeNull();
  });

  it('shows the review note only when the Product requires it', async () => {
    const required = await render(createElement(ProductDetailsView, { product: details }));
    expect(required.textContent).toContain('Our team reviews this product before dispatch. No prescription upload needed.');
    const optional = await render(createElement(ProductDetailsView, { product: { ...details, requireValidation: false } }));
    expect(optional.textContent).not.toContain('Our team reviews this product');
  });

  it('switches the main image when a thumbnail is selected', async () => {
    const view = await render(createElement(ProductGallery, { images: [firstImage, secondImage], name: card.name }));
    const thumbnails = [...view.querySelectorAll<HTMLButtonElement>('.gallery-thumbs button')];
    expect(thumbnails).toHaveLength(2);
    expect(thumbnails[0].getAttribute('aria-pressed')).toBe('true');
    expect(thumbnails[1].getAttribute('aria-pressed')).toBe('false');
    expect(requiredElement<HTMLImageElement>(view, '.gallery-main img').dataset.preload).toBe('true');
    expect(view.querySelector('.gallery-thumbs img[data-preload]')).toBeNull();
    await act(async () => thumbnails[1].click());
    expect(requiredElement<HTMLImageElement>(view, '.gallery-main img').src).toContain('4c5d6e7f-8091-4a2b-9c3d-4e5f6a7b8c02.png');
    expect(thumbnails[1].getAttribute('aria-pressed')).toBe('true');
    // A single image needs no thumbnail controls.
    const single = await render(createElement(ProductGallery, { images: [firstImage], name: card.name }));
    expect(single.querySelector('.gallery-main img')).not.toBeNull();
    expect(single.querySelector('.gallery-thumbs')).toBeNull();
  });

  it('calls retry from its generic error state without showing diagnostic text', async () => {
    const retry = vi.fn();
    const view = await render(createElement(StorefrontError, { retry, error: new Error('private diagnostic') }));
    expect(view.textContent).not.toContain('private diagnostic');
    const button = requiredElement<HTMLButtonElement>(view, 'button');
    expect(button.textContent).toBe('Try again');
    await act(async () => button.click());
    expect(retry).toHaveBeenCalledOnce();
  });
});
