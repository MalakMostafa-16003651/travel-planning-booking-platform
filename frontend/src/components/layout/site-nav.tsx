'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from '@/features/auth/session-provider';

const publicLinks = [
  { href: '/flights', label: 'Flights' },
  { href: '/hotels', label: 'Hotels' },
  { href: '/explore/itineraries', label: 'Itineraries' },
  { href: '/blog', label: 'Blog' },
];

/** Main site links in the shared header, so every public area is one click away from any page. */
export function SiteNav() {
  const pathname = usePathname();
  const { user } = useSession();
  const links = user?.role === 'USER' ? [...publicLinks, { href: '/favorites', label: 'Favourites' }] : publicLinks;
  return (
    <nav aria-label="Main" className="site-nav">
      {links.map(({ href, label }) => {
        const current = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} aria-current={current ? 'page' : undefined}>{label}</Link>
        );
      })}
    </nav>
  );
}
