import { redirect } from 'next/navigation';

// The landing page comes in Phase 10; until then the entry point is the login screen.
export default function Home() {
  redirect('/login');
}
