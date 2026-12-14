// App-only acquisition (improvements/app_led_landing/instructions.md): every
// join / sign-up / sign-in action leads to the app, and the store badges are
// the primary CTAs.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const cta = vi.fn();
vi.mock('@/lib/analytics', () => ({
  WebAnalytics: { ctaClicked: (...a: unknown[]) => cta(...a), pricingViewed: vi.fn(), upgradeTapped: vi.fn() },
  trackPageTime: () => () => {},
}));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: null, loading: false, logout: vi.fn() }),
}));

import { AppStoreBadge, StoreBadges } from '@/components/landing/AppStoreBadge';
import { AppQR } from '@/components/landing/AppQR';
import { HeroV2 } from '@/components/landing/HeroV2';
import { Navbar } from '@/components/Navbar';
import AppOnlyGate from '@/pages/app-only';
import { APP_STORE_URL, PLAY_STORE_URL, isMobileDevice } from '@/lib/appLinks';

const STORE = 'https://apps.apple.com/app/id6761032954';

beforeEach(() => cta.mockClear());

describe('store badges', () => {
  it('the App Store badge opens the listing in a new tab and reports its placement', () => {
    render(<AppStoreBadge store="apple" placement="hero" size="lg" />);
    const a = screen.getByRole('link', { name: /download axiom on the app store/i });
    expect(a).toHaveAttribute('href', STORE);
    expect(a).toHaveAttribute('target', '_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
    fireEvent.click(a);
    expect(cta).toHaveBeenCalledWith('App Store', 'hero');
  });

  it('Google Play is "Coming soon" and inert while PLAY_STORE_URL is unset', () => {
    expect(PLAY_STORE_URL).toBeNull();
    const { container } = render(<AppStoreBadge store="google" placement="hero" />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(container.textContent).toMatch(/coming soon/i);
    const el = container.querySelector('[aria-disabled="true"] > span') as HTMLElement;
    expect(el.style.opacity).toBe('0.55');
  });

  it('a Play URL turns the badge into a live link with no other change', () => {
    render(<AppStoreBadge store="google" placement="nav" href="https://play.google.com/store/apps/details?id=x" comingSoon={false} />);
    expect(screen.getByRole('link', { name: /google play/i })).toHaveAttribute('href', 'https://play.google.com/store/apps/details?id=x');
  });

  it('StoreBadges renders both stores', () => {
    const { container } = render(<StoreBadges placement="cta_section" inverse size="lg" />);
    expect(container.querySelector('[data-store="apple"]')).not.toBeNull();
    expect(container.querySelector('[data-store="google"]')).not.toBeNull();
  });
});

describe('QR code', () => {
  it('encodes the store URL and is desktop-only', () => {
    const { getByTestId } = render(<AppQR />);
    const card = getByTestId('app-qr');
    expect(card.className).toContain('hidden');
    expect(card.className).toContain('md:flex');
    expect(card.querySelector('svg')).not.toBeNull();
  });
});

describe('hero', () => {
  it('leads with the store badges, not web sign-up', () => {
    const { container } = render(<HeroV2 />);
    expect(container.textContent).not.toMatch(/try it free|see pricing/i);
    expect(container.textContent).toMatch(/now on iphone · android coming soon/i);
    expect(container.textContent).toMatch(/sign up and sign in happen in the app/i);
    expect(screen.getByRole('link', { name: /app store/i })).toHaveAttribute('href', STORE);
  });
});

describe('navbar (signed out)', () => {
  it('has no Sign In and offers "Get the App"', () => {
    const { container } = render(<Navbar />);
    expect(container.textContent).not.toMatch(/sign in|get started/i);
    expect(container.querySelector('a[href="/login"], a[href="/register"]')).toBeNull();
    expect(screen.getByRole('button', { name: /get the app/i })).toBeInTheDocument();
  });

  it('"Get the App" scrolls to #download on the landing page', () => {
    const section = document.createElement('section');
    section.id = 'download';
    document.body.appendChild(section);
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as any;
    render(<Navbar />);
    fireEvent.click(screen.getByRole('button', { name: /get the app/i }));
    expect(scrollTo).toHaveBeenCalled();
    expect(cta).toHaveBeenCalledWith('App Store', 'nav');
    section.remove();
  });
});

describe('app-only gate (/login, /register, /signup)', () => {
  it('shows the store badges and no auth form', () => {
    const { container } = render(<AppOnlyGate />);
    expect(container.querySelector('form, input[type="password"], input[type="email"]')).toBeNull();
    expect(screen.getByRole('link', { name: /app store/i })).toHaveAttribute('href', STORE);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Axiom is in the app now.');
    expect(screen.getByTestId('back-home')).toHaveAttribute('href', '/');
    // Delete-account stays reachable without web sign-in (footer).
    expect(container.querySelector('a[href="/delete-account"]')).not.toBeNull();
  });

  it('"Open Axiom" appears only on phones', () => {
    expect(isMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(true);
    expect(isMobileDevice('Mozilla/5.0 (Linux; Android 14)')).toBe(true);
    expect(isMobileDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe(false);
    render(<AppOnlyGate />);
    expect(screen.queryByTestId('open-axiom')).toBeNull();   // happy-dom is not a phone
  });

  it('the auth paths and the old landing route to the gate, and / renders the landing page', () => {
    const app = readFileSync(resolve(__dirname, '../App.tsx'), 'utf8');
    for (const p of ['/login', '/register', '/signup', '/prevlanding']) expect(app).toContain(`<Route path="${p}" component={AppOnlyGate} />`);
    expect(app).toContain('<Route path="/" component={FeaturesPage} />');
    const landing = readFileSync(resolve(__dirname, '../pages/landing.tsx'), 'utf8');
    expect(landing).not.toMatch(/location\.replace|navigate\(/);
  });
});

describe('home page positioning opener', () => {
  it('states who it is for, the price and the JuggernautAI comparison, in the page and the no-JavaScript copy', () => {
    const page = readFileSync(resolve(__dirname, '../pages/features.tsx'), 'utf8');
    const opener = page.slice(page.indexOf('function PositioningSection'), page.indexOf('export default function FeaturesPage'));
    const noscript = readFileSync(resolve(__dirname, '../../index.html'), 'utf8').split('<noscript>')[1];
    for (const src of [opener, noscript]) {
      for (const want of ['iPhone', 'five muscle-group indices', '$12.99 a month', '$34.99 a month', 'href="/vs/juggernaut-ai"', 'href="/pricing"']) expect(src).toContain(want);
    }
    expect(page).toMatch(/<HeroV2[^\n]*\n\s*<PositioningSection \/>/);
  });
});

describe('acceptance search (spec §5)', () => {
  // The old auth pages and retired demos stay in the repo, unrouted.
  const UNROUTED = new Set(['pages/login.tsx', 'pages/register.tsx', 'pages/signup.tsx', 'pages/features-v2.tsx', 'pages/nav-demo.tsx']);
  const root = resolve(__dirname, '..');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) { if (n !== '__tests__') walk(p); }
      else if (/\.tsx?$/.test(n)) files.push(p);
    }
  };
  walk(root);

  it('no public page links to /login, /register or /signup, or says "Try It Free"', () => {
    const hits = files
      .filter((f) => !UNROUTED.has(f.slice(root.length + 1)))
      .flatMap((f) => {
        const s = readFileSync(f, 'utf8');
        return [/href="\/(register|login|signup)"/, /navigate\(['"]\/(register|login|signup)/, /"Try It Free"/]
          .filter((re) => re.test(s)).map((re) => `${f.slice(root.length + 1)} ${re}`);
      });
    expect(hits).toEqual([]);
  });

  it('the App Store URL is defined once for the app', () => {
    expect(APP_STORE_URL).toBe(STORE);
  });
});
