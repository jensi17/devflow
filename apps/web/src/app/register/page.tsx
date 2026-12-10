'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { registerSchema, toFieldErrors, type RegisterInput } from '@devflow/shared';
import { AuthCard } from '@/components/auth/auth-card';
import { FormField } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { ApiRequestError, apiPost } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';

export default function RegisterPage() {
  const router = useRouter();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const register = useMutation({
    mutationFn: (input: RegisterInput) => apiPost<unknown>('/auth/register', input),
    // Session storage and the post-signup destination are implemented in Phase 2.
    onSuccess: () => router.push('/'),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = registerSchema.safeParse({
      name: form.get('name'),
      email: form.get('email'),
      password: form.get('password'),
    });
    if (!parsed.success) {
      setFieldErrors(toFieldErrors(parsed.error));
      return;
    }
    setFieldErrors({});
    register.mutate(parsed.data);
  }

  return (
    <AuthCard
      title="Create your account"
      description="Link every commit and pull request to the task it belongs to."
      footerText="Already have an account?"
      footerLinkText="Sign in"
      footerHref="/login"
    >
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <FormField id="name" label="Name" autoComplete="name" error={fieldErrors.name} />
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
          autoComplete="new-password"
          error={fieldErrors.password}
          hint="At least 10 characters with upper and lower case letters and a number."
        />
        {register.error instanceof ApiRequestError && (
          <p role="alert" className="text-destructive text-sm">
            {describeAuthError(register.error)}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthCard>
  );
}
