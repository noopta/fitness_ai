import { Link } from 'wouter';
import { SOCIAL, trackInstagram } from '@/lib/appLinks';

/**
 * Homepage footer with the legal links. Washington's My Health My Data Act
 * requires a prominent link to the Consumer Health Data Privacy Policy on the
 * homepage — keep that link here.
 */
export const FOOTER_LINKS = [
  { href: '/privacy', label: 'Privacy Policy', testId: 'link-footer-privacy' },
  { href: '/health-data', label: 'Consumer Health Data Privacy Policy', testId: 'link-footer-health-data' },
  { href: '/terms', label: 'Terms of Service', testId: 'link-footer-terms' },
  { href: '/accessibility', label: 'Accessibility', testId: 'link-footer-accessibility' },
  { href: '/delete-account', label: 'Delete your account', testId: 'link-footer-delete-account' },
] as const;

/**
 * Static reference pages (content/pages, rendered at build time and served by
 * nginx). Plain <a>, not wouter's Link: a client-side route change would
 * render the app's 404 instead of the page.
 */
export const LEARN_LINKS = [
  { href: '/how-axiom-works', label: 'How Axiom works', testId: 'link-footer-how-it-works' },
  { href: '/nutrition-profiling', label: 'Nutrition profiling', testId: 'link-footer-nutrition-profiling' },
  { href: '/blog/best-ai-strength-training-apps-2026', label: 'Best AI strength training apps (2026)', testId: 'link-footer-best-apps' },
] as const;

/** Comparison and alternatives pages (AEO): linked from every page so crawlers and people find them. */
export const COMPARE_LINKS = [
  { href: '/vs/hevy', label: 'Axiom vs Hevy' },
  { href: '/vs/strong', label: 'Axiom vs Strong' },
  { href: '/blog/axiom-vs-fitbod', label: 'Axiom vs Fitbod' },
  { href: '/vs/myfitnesspal', label: 'Axiom vs MyFitnessPal' },
  { href: '/vs/cal-ai', label: 'Axiom vs Cal AI' },
  { href: '/vs/juggernaut-ai', label: 'Axiom vs JuggernautAI' },
  { href: '/vs/boostcamp', label: 'Axiom vs Boostcamp' },
  { href: '/blog/axiom-vs-fitnessai', label: 'Axiom vs FitnessAI' },
  { href: '/fitbod-alternatives', label: 'Fitbod alternatives' },
  { href: '/hevy-alternatives', label: 'Hevy alternatives' },
  { href: '/myfitnesspal-alternatives', label: 'MyFitnessPal alternatives' },
  { href: '/juggernaut-ai-alternatives', label: 'JuggernautAI alternatives' },
  { href: '/dr-muscle-alternatives', label: 'Dr. Muscle alternatives' },
  { href: '/ai-fitness-app-prices-2026', label: 'AI fitness app prices (2026)' },
  { href: '/workout-and-calorie-tracker-in-one-app', label: 'Workouts and calories in one app' },
] as const;

export function SiteFooter() {
  return (
    <footer className="border-t bg-background" data-testid="site-footer">
      <div className="container-tight flex flex-col gap-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p className="shrink-0 whitespace-nowrap">© {new Date().getFullYear()} Axiom Training</p>
        <nav aria-label="Learn" className="flex flex-wrap gap-x-5 gap-y-2">
          {LEARN_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="hover:text-foreground" data-testid={l.testId}>{l.label}</a>
          ))}
        </nav>
        <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-2">
          {FOOTER_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="hover:text-foreground" data-testid={l.testId}>
              {l.label}
            </Link>
          ))}
          <a href="mailto:hello@axiomtraining.io" className="hover:text-foreground">Contact</a>
          <a href={SOCIAL.instagram} target="_blank" rel="noopener noreferrer" onClick={() => trackInstagram('footer')}
            className="hover:text-foreground" data-testid="link-footer-instagram" aria-label={`Axiom on Instagram, ${SOCIAL.handle}`}>
            Instagram {SOCIAL.handle}
          </a>
        </nav>
      </div>
      <nav aria-label="Compare" className="container-tight flex flex-wrap gap-x-5 gap-y-2 pb-8 text-sm text-muted-foreground" data-testid="footer-compare">
        <span className="font-medium text-foreground">Compare</span>
        {COMPARE_LINKS.map((l) => (
          <a key={l.href} href={l.href} className="hover:text-foreground">{l.label}</a>
        ))}
      </nav>
    </footer>
  );
}

export default SiteFooter;
