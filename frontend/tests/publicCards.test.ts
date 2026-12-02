import { describe, expect, it } from 'vitest';
import {
  nonNegativeInteger, nullableText, projectCard, projectImage, projectPrice, publicCatalogMaxJsonBytes, publicIdPattern,
} from '../src/lib/publicCards';

const card = {
  id: '7d1c3a90-2b8e-4c7f-9e11-0a4b5c6d7e01',
  name: 'Paracetin 500',
  genericName: 'Paracetamol 500 mg',
  saleUnit: 'Strip of 10 tablets',
  image: { url: '/api/public/product-images/2e7a9c11-5b3d-4f8e-a0c2-9d8e7f6a5b01.jpg', altText: null, width: 800, height: 800 },
  price: {
    sellingPrice: '12.00', mrp: '12.00', price: '10.80', saving: '1.20',
    discount: { targetType: 'CATEGORY', kind: 'PERCENTAGE', value: '10' },
  },
};

describe('browser-safe public card projection', () => {
  it('accepts a valid card, a card without image or generic name, and drops unknown fields', () => {
    expect(projectCard(card)).toEqual(card);
    expect(projectCard({ ...card, genericName: null, image: null })).toEqual({ ...card, genericName: null, image: null });
    expect(projectCard({ ...card, active: true, version: 3 })).toEqual(card);
    expect(projectImage(card.image)).toEqual(card.image);
    expect(projectPrice({ ...card.price, discount: null })).toEqual({ ...card.price, discount: null });
  });

  it.each([
    ['not an object', null],
    ['non-UUID id', { ...card, id: 'not-a-uuid' }],
    ['upper-case id', { ...card, id: card.id.toUpperCase() }],
    ['empty name', { ...card, name: '' }],
    ['name over 160 characters', { ...card, name: 'x'.repeat(161) }],
    ['generic name of the wrong type', { ...card, genericName: 5 }],
    ['missing Sale Unit', { ...card, saleUnit: undefined }],
    ['image from another origin', { ...card, image: { ...card.image, url: 'https://evil.example/x.jpg' } }],
    ['image too wide', { ...card, image: { ...card.image, width: 4097 } }],
    ['blank alt text', { ...card, image: { ...card.image, altText: '' } }],
    ['money without two decimals', { ...card, price: { ...card.price, price: '10.8' } }],
    ['missing price', { ...card, price: undefined }],
    ['zero percentage Discount', { ...card, price: { ...card.price, discount: { ...card.price.discount, value: '0' } } }],
  ])('rejects a card with %s', (_name, value) => {
    expect(projectCard(value)).toBeUndefined();
  });

  it('keeps the shared helpers and limits', () => {
    expect(publicCatalogMaxJsonBytes).toBe(256 * 1024);
    expect(publicIdPattern.test(card.id)).toBe(true);
    expect(nullableText(null, 5)).toBe(true);
    expect(nullableText('abcdef', 5)).toBe(false);
    expect(nonNegativeInteger(0)).toBe(true);
    expect(nonNegativeInteger(-1)).toBe(false);
    expect(nonNegativeInteger(1.5)).toBe(false);
  });
});
