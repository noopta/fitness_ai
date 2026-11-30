import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { ChevronDown, Instagram, Menu, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BrandLogo } from '@/components/BrandLogo';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/context/AuthContext';
import { toast } from 'sonner';
import { goToDownload, trackStoreClick, trackInstagram, SOCIAL } from '@/lib/appLinks';

interface NavbarProps {
  variant?: 'full' | 'step';
  /** Step-mode only: page title shown under logo (e.g. "Strength snapshot") */
  title?: string;
  /** Step-mode only: subtitle under title */
  subtitle?: string;
  /** Step-mode only: right-side step indicator text (e.g. "Step 2 of 4") */
  stepLabel?: string;
  /** Full-mode only: extra content rendered on the right alongside auth buttons */
  rightSlot?: React.ReactNode;
  /** Full-mode only: breadcrumb shown next to logo with a "/" divider */
  breadcrumb?: React.ReactNode;
}

export function Navbar({ variant = 'full', title, subtitle, stepLabel, rightSlot, breadcrumb }: NavbarProps) {
  const { user, loading: authLoading, logout } = useAuth();
  const [location, navigate] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  async function handleLogout() {
    try {
      await logout();
      navigate('/');
    } catch {
      toast.error('Logout failed.');
    }
  }

  if (variant === 'step') {
    return (
      <header className="sticky top-0 z-40 border-b bg-background/70 backdrop-blur supports-[backdrop-filter]:bg-background/60 w-full min-w-0 overflow-x-hidden safe-top">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 min-w-0">
          <Link href="/" className="flex items-center gap-3 cursor-pointer hover:opacity-80 transition-opacity">
            <BrandLogo height={36} className="h-9 w-auto" />
            <div className="leading-tight">
              <div className="text-sm font-semibold">{title || 'Axiom'}</div>
              {subtitle && <div className="text-xs text-muted-foreground">{subtitle}</div>}
            </div>
          </Link>
          {stepLabel && (
            <div className="hidden text-xs text-muted-foreground sm:block">{stepLabel}</div>
          )}
        </div>
      </header>
    );
  }

  const closeMobile = () => setMobileOpen(false);
  // App-only acquisition: no web sign-in or sign-up. "Get the App" scrolls to
  // the landing page's download section, or goes there from any other page.
  const getTheApp = () => { trackStoreClick('apple', 'nav'); goToDownload(location); };

  // variant === 'full'
  const navLinks = user ? (
    <>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/pricing" onClick={closeMobile}>Pricing</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/history" onClick={closeMobile}>My Analyses</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/workouts" onClick={closeMobile}>Workouts</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/strength-profile" onClick={closeMobile}>Strength Profile</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/coach" onClick={closeMobile}>AI Coach</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/friends" onClick={closeMobile}>Friends</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/messages" onClick={closeMobile}>Messages</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/social" onClick={closeMobile}>Social Feed</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/blog" onClick={closeMobile}>Blog</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/settings" onClick={closeMobile}>Settings</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start text-muted-foreground" onClick={() => { handleLogout(); closeMobile(); }}>
        Sign out
      </Button>
    </>
  ) : (
    <>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/pricing" onClick={closeMobile}>Pricing</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <Link href="/blog" onClick={closeMobile}>Blog</Link>
      </Button>
      <Button variant="ghost" size="sm" className="rounded-xl w-full justify-start" asChild>
        <a href={SOCIAL.instagram} target="_blank" rel="noopener noreferrer" onClick={() => { trackInstagram('nav'); closeMobile(); }}
          aria-label={`Axiom on Instagram, ${SOCIAL.handle}`}>
          <Instagram className="mr-2 h-4 w-4" aria-hidden="true" />Instagram
        </a>
      </Button>
      <Button size="sm" className="rounded-xl w-full justify-start" onClick={() => { closeMobile(); getTheApp(); }}>
        Get the App ↓
      </Button>
    </>
  );

  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur w-full min-w-0 overflow-x-hidden safe-top">
      <div className="container-tight flex items-center justify-between gap-3 py-3 sm:py-4 min-w-0">
        <Link href="/" className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
          <BrandLogo height={32} className="h-8 w-auto sm:h-9" />
          <div className="leading-tight min-w-0">
            <div className="text-sm font-semibold truncate">Axiom</div>
            <div className="text-xs text-muted-foreground hidden sm:block">AI-Powered Diagnostics</div>
          </div>
        </Link>
        {breadcrumb && (
          <div className="hidden md:flex items-center gap-2.5 shrink-0">
            <span className="text-muted-foreground/50 text-base select-none">/</span>
            {breadcrumb}
          </div>
        )}

        {/* Desktop nav — hidden on mobile */}
        <div className="hidden md:flex items-center gap-2 shrink-0">
          {rightSlot}
          {authLoading ? (
            <div className="h-8 w-24 animate-pulse rounded-xl bg-muted" />
          ) : user ? (
            <>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/workouts">Workouts</Link>
              </Button>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/strength-profile">Strength</Link>
              </Button>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/coach">AI Coach</Link>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="rounded-xl gap-1">
                    <Users className="h-3.5 w-3.5" />
                    Social
                    <ChevronDown className="h-3 w-3 opacity-60" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-40">
                  <DropdownMenuItem asChild><Link href="/friends" className="cursor-pointer w-full">Friends</Link></DropdownMenuItem>
                  <DropdownMenuItem asChild><Link href="/messages" className="cursor-pointer w-full">Messages</Link></DropdownMenuItem>
                  <DropdownMenuItem asChild><Link href="/social" className="cursor-pointer w-full">Social Feed</Link></DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/blog">Blog</Link>
              </Button>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/settings">Settings</Link>
              </Button>
              <span className="text-sm font-medium text-foreground truncate max-w-[100px] ml-1">
                {user.name ? user.name.split(' ')[0] : user.email}
              </span>
              <Button variant="ghost" size="sm" className="rounded-xl text-muted-foreground" onClick={handleLogout}>
                Sign out
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/pricing">Pricing</Link>
              </Button>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
              </Button>
              <Button variant="ghost" size="sm" className="rounded-xl" asChild>
                <Link href="/blog">Blog</Link>
              </Button>
              <a href={SOCIAL.instagram} target="_blank" rel="noopener noreferrer" onClick={() => trackInstagram('nav')}
                aria-label={`Axiom on Instagram, ${SOCIAL.handle}`}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-foreground transition-colors hover:bg-zinc-950/[.04]">
                <Instagram className="h-[18px] w-[18px]" aria-hidden="true" />
              </a>
              <Button size="sm" className="rounded-xl" onClick={getTheApp}>
                Get the App ↓
              </Button>
            </>
          )}
        </div>

        {/* Mobile nav — hamburger + sheet */}
        <div className="flex md:hidden items-center gap-2 shrink-0">
          {authLoading ? (
            <div className="h-8 w-8 animate-pulse rounded-xl bg-muted" />
          ) : (
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-xl" aria-label="Open menu">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-[280px] sm:w-[320px] flex flex-col gap-4 pt-12">
                {user && (
                  <div className="text-sm font-medium text-foreground truncate pb-2 border-b">
                    {user.name || user.email}
                  </div>
                )}
                <nav className="flex flex-col gap-1">
                  {navLinks}
                </nav>
              </SheetContent>
            </Sheet>
          )}
        </div>
      </div>
    </header>
  );
}
