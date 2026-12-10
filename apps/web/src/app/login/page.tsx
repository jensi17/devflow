'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { loginSchema, toFieldErrors } from '@devflow/shared';
import { useAuth } from '@/components/auth/auth-provider';
import { AuthCard } from '@/components/auth/auth-card';
import { FormField } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { describeAuthError } from '@/lib/auth-errors';
import { safeNextPath, withNext } from '@/lib/redirect';
import { loginRequest } from '@/lib/auth';

function LoginForm() {
  const router = useRouter();
  const next = useSearchParams().get('next');
  const destination = safeNextPath(next);
  const { status, onSignedIn } = useAuth();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Already signed in (e.g. opened /login in a second tab): go straight to the app.
  useEffect(() => {
    if (status === 'authenticated') router.replace(destination);
  }, [status, router, destination]);

  const login = useMutation({
    mutationFn: loginRequest,
    onSuccess: (session) => {
      onSignedIn(session);
      router.replace(destination);
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = loginSchema.safeParse({
      email: form.get('email'),
      password: form.get('password'),
    });
    if (!parsed.success) {
      setFieldErrors(toFieldErrors(parsed.error));
      return;
    }
    setFieldErrors({});
    login.mutate(parsed.data);
  }

  return (
    <AuthCard
      title="Sign in to DevFlow"
      description="Track planned work next to what actually shipped."
      footerText="New here?"
      footerLinkText="Create an account"
      footerHref={withNext('/register', next)}
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <FormField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          error={fieldErrors.email}
        />
        <FormField
          id="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          error={fieldErrors.password}
        />
        {login.error && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(login.error)}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={login.isPending}>
          {login.isPending ? 'Signing inâ€¦' : 'Sign in'}
        </Button>
      </form>
    </AuthCard>
  );
}

export default function LoginPage() {
  // useSearchParams needs a Suspense boundary so the page can still be prerendered.
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
