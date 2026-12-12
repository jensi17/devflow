import { cn } from '@/lib/utils';

/** Three linked nodes: work moving left to right. Drawn in currentColor so it follows the text. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('size-6', className)}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <path d="M6.5 16.5 12 7.5l5.5 9" />
      <circle cx="6.5" cy="16.5" r="2.2" fill="var(--card)" />
      <circle cx="12" cy="7.5" r="2.2" fill="var(--card)" />
      <circle cx="17.5" cy="16.5" r="2.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn('flex items-center gap-2 text-[15px] font-semibold tracking-tight', className)}
    >
      <span className="bg-primary text-primary-foreground grid size-7 place-items-center rounded-lg shadow-xs">
        <LogoMark className="size-4.5" />
      </span>
      DevFlow
    </span>
  );
}
