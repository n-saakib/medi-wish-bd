import { boundedText, isRecord } from './api';
import { projectDiscountValue, type DiscountKind, type DiscountTargetType } from './discounts';
import { productImageSrc } from './productImages';

/**
 * The public Product card and its response guards, shared by the server-only storefront client and the browser search
 * client. Nothing here reads server-only configuration.
 */
export type PublicImage = { url: string; altText: string | null; width: number; height: number };
export type PublicDiscount = { targetType: DiscountTargetType; kind: DiscountKind; value: string };
export type PublicPrice = {
  sellingPrice: string; mrp: string | null; price: string; saving: string; discount: PublicDiscount | null;
};
export type PublicCard = {
  id: string; name: string; genericName: string | null; saleUnit: string; image: PublicImage | null; price: PublicPrice;
};

export const publicCatalogMaxJsonBytes = 256 * 1024;
export const publicIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const publicImageApiUrl = process.env.NEXT_PUBLIC_MEDI_WISH_API_URL ?? 'http://127.0.0.1:8080';
export const moneyPattern = /^\d{1,7}\.\d{2}$/;

export function nullableText(value: unknown, maxLength: number): value is string | null {
  return value === null || boundedText(value, maxLength);
}

export function nonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function projectImage(value: unknown): PublicImage | undefined {
  if (!isRecord(value) || typeof value.url !== 'string' || !productImageSrc(value.url, publicImageApiUrl)
    || !(value.altText === null || (typeof value.altText === 'string' && value.altText.length >= 1 && value.altText.length <= 160
      && !value.altText.startsWith(' ') && !value.altText.endsWith(' ') && !/[\u0000-\u001f\u007f-\u009f]/.test(value.altText)))
    || !Number.isSafeInteger(value.width) || (value.width as number) < 1 || (value.width as number) > 4096
    || !Number.isSafeInteger(value.height) || (value.height as number) < 1 || (value.height as number) > 4096) return undefined;
  return { url: value.url, altText: value.altText, width: value.width as number, height: value.height as number };
}

export function projectPrice(value: unknown): PublicPrice | undefined {
  if (!isRecord(value) || typeof value.sellingPrice !== 'string' || !moneyPattern.test(value.sellingPrice)
    || !(value.mrp === null || (typeof value.mrp === 'string' && moneyPattern.test(value.mrp)))
    || typeof value.price !== 'string' || !moneyPattern.test(value.price)
    || typeof value.saving !== 'string' || !moneyPattern.test(value.saving)) return undefined;
  const discount = value.discount === null ? null : projectDiscountValue(value.discount);
  if (discount === undefined) return undefined;
  return {
    sellingPrice: value.sellingPrice,
    mrp: value.mrp as string | null,
    price: value.price,
    saving: value.saving,
    discount,
  };
}

export function projectCard(value: unknown): PublicCard | undefined {
  if (!isRecord(value) || typeof value.id !== 'string' || !publicIdPattern.test(value.id) || !boundedText(value.name, 160)
    || !nullableText(value.genericName, 200) || !boundedText(value.saleUnit, 80)) return undefined;
  const image = value.image === null ? null : projectImage(value.image);
  const price = projectPrice(value.price);
  if (image === undefined || !price) return undefined;
  return { id: value.id, name: value.name, genericName: value.genericName, saleUnit: value.saleUnit, image, price };
}
