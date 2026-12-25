import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/app-shell';

/**
 * Every signed-in page (dashboard, workspaces, projects) shares one frame. URLs are unchanged.
 * The parts of the shell that read the current path sit in their own Suspense boundaries, so the
 * page content itself is never held back by them.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
