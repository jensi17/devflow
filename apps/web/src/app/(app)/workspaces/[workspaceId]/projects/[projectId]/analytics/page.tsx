'use client';

import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ProjectTabs } from '@/components/projects/project-tabs';
import { Page, PageHeader, Section } from '@/components/shell/page';
import { analyticsKey, getProjectAnalytics } from '@/lib/analytics';
import { describeAuthError } from '@/lib/auth-errors';
import { COLUMN_LABEL } from '@/lib/board';

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-card rounded-2xl p-4 ring-1 ring-black/[0.06]">
      <div className="text-muted-foreground text-[13px]">{label}</div>
      <div className="mt-1 text-[28px] leading-none font-semibold tracking-[-0.02em] tabular-nums">
        {value}
      </div>
      {hint && <div className="text-muted-foreground text-xs">{hint}</div>}
    </div>
  );
}

/** A plain CSS bar: no chart library needed for counts. The number is always printed too. */
function Bar({ label, value, max }: { label: string; value: number; max: number }) {
  const width = max > 0 ? Math.max(value > 0 ? 4 : 0, (value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground w-24 shrink-0">{label}</span>
      <div className="h-2 flex-1 rounded-full bg-black/[0.06]">
        <div
          className="bg-primary h-2 rounded-full transition-[width] duration-500"
          style={{ width: `${width}%` }}
        />
      </div>
      <span className="w-8 text-right tabular-nums">{value}</span>
    </div>
  );
}

const days = (n: number | null) => (n === null ? '–' : `${n} d`);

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
    <Page className="max-w-4xl space-y-6">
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Open tasks" value={String(a.tasks.total - a.tasks.byStatus.DONE)} />
            <Stat label="Overdue" value={String(a.tasks.overdue)} />
            <Stat label="Unassigned" value={String(a.tasks.unassigned)} />
            <Stat
              label="Lead time (30 d)"
              value={days(a.leadTime.averageDays)}
              hint={`median ${days(a.leadTime.medianDays)}, ${a.leadTime.completedCount} done`}
            />
          </div>

          <Section title="Tasks by status">
            <div className="space-y-3">
              {statuses.map((s) => (
                <Bar key={s} label={COLUMN_LABEL[s]} value={a.tasks.byStatus[s]} max={maxStatus} />
              ))}
            </div>
          </Section>

          <Section title="Finished per week">
            <div className="space-y-3">
              {a.throughput.map((w) => (
                <Bar key={w.weekStart} label={w.weekStart} value={w.completed} max={maxWeek} />
              ))}
            </div>
          </Section>

          <Section title="GitHub">
            <div>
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
            </div>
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
