import { ImageResponse } from 'next/og';

// The preview card chat apps and social sites show for a shared link.
export const alt = 'Travel Planning & Booking: flights, stays and itineraries';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: '#0b1f3a', color: '#f7f4ee', fontFamily: 'serif' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: 34 }}>
          <div style={{ width: 64, height: 64, borderRadius: 32, border: '3px solid #c9a45c', display: 'flex' }} />
          <span>Travel Planning</span>
          <span style={{ color: '#c9a45c' }}>&amp;</span>
          <span>Booking</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div style={{ fontSize: 92, lineHeight: 1.02, letterSpacing: -2 }}>Plan your next trip.</div>
          <div style={{ fontSize: 32, color: '#c8cfdb', fontFamily: 'sans-serif' }}>Flights · Stays · Itineraries · Travel stories</div>
        </div>
        <div style={{ display: 'flex', height: 6, width: 220, background: '#c9a45c', borderRadius: 3 }} />
      </div>
    ),
    size,
  );
}
