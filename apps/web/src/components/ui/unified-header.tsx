'use client';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import {
  ArrowLeft,
  Building2,
  Calendar,
  Home,
  LogOut,
  PlusCircle,
  Search,
  Shield,
  Ticket,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useContext, useEffect, useState } from 'react';
import { FeatureFlag } from '@troptix/api';
import { useFeatureFlagAfterMount } from '@/hooks/useFeatureFlagAfterMount';
import { signOut as supabaseSignOut } from '@/lib/supabaseAuth';
import { TropTixContext } from '../AuthProvider';

export function isHeaderHidden(pathname: string | null) {
  return !!pathname?.startsWith('/auth');
}

const getUserInitials = (user?: {
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}): string => {
  if (user?.firstName && user?.lastName) {
    return (
      user.firstName.charAt(0).toUpperCase() +
      user.lastName.charAt(0).toUpperCase()
    );
  }
  if (user?.email) {
    return user.email.charAt(0).toUpperCase();
  }
  return 'A';
};

function UserMenu({
  user,
  isOrganizerRoute,
  isPlatformOwner,
  onSignOut,
}: {
  user: Parameters<typeof getUserInitials>[0];
  isOrganizerRoute: boolean;
  isPlatformOwner: boolean;
  onSignOut: () => Promise<void>;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Account menu"
          className="relative h-10 w-10 shrink-0 rounded-full"
        >
          <Avatar className="h-10 w-10">
            <AvatarFallback>{getUserInitials(user)}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56" align="end" forceMount>
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col space-y-1">
            <p className="text-sm font-medium leading-none">My Account</p>
            <p className="text-xs leading-none text-muted-foreground truncate">
              {user?.email}
            </p>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {!isOrganizerRoute && (
          <DropdownMenuItem asChild>
            <Link href="/organizer">
              <Home className="mr-2 h-4 w-4" />
              Organizer Dashboard
            </Link>
          </DropdownMenuItem>
        )}

        <DropdownMenuItem asChild>
          <Link href="/organizer/events/new">
            <PlusCircle className="mr-2 h-4 w-4" />
            Create Event
          </Link>
        </DropdownMenuItem>

        {isOrganizerRoute && (
          <DropdownMenuItem asChild>
            <Link href="/">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to Home
            </Link>
          </DropdownMenuItem>
        )}
        {isPlatformOwner && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/organizer/platform/events">
                <Shield className="mr-2 h-4 w-4" />
                Platform Events
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/organizer/platform/payouts">
                <Shield className="mr-2 h-4 w-4" />
                Platform Payouts
              </Link>
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onSignOut}>
          <LogOut className="mr-2 h-4 w-4" />
          Sign Out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function UnifiedHeader() {
  const [hasScrolled, setHasScrolled] = useState<boolean>(false);
  const { user, loading } = useContext(TropTixContext);
  const pathname = usePathname();
  const payoutsEnabled = useFeatureFlagAfterMount(
    FeatureFlag.ORGANIZER_PAYOUTS
  );

  useEffect(() => {
    const handleScroll = () => {
      setHasScrolled(window.scrollY > 10);
    };
    window.addEventListener('scroll', handleScroll);
    handleScroll();
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  if (isHeaderHidden(pathname)) {
    return null;
  }

  const isOrganizerRoute = pathname?.startsWith('/organizer');
  const isHome = pathname === '/';
  // The explicit grant from /api/user/me — display only; the server enforces.
  const userIsPlatformOwner = user?.isPlatformOwner ?? false;

  const organizerNavItems = [
    { label: 'Dashboard', href: '/organizer', icon: Home },
    { label: 'My Events', href: '/organizer/events', icon: Calendar },
    // Only `=== true` is on — undefined means the flags haven't loaded yet.
    ...(payoutsEnabled === true
      ? [{ label: 'Payouts', href: '/organizer/payouts', icon: Wallet }]
      : []),
    { label: 'Profile', href: '/organizer/profile', icon: Building2 },
  ];

  const handleSignOut = async () => {
    await supabaseSignOut();
  };

  return (
    <header
      className={cn(
        'fixed w-full z-30 transition-all duration-300 ease-in-out border-b',
        'backdrop-blur-md backdrop-saturate-150',
        isHome
          ? hasScrolled
            ? 'bg-neutral-950/85'
            : 'bg-neutral-950/55'
          : hasScrolled
            ? 'bg-background/85'
            : 'bg-background/55',
        hasScrolled && !isOrganizerRoute ? 'shadow-lg' : '',
        isOrganizerRoute
          ? 'border-primary/20'
          : hasScrolled
            ? isHome
              ? 'border-white/10'
              : 'border-border'
            : 'border-transparent'
      )}
    >
      <div className="container flex items-center justify-between h-16">
        <Link
          href={isOrganizerRoute && user?.isOrganizer ? '/organizer' : '/'}
          className="flex flex-col items-center text-2xl font-bold text-primary leading-none"
        >
          <span className="block text-center">TropTix</span>
          {isOrganizerRoute && (
            <span className="text-xs text-muted-foreground leading-tight text-center">
              Organizer
            </span>
          )}
        </Link>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <nav className="flex items-center gap-0.5 sm:gap-1">
            {isOrganizerRoute ? (
              organizerNavItems.map((item) => (
                <Button
                  variant={pathname === item.href ? 'secondary' : 'ghost'}
                  className="p-2 md:px-3 md:py-1.5"
                  asChild
                  key={item.href}
                >
                  <Link href={item.href} aria-label={item.label}>
                    <item.icon className="h-5 w-5 md:h-4 md:w-4" />
                    <span className="hidden md:inline ml-2 text-sm font-medium">
                      {item.label}
                    </span>
                  </Link>
                </Button>
              ))
            ) : (
              <>
                <Button
                  variant="ghost"
                  className={cn(
                    'p-2',
                    isHome && 'text-white hover:bg-white/10 hover:text-white'
                  )}
                  asChild
                >
                  <Link href="/discover" aria-label="Explore events">
                    <Search className="h-5 w-5" />
                    <span className="hidden md:inline ml-2">
                      Explore Events
                    </span>
                  </Link>
                </Button>
                {user?.id && (
                  <Button
                    variant="ghost"
                    className={cn(
                      'p-2',
                      isHome && 'text-white hover:bg-white/10 hover:text-white'
                    )}
                    asChild
                  >
                    <Link href="/orders" aria-label="Tickets">
                      <Ticket className="h-5 w-5" />
                      <span className="hidden md:inline ml-2">Tickets</span>
                    </Link>
                  </Button>
                )}
              </>
            )}
          </nav>

          {user?.id ? (
            <UserMenu
              user={user}
              isOrganizerRoute={!!isOrganizerRoute}
              isPlatformOwner={userIsPlatformOwner}
              onSignOut={handleSignOut}
            />
          ) : (
            <>
              {loading && (
                <div
                  aria-hidden
                  className="hidden h-10 w-10 shrink-0 [html[data-auth]_&]:block"
                />
              )}
              <Button
                variant="default"
                className={cn(
                  'rounded-full',
                  // data-auth is set by authHintScript before first paint.
                  loading && '[html[data-auth]_&]:hidden'
                )}
                asChild
              >
                <Link href="/auth/signin">
                  <span className=" ml-0 w-full">Sign In</span>
                </Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
