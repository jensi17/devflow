import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A plain <select>: accessible and keyboard-friendly by default, styled to match the inputs. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'border-input bg-background h-9 rounded-md border px-2 text-sm disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
