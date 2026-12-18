import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import { Geist_Mono, Inter } from 'next/font/google';
import './globals.css';
import { Backdrop } from '@/components/motion/backdrop';
import { Providers } from '@/components/providers';

const inter = Inter({
  variable: '--font-inter',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: 'DevFlow',
  description: 'Project management that links tasks to GitHub commits, PRs and CI runs.',
  icons: { icon: '/logo.webp' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <Backdrop />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
