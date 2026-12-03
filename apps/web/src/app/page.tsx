import LandingHero from './_components/hero';
import CheckoutDemoSection from './_components/checkout-demo';

export const revalidate = 86400;

export default function Home() {
  return (
    <main>
      <LandingHero />
      <CheckoutDemoSection />
    </main>
  );
}
