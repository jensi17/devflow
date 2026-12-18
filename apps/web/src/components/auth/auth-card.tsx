'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Wordmark } from '@/components/brand/logo-mark';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface AuthCardProps {
  title: string;
  description: string;
  children: ReactNode;
  footerText: string;
  footerLinkText: string;
  footerHref: string;
}

/** Shared frame for the login and register pages. */
export function AuthCard({
  title,
  description,
  children,
  footerText,
  footerLinkText,
  footerHref,
}: AuthCardProps) {
  return (
    <main className="relative z-10 flex min-h-screen flex-col items-center justify-center gap-7 p-5">
      <motion.div
        className="flex w-full max-w-[420px] flex-col items-center gap-7"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
      >
        <Wordmark large />
        <Card className="w-full rounded-[28px] shadow-[0_1px_0_rgb(255_255_255/0.9)_inset,0_24px_60px_rgb(30_30_60/0.10)] [--card-spacing:--spacing(9)]">
          <CardHeader className="gap-1.5">
            <CardTitle className="text-[28px] font-bold tracking-[-0.025em]">{title}</CardTitle>
            <CardDescription className="text-[15px] leading-relaxed">{description}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {children}
            <p className="text-muted-foreground text-center text-sm">
              {footerText}{' '}
              <Link href={footerHref} className="text-primary font-medium hover:underline">
                {footerLinkText}
              </Link>
            </p>
          </CardContent>
        </Card>
        <p className="text-xs text-[#6b6b76]">
          Tasks, commits and pull requests in one calm place.
        </p>
      </motion.div>
    </main>
  );
}
