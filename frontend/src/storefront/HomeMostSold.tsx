import { getTranslations } from 'next-intl/server';
import { connection } from 'next/server';
import { mostSoldProductsOrNull } from './loaders';
import { ProductCard } from './ProductCard';

/** The homepage Most Sold section: up to ten ranked shared Product cards in API order, or nothing when empty or failed. */
export async function HomeMostSold() {
  await connection();
  const products = await mostSoldProductsOrNull();
  if (!products?.length) return null;
  const t = await getTranslations('storefront');
  return (
    <section id="most-sold" aria-labelledby="home-most-sold-title">
      <div className="section-title">
        <h2 id="home-most-sold-title">{t('mostSold')}</h2>
        <span className="small muted">{t('mostSoldWindow')}</span>
      </div>
      <div className="product-grid">
        {products.map((product, index) => <ProductCard key={product.id} product={product} rank={index + 1} />)}
      </div>
    </section>
  );
}
