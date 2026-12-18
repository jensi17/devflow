'use client';

import { Suspense } from 'react';
import Image from 'next/image';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { ProjectTabs } from '@/components/projects/project-tabs';
import { Page, PageHeader, Section } from '@/components/shell/page';
import { analyticsKey, getProjectAnalytics } from '@/lib/analytics';
import { describeAuthError } from '@/lib/auth-errors';
import { COLUMN_LABEL } from '@/lib/board';

const EASE = [0.22, 1, 0.36, 1] as const;

/** Bar colours per column, matching the dots on the board. */
const STATUS_FILL = {
  BACKLOG: '#c4c4cc',
  TODO: '#8cc8ff',
  IN_PROGRESS: '#0a6cdf',
  IN_REVIEW: '#b98cf0',
  DONE: '#5fd08f',
} as const;

function Kpi({
  label,
  value,
  note,
  icon,
  glow,
  index,
}: {
  label: string;
  value: string;
  note: string;
  icon: string;
  glow: string;
  index: number;
}) {
  return (
    <motion.div
      className="glass relative flex h-[150px] flex-col justify-between overflow-hidden rounded-3xl p-5"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: EASE, delay: 0.06 * index }}
    >
      <div
        aria-hidden="true"
        className="absolute -right-10 -bottom-[50px] size-[150px] rounded-full opacity-90 blur-[30px]"
        style={{ background: glow }}
      />
      <Image
        src={icon}
        alt=""
        aria-hidden="true"
        width={132}
        height={132}
        className="pointer-events-none absolute -top-[22px] -right-[30px] size-[132px]"
      />
      <span className="relative text-sm font-medium text-[#3a3a44]">{label}</span>
      <div className="relative flex flex-col gap-0.5">
        <span className="text-[44px] leading-none font-semibold tracking-[-0.04em] tabular-nums">
          {value}
        </span>
        <span className="text-muted-foreground text-xs">{note}</span>
      </div>
    </motion.div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl bg-white/70 p-4">
      <div className="text-muted-foreground text-[13px]">{label}</div>
      <div className="mt-1 text-[28px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
        {value}
      </div>
      {hint && <div className="text-muted-foreground mt-1 text-xs">{hint}</div>}
    </div>
  );
}

/** A plain CSS bar: no chart library needed for counts. The number is always printed too. */
function StatusBar({
  label,
  value,
  max,
  fill,
}: {
  label: string;
  value: number;
  max: number;
  fill: string;
}) {
  const width = max > 0 ? Math.max(value > 0 ? 4 : 0, (value / max) * 100) : 0;
  return (
    <div className="grid grid-cols-[110px_minmax(0,1fr)_28px] items-center gap-4">
      <span className="text-sm text-[#3a3a44]">{label}</span>
      <div className="h-3 overflow-hidden rounded-full bg-black/5">
        <motion.div
          className="h-full rounded-full"
          style={{ background: fill }}
          initial={{ width: 0 }}
          animate={{ width: `${width}%` }}
          transition={{ duration: 0.7, ease: EASE, delay: 0.15 }}
        />
      </div>
      <span className="text-right text-sm font-semibold tabular-nums">{value}</span>
    </div>
  );
}

const days = (n: number | null) => (n === null ? '–' : `${n} d`);
const weekLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function AnalyticsContent({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const query = useQuery({
    queryKey: analyticsKey(workspaceId, projectId),
    queryFn: () => getProjectAnalytics(workspaceId, projectId),
    retry: false,
  });
  const a = query.data?.analytics;
  const statuses = a ? (Object.keys(a.tasks.byStatus) as (keyof typeof a.tasks.byStatus)[]) : [];
  const maxStatus = a ? Math.max(...Object.values(a.tasks.byStatus)) : 0;
  const maxWeek = a ? Math.max(...a.throughput.map((w) => w.completed)) : 0;

  return (
    <Page className="max-w-[1000px] space-y-5 pt-1">
      <PageHeader
        title="Analytics"
        description={
          a
            ? `Updated ${new Date(a.generatedAt).toLocaleTimeString()}. Refreshes at most once a minute.`
            : undefined
        }
        actions={<ProjectTabs workspaceId={workspaceId} projectId={projectId} />}
      />

      {query.isLoading && <p className="text-muted-foreground text-sm">Loading…</p>}
      {query.error && (
        <p role="alert" className="text-destructive text-sm">
          {describeAuthError(query.error)}
        </p>
      )}

      {a && (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
            <Kpi
              index={0}
              label="Open tasks"
              value={String(a.tasks.total - a.tasks.byStatus.DONE)}
              note="Across all columns but Done"
              icon="/art/boards.png"
              glow="#bfe0ff"
            />
            <Kpi
              index={1}
              label="Overdue"
              value={String(a.tasks.overdue)}
              note="Past their due date"
              icon="/art/clock.png"
              glow="#ffc7a8"
            />
            <Kpi
              index={2}
              label="Unassigned"
              value={String(a.tasks.unassigned)}
              note="Waiting for an owner"
              icon="/art/person.png"
              glow="#e0d6ff"
            />
            <Kpi
              index={3}
              label="Lead time (30 d)"
              value={days(a.leadTime.averageDays)}
              note={`Median ${days(a.leadTime.medianDays)}, ${a.leadTime.completedCount} done`}
              icon="/art/timer.png"
              glow="#c4f2d4"
            />
          </div>

          <Section title="Tasks by status" delay={0.2}>
            <div className="space-y-[18px]">
              {statuses.map((s) => (
                <StatusBar
                  key={s}
                  label={COLUMN_LABEL[s]}
                  value={a.tasks.byStatus[s]}
                  max={maxStatus}
                  fill={STATUS_FILL[s]}
                />
              ))}
            </div>
          </Section>

          <Section
            title="Finished per week"
            delay={0.28}
            action={
              <span className="text-muted-foreground text-[13px]">
                Last {a.throughput.length} weeks
              </span>
            }
          >
            <div
              className="relative grid h-[180px] items-end gap-3 border-b border-black/[0.08]"
              style={{ gridTemplateColumns: `repeat(${a.throughput.length}, minmax(0, 1fr))` }}
            >
              {a.throughput.map((w, i) => {
                const h = maxWeek > 0 ? Math.max(4, (w.completed / maxWeek) * 130) : 4;
                return (
                  <div key={w.weekStart} className="flex flex-col items-center gap-2">
                    <span className="text-xs text-[#6b6b76] tabular-nums">{w.completed}</span>
                    <motion.div
                      className="w-full max-w-11 rounded-t"
                      style={{
                        background: w.completed > 0 ? '#0a6cdf' : 'rgba(10,108,223,.25)',
                      }}
                      initial={{ height: 4 }}
                      animate={{ height: h }}
                      transition={{ duration: 0.6, ease: EASE, delay: 0.3 + i * 0.04 }}
                    />
                  </div>
                );
              })}
              {maxWeek === 0 && (
                <p className="pointer-events-none absolute inset-x-0 top-0 bottom-10 m-0 flex items-center justify-center text-[15px] text-[#5f5f6b]">
                  No tasks finished yet. Completed work will stack up here.
                </p>
              )}
            </div>
            <div
              className="mt-3 grid gap-3"
              style={{ gridTemplateColumns: `repeat(${a.throughput.length}, minmax(0, 1fr))` }}
            >
              {a.throughput.map((w) => (
                <span key={w.weekStart} className="text-center text-xs text-[#6b6b76]">
                  {weekLabel(w.weekStart)}
                </span>
              ))}
            </div>
          </Section>

          <Section title="GitHub" delay={0.36}>
            {!a.pullRequests || !a.ci ? (
              <p className="text-muted-foreground text-sm">
                No repository connected. Link one in project settings to see pull request and CI
                numbers.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Open PRs" value={String(a.pullRequests.open)} />
                <Stat
                  label="Merged (30 d)"
                  value={String(a.pullRequests.mergedLast30Days)}
                  hint={`${a.pullRequests.changesRequested} need changes`}
                />
                <Stat
                  label="CI pass rate (30 d)"
                  value={a.ci.passRate === null ? '–' : `${Math.round(a.ci.passRate * 100)}%`}
                  hint={`${a.ci.runsLast30Days} runs`}
                />
                <Stat
                  label="Average CI time"
                  value={a.ci.averageMinutes === null ? '–' : `${a.ci.averageMinutes} min`}
                  hint={
                    a.ci.lastRun
                      ? `last: ${a.ci.lastRun.conclusion ?? a.ci.lastRun.status}`
                      : 'no runs yet'
                  }
                />
              </div>
            )}
          </Section>
        </>
      )}
    </Page>
  );
}

function AnalyticsRoute() {
  const { workspaceId, projectId } = useParams<{ workspaceId: string; projectId: string }>();
  return <AnalyticsContent workspaceId={workspaceId} projectId={projectId} />;
}

export default function AnalyticsPage() {
  return (
    <Suspense>
      <AnalyticsRoute />
    </Suspense>
  );
}
