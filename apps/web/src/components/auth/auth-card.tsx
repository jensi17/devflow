import type { ReactNode } from 'react';
import Link from 'next/link';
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
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <Wordmark className="text-lg" />
      <Card className="w-full max-w-sm shadow-lift [--card-spacing:--spacing(6)]">
        <CardHeader>
          <CardTitle className="text-[22px] tracking-[-0.02em]">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {children}
          <p className="text-muted-foreground text-center text-sm">
            {footerText}{' '}
            <Link href={footerHref} className="text-primary font-medium hover:underline">
              {footerLinkText}
            </Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
