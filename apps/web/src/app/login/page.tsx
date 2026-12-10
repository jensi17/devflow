'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { loginSchema, toFieldErrors } from '@devflow/shared';
import { useAuth } from '@/components/auth/auth-provider';
import { AuthCard } from '@/components/auth/auth-card';
import { FormField } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { describeAuthError } from '@/lib/auth-errors';
import { loginRequest } from '@/lib/auth';

export default function LoginPage() {
  const router = useRouter();
  const { status, onSignedIn } = useAuth();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Already signed in (e.g. opened /login in a second tab): go straight to the app.
  useEffect(() => {
    if (status === 'authenticated') router.replace('/dashboard');
  }, [status, router]);

  const login = useMutation({
    mutationFn: loginRequest,
    onSuccess: (session) => {
      onSignedIn(session);
      router.replace('/dashboard');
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
      footerHref="/register"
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
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AuthCard>
  );
}
