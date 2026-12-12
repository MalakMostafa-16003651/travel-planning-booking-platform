import type { MetadataRoute } from 'next';

function origin(): string {
  try { return new URL(process.env.FRONTEND_ORIGIN || 'http://localhost:3001').origin; } catch { return 'http://localhost:3001'; }
}

// Rendering: static. Public pages are crawlable; private areas (accounts, bookings, editors, dashboards) are not.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: ['/', '/blog', '/authors/', '/explore/itineraries', '/flights', '/hotels'],
      disallow: ['/api/', '/account/', '/admin/', '/moderator/', '/bookings/', '/checkout/', '/itineraries/', '/blog/mine', '/blog/new', '/favorites', '/notifications', '/dev/', '/workspace/'],
    },
    sitemap: `${origin()}/sitemap.xml`,
  };
}
