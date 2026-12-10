'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { loginSchema, toFieldErrors, type LoginInput } from '@devflow/shared';
import { AuthCard } from '@/components/auth/auth-card';
import { FormField } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { ApiRequestError, apiPost } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';

export default function LoginPage() {
  const router = useRouter();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const login = useMutation({
    mutationFn: (input: LoginInput) => apiPost<unknown>('/auth/login', input),
    // Session storage and the post-login destination are implemented in Phase 2.
    onSuccess: () => router.push('/'),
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
        {login.error instanceof ApiRequestError && (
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
