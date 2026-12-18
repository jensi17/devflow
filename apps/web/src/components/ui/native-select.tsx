import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

/** A plain <select>: accessible and keyboard-friendly by default, styled to match the inputs. */
export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'border-input bg-white/85 h-10 rounded-[14px] border px-3 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-4 focus-visible:ring-ring/15 disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
