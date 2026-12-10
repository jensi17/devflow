'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation } from '@tanstack/react-query';
import { registerSchema, toFieldErrors } from '@devflow/shared';
import { useAuth } from '@/components/auth/auth-provider';
import { AuthCard } from '@/components/auth/auth-card';
import { FormField } from '@/components/auth/form-field';
import { Button } from '@/components/ui/button';
import { ApiRequestError } from '@/lib/api';
import { describeAuthError } from '@/lib/auth-errors';
import { safeNextPath, withNext } from '@/lib/redirect';
import { registerRequest } from '@/lib/auth';

function RegisterForm() {
  const router = useRouter();
  const next = useSearchParams().get('next');
  const destination = safeNextPath(next);
  const { status, onSignedIn } = useAuth();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (status === 'authenticated') router.replace(destination);
  }, [status, router, destination]);

  const register = useMutation({
    mutationFn: registerRequest,
    onSuccess: (session) => {
      onSignedIn(session);
      router.replace(destination);
    },
    onError: (error) => {
      // The server re-validates everything; show its per-field messages under the inputs.
      if (error instanceof ApiRequestError && error.fields) setFieldErrors(error.fields);
    },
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
      footerHref={withNext('/login', next)}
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
        {register.error &&
          !(register.error instanceof ApiRequestError && register.error.fields) && (
            <p role="alert" className="text-destructive text-sm">
              {describeAuthError(register.error)}
            </p>
          )}
        <Button type="submit" className="w-full" disabled={register.isPending}>
          {register.isPending ? 'Creating accountâ€¦' : 'Create account'}
        </Button>
      </form>
    </AuthCard>
  );
}

export default function RegisterPage() {
  // useSearchParams needs a Suspense boundary so the page can still be prerendered.
  return (
    <Suspense>
      <RegisterForm />
    </Suspense>
  );
}
