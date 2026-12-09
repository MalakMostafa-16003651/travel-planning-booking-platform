import Link from "next/link";
import { Compass } from "lucide-react";
import type { ReactNode } from "react";
import { buttonClassName } from "@/components/ui/button";
import { SiteNav } from "./site-nav";

export function AppHeader({ notificationSlot, accountSlot }: { notificationSlot?: ReactNode; accountSlot?: ReactNode }) {
  return (
    <>
      <a href="#main-content" className="skip-link">Skip to content</a>
      <header className="site-header">
        <div className="page-container site-header-inner">
          <Link href="/" className="brand" aria-label="Travel Planning, home">
            <span className="brand-symbol"><Compass size={22} strokeWidth={1.5} aria-hidden="true" /></span>
            <span>Travel Planning <span className="brand-amp">&amp;</span> Booking<span className="brand-tagline">Flights · Stays · Itineraries</span></span>
          </Link>
          <SiteNav />
          <nav aria-label="Account" className="header-actions">
            {notificationSlot}
            {accountSlot ?? <Link href="/login" className={buttonClassName("secondary")}>Sign in</Link>}
          </nav>
        </div>
      </header>
    </>
  );
}
