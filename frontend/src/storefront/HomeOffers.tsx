import { getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { discountedProductsOrNull } from './loaders';
import { ProductCard } from './ProductCard';

/** The homepage Offers section: up to five shared Product cards in API order, or nothing when empty or failed. */
export async function HomeOffers() {
  await connection();
  const offers = await discountedProductsOrNull();
  if (!offers?.length) return null;
  const t = await getTranslations('storefront');
  return (
    <section id="offers" aria-labelledby="home-offers-title">
      <div className="section-title">
        <h2 id="home-offers-title">{t('offers')}</h2>
      </div>
      <div className="product-grid">
        {offers.map((product) => <ProductCard key={product.id} product={product} />)}
      </div>
    </section>
  );
}
