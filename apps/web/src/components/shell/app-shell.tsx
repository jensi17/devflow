'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { RequireAuth } from '@/components/auth/require-auth';
import { NotificationBell } from '@/components/realtime/notification-bell';
import { Breadcrumbs } from '@/components/shell/breadcrumbs';
import { Sidebar } from '@/components/shell/sidebar';

/** Closes the mobile menu after a navigation. Isolated so reading the path never suspends the page. */
function CloseOnNavigate({ onNavigate }: { onNavigate: () => void }) {
  const pathname = usePathname();
  useEffect(() => onNavigate(), [pathname, onNavigate]);
  return null;
}

/**
 * The frame around every signed-in page: a floating glass sidebar on wide screens, a slide-over menu
 * on narrow ones, and a top row with breadcrumbs and the notification bell. Pages render content only.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <RequireAuth>
      <a
        href="#main"
        className="glass glass-solid sr-only z-50 rounded-xl px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Suspense fallback={null}>
        <CloseOnNavigate onNavigate={closeMenu} />
      </Suspense>
      <div className="relative z-10 flex min-h-screen gap-5 p-3 sm:p-5">
        <aside className="glass sticky top-5 hidden h-[calc(100vh-2.5rem)] w-[264px] shrink-0 rounded-3xl lg:block">
          <Suspense fallback={null}>
            <Sidebar group="desktop" />
          </Suspense>
        </aside>

        <AnimatePresence>
          {menuOpen && (
            <div className="fixed inset-0 z-40 lg:hidden">
              <motion.button
                type="button"
                aria-label="Close menu"
                className="absolute inset-0 bg-black/20 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={closeMenu}
              />
              <motion.aside
                className="glass glass-solid absolute inset-y-3 left-3 w-72 max-w-[85vw] rounded-3xl"
                initial={{ x: '-110%' }}
                animate={{ x: 0 }}
                exit={{ x: '-110%' }}
                transition={{ type: 'spring', stiffness: 380, damping: 38 }}
              >
                <Suspense fallback={null}>
                  <Sidebar group="mobile" onNavigate={closeMenu} />
                </Suspense>
              </motion.aside>
            </div>
          )}
        </AnimatePresence>

        <div className="flex min-w-0 flex-1 flex-col gap-[22px]">
          <header className="flex h-12 items-center gap-3 px-2">
            <button
              type="button"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
              className="grid size-10 place-items-center rounded-full transition-colors outline-none hover:bg-white/60 focus-visible:ring-4 focus-visible:ring-ring/15 lg:hidden"
            >
              {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
            <div className="min-w-0 flex-1">
              <Suspense fallback={null}>
                <Breadcrumbs />
              </Suspense>
            </div>
            <NotificationBell />
          </header>
          <main id="main" className="min-w-0 flex-1 pb-6">
            {children}
          </main>
        </div>
      </div>
    </RequireAuth>
  );
}
