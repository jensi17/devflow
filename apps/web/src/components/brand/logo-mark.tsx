import Image from 'next/image';
import { cn } from '@/lib/utils';

/** The DevFlow mark: a stack of layers carrying code, linked to tasks, people, dates and insight. */
export function LogoMark({ className, priority }: { className?: string; priority?: boolean }) {
  return (
    <Image
      src="/logo.webp"
      alt=""
      aria-hidden="true"
      width={256}
      height={256}
      priority={priority}
      className={cn('size-8 object-contain', className)}
    />
  );
}

export function Wordmark({ className, large }: { className?: string; large?: boolean }) {
  return (
    <span
      className={cn(
        'flex items-center gap-2 font-semibold tracking-[-0.02em]',
        large ? 'text-xl' : 'text-[17px]',
        className,
      )}
    >
      <LogoMark priority className={large ? 'size-10' : 'size-8'} />
      DevFlow
    </span>
  );
}
