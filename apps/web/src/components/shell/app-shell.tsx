'use client';

import { Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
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
 * The frame around every signed-in page: sidebar on wide screens, a slide-over menu on narrow ones,
 * and a top bar with breadcrumbs and the notification bell. Pages only render their own content.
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
        className="bg-card sr-only z-50 rounded-lg px-3 py-2 text-sm shadow-float focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Suspense fallback={null}>
        <CloseOnNavigate onNavigate={closeMenu} />
      </Suspense>
      <div className="flex min-h-screen">
        <aside className="bg-sidebar sticky top-0 hidden h-screen w-64 shrink-0 border-r border-black/[0.06] lg:block">
          <Suspense fallback={null}>
            <Sidebar />
          </Suspense>
        </aside>

        {menuOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              type="button"
              aria-label="Close menu"
              className="anim-fade absolute inset-0 bg-black/30 backdrop-blur-sm"
              onClick={() => setMenuOpen(false)}
            />
            <aside className="anim-drawer-left bg-sidebar absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-float">
              <Suspense fallback={null}>
                <Sidebar onNavigate={closeMenu} />
              </Suspense>
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="bg-canvas/80 sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-black/[0.06] px-4 backdrop-blur-xl sm:px-6">
            <button
              type="button"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((o) => !o)}
              className="hover:bg-black/[0.05] grid size-9 place-items-center rounded-lg transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/30 lg:hidden"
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
          <main id="main" className="min-w-0 flex-1">
            {children}
          </main>
        </div>
      </div>
    </RequireAuth>
  );
}
