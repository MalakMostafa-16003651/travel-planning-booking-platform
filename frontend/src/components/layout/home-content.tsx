import type { ReactNode } from 'react';

type HomeSlots = {
  flightSearch?: ReactNode;
  routes?: ReactNode;
  hotelSearch?: ReactNode;
  itineraries?: ReactNode;
  stories?: ReactNode;
};

// Feature owners supply data and behavior. The landing page owns placement.
// The first section floats over the hero as an elevated card.
export function HomeContent({ flightSearch, routes, hotelSearch, itineraries, stories }: HomeSlots) {
  const sections = [
    { id: 'flight-search', title: 'Find a flight', content: flightSearch },
    { id: 'popular-routes', title: 'Popular routes', content: routes },
    { id: 'hotel-search', title: 'Find a stay', content: hotelSearch },
    { id: 'public-itineraries', title: 'Explore itineraries', content: itineraries },
    { id: 'travel-stories', title: 'Travel stories', content: stories },
  ].filter(section => section.content != null);

  return (
    <div className="home-sections">
      {sections.map(({ id, title, content }, index) => (
        <section key={id} className={index === 0 ? 'home-section home-section-feature' : 'home-section'} aria-labelledby={id}>
          <h2 id={id} className="m-0">{title}</h2>
          {content}
        </section>
      ))}
    </div>
  );
}
