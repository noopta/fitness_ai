// Landing social proof (SOCIAL_PROOF_SPEC.md): athletes, member strip with a
// full-text dialog, Instagram links. Quotes are verbatim from the sources.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';

const cta = vi.fn();
const opened = vi.fn();
vi.mock('@/lib/analytics', () => ({
  WebAnalytics: { ctaClicked: (...a: unknown[]) => cta(...a), proofCardOpened: (i: number) => opened(i) },
  trackPageTime: () => () => {},
}));

import { SocialProofV2 } from '@/components/landing/SocialProofV2';
import { MEMBER_PROOF, FEATURED_ATHLETE, ALSO_TRAINING, APP_STORE_AVERAGE } from '@/data/socialProof';
import { SOCIAL, ATHLETE_IG } from '@/lib/appLinks';
import { SiteFooter } from '@/components/landing/SiteFooter';

beforeEach(() => { cta.mockClear(); opened.mockClear(); });

describe('social proof data', () => {
  it('has the eight member entries in the specified order, first names only', () => {
    expect(MEMBER_PROOF.map((p) => p.who)).toEqual(['Burhan', 'Tarik', 'Adi', 'Member', 'Shuvanan', 'Wavvvvvvyyy', 'Ambre', 'Alex']);
    expect(MEMBER_PROOF.map((p) => p.date)).toEqual(['Jun 16', 'Oct 10', 'May 21', 'Apr 1', 'Sep 7', 'May 12', 'Apr 29', 'Oct 19']);
  });
  it('keeps separate messages separate (verbatim, not joined into one sentence)', () => {
    const by = Object.fromEntries(MEMBER_PROOF.map((p) => [p.who, p.text]));
    expect(by.Tarik).toContain('tracks that way\nAnd let me tell you');
    expect(by.Shuvanan).toContain('the estimate it makes\nRather than trying');
    expect(by.Alex).toContain('multiple times\nAnalyzing the ads');
    expect(by.Member).toContain('well thought out\n…\nNow that I’ve tried it');
  });
  it('App Store entries carry their review titles', () => {
    expect(MEMBER_PROOF.filter((p) => p.src === 'appstore').map((p) => p.title)).toEqual(['All in one app for my fitness goals!', 'Best App Ever!', 'Amazing Meal Logger']);
  });
  it('athlete photos are WebP with explicit sizes', () => {
    for (const a of [FEATURED_ATHLETE, ...ALSO_TRAINING]) for (const p of a.photos) {
      expect(p.src).toMatch(/^\/athletes\/.+\.webp$/);
      expect(p.width).toBeGreaterThan(0); expect(p.height).toBeGreaterThan(0);
    }
  });
});

describe('SocialProofV2', () => {
  it('shows the header with the App Store average', () => {
    render(<SocialProofV2 />);
    expect(screen.getByRole('heading', { name: 'In their words.' })).toBeInTheDocument();
    expect(screen.getByTestId('app-store-average').textContent).toContain(APP_STORE_AVERAGE);
  });

  it('links each athlete to their own Instagram in a new tab', () => {
    render(<SocialProofV2 />);
    for (const [name, url] of [['Saeed Abi-Issa', ATHLETE_IG.saeed], ['Youssef Zalal', ATHLETE_IG.youssef], ['Kavi', ATHLETE_IG.kavi]] as const) {
      const a = screen.getByRole('link', { name: `${name} on Instagram` });
      expect(a).toHaveAttribute('href', url);
      expect(a).toHaveAttribute('target', '_blank');
    }
    fireEvent.click(screen.getByRole('link', { name: 'Saeed Abi-Issa on Instagram' }));
    expect(cta).toHaveBeenCalledWith('instagram', 'athlete_saeed');
  });

  it("Saeed's and Youssef's photos crossfade with dots; Kavi's photo is static", () => {
    render(<SocialProofV2 />);
    const frames = screen.getAllByTestId('photo-crossfade');
    expect(frames).toHaveLength(3);
    expect(within(frames[0]).getAllByRole('button')).toHaveLength(2);   // Saeed
    expect(within(frames[1]).getAllByRole('button')).toHaveLength(2);   // Youssef
    expect(within(frames[2]).queryAllByRole('button')).toHaveLength(0); // Kavi
    const dots = within(frames[0]).getAllByRole('button');
    fireEvent.click(dots[1]);
    expect(dots[1]).toHaveAttribute('aria-pressed', 'true');
    const imgs = frames[0].querySelectorAll('img');
    expect((imgs[1] as HTMLImageElement).style.opacity).toBe('1');
    expect((imgs[0] as HTMLImageElement).style.opacity).toBe('0');
  });

  it('auto-advances every 4.5 s, and a dot click holds it for 8 s', () => {
    vi.useFakeTimers();
    try {
      render(<SocialProofV2 />);
      const frame = screen.getAllByTestId('photo-crossfade')[0];
      const imgs = () => frame.querySelectorAll('img');
      act(() => { vi.advanceTimersByTime(4600); });
      expect((imgs()[1] as HTMLImageElement).style.opacity).toBe('1');
      fireEvent.click(within(frame).getAllByRole('button')[0]);
      act(() => { vi.advanceTimersByTime(4600); });
      expect((imgs()[0] as HTMLImageElement).style.opacity).toBe('1');   // held
      act(() => { vi.advanceTimersByTime(4600); });
      expect((imgs()[1] as HTMLImageElement).style.opacity).toBe('1');   // resumed
    } finally { vi.useRealTimers(); }
  });

  it('the strip renders the list twice for the loop, with only the first copy focusable', () => {
    render(<SocialProofV2 />);
    const cards = within(screen.getByTestId('proof-strip')).getAllByRole('button', { hidden: true });
    expect(cards).toHaveLength(MEMBER_PROOF.length * 2);
    expect(cards.filter((c) => c.tabIndex === 0)).toHaveLength(MEMBER_PROOF.length);
  });

  it('a card opens the full, untruncated text; Close dismisses it', () => {
    render(<SocialProofV2 />);
    const cards = within(screen.getByTestId('proof-strip')).getAllByRole('button');
    fireEvent.click(cards[1]);   // Tarik
    expect(opened).toHaveBeenCalledWith(1);
    const dialog = screen.getByTestId('proof-dialog');
    expect(within(dialog).getByTestId('proof-full-text').textContent).toBe(MEMBER_PROOF[1].text);
    expect(dialog.textContent).toContain('Tarik, Lost 3 lbs in 2 weeks after a 10-month plateau');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('proof-dialog')).toBeNull();
  });

  it('Escape closes the dialog too', () => {
    render(<SocialProofV2 />);
    fireEvent.click(within(screen.getByTestId('proof-strip')).getAllByRole('button')[0]);
    fireEvent.keyDown(screen.getByTestId('proof-dialog'), { key: 'Escape' });
    expect(screen.queryByTestId('proof-dialog')).toBeNull();
  });

  it('the Instagram band links to @axiomtrainingapp', () => {
    render(<SocialProofV2 />);
    const band = screen.getByTestId('instagram-band');
    expect(band).toHaveAttribute('href', SOCIAL.instagram);
    fireEvent.click(band);
    expect(cta).toHaveBeenCalledWith('instagram', 'social_proof_band');
  });
});

describe('global Instagram links', () => {
  it('the footer links to @axiomtrainingapp', () => {
    render(<SiteFooter />);
    expect(screen.getByTestId('link-footer-instagram')).toHaveAttribute('href', SOCIAL.instagram);
  });
});
