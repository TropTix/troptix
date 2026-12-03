import LandingHero from './_components/hero';
import CheckoutDemoSection from './_components/checkout-demo';
import OrganizerFeatures from './_components/organizer-features';

export const revalidate = 86400;

export default function Home() {
  return (
    <main>
      <LandingHero />
      <OrganizerFeatures />
      <CheckoutDemoSection />
    </main>
  );
}
