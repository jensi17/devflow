'use client';

import type { ReactNode } from 'react';
import Image from 'next/image';
import { motion } from 'framer-motion';
import { cn } from '@/lib/utils';

/** Page width. The default column is narrow and centred; `wide` is for the board. */
export function Page({
  children,
  wide,
  className,
}: {
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('mx-auto w-full px-2', wide ? 'max-w-none' : 'max-w-[760px]', className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  leading,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4 px-1">
      <div className="flex min-w-0 items-center gap-4">
        {leading}
        <div className="min-w-0">
          <h1 className="text-[34px] leading-[1.08] font-bold tracking-[-0.035em] sm:text-[40px]">
            {title}
          </h1>
          {description && <p className="text-muted-foreground mt-2 text-[15px]">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

/**
 * A frosted panel with a title. `art` places one of the soft 3D icons half-behind the content,
 * as in the design. The panel eases in once when it appears.
 */
export function Section({
  title,
  description,
  action,
  children,
  className,
  art,
  artClassName,
  delay = 0,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  art?: string;
  artClassName?: string;
  delay?: number;
}) {
  return (
    <motion.section
      className={cn('glass relative overflow-hidden rounded-[28px] p-7', className)}
      aria-label={typeof title === 'string' ? title : undefined}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay }}
    >
      {art && (
        <Image
          src={art}
          alt=""
          aria-hidden="true"
          width={176}
          height={176}
          className={cn('pointer-events-none absolute -z-10 select-none', artClassName)}
        />
      )}
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[19px] font-semibold tracking-[-0.015em]">{title}</h2>
          {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </motion.section>
  );
}
