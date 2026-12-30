import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  /* config options here */
  // Same-origin API proxy: /api/v1/* is forwarded to the API host, so the browser only ever talks to
  // this origin and the httpOnly refresh cookie stays first-party. Only active when API_PROXY_TARGET is
  // set (production); locally the web app calls the API directly.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET?.replace(/\/$/, '');
    return target ? [{ source: '/api/v1/:path*', destination: `${target}/api/v1/:path*` }] : [];
  },
  cacheComponents: true,
  partialPrefetching: true,
  // Signed-in pages are behind a client-side guard (the access token lives only in memory), so they
  // are deliberately not rendered at prerender time. Next's automatic "instant navigation" check
  // reports that as an error on every page, so only segments that ask for it are validated.
  experimental: { instantInsights: { validationLevel: 'manual-warning' } },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
