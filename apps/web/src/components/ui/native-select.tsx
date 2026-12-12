import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A plain <select>: accessible and keyboard-friendly by default, styled to match the inputs. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'border-input bg-card h-9 rounded-[10px] border px-2.5 text-sm shadow-xs outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
