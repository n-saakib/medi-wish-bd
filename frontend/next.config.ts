import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { allowsLoopbackImages, productImagePattern } from './src/lib/imageConfig';

const withNextIntl = createNextIntlPlugin();
const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Cached catalog reads live only in Next's in-memory LRU (cacheMaxMemorySize, 50 MB by default): every catalog
  // version orphans the entries before it, and Next never deletes fetch-cache files, so a disk cache would grow without
  // bound. The flag is experimental and undocumented (accepted, Ticket 20 U5); a site restart empties the cache.
  experimental: { isrFlushToDisk: false },
  images: {
    localPatterns: [],
    remotePatterns: [productImagePattern(process.env.NEXT_PUBLIC_MEDI_WISH_API_URL ?? 'http://127.0.0.1:8080')],
    qualities: [75], formats: ['image/webp'], maximumRedirects: 0, maximumResponseBody: 4 * 1024 * 1024,
    dangerouslyAllowLocalIP: allowsLoopbackImages(process.env.NEXT_PUBLIC_MEDI_WISH_API_URL ?? 'http://127.0.0.1:8080'),
    minimumCacheTTL: 60, maximumDiskCacheSize: 0,
  },
  // Staff and Admin pages show staff data and other people's profiles, and the guest tracking pages show one guest Order
  // (Ticket 30 D17), so neither the browser (including its back/forward cache) nor a proxy may keep them.
  async headers() {
    return ['/staff/:path*', '/admin/:path*', '/track', '/track/:path*'].map((source) => ({
      source, headers: [{ key: 'Cache-Control', value: 'no-store' }],
    }));
  },
};

export default withNextIntl(nextConfig);
