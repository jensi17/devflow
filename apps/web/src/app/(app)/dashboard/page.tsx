'use client';

import { useQuery } from '@tanstack/react-query';
import type { UserDto } from '@devflow/shared';
import { GitHubConnection } from '@/components/github/github-connection';
import { Page, PageHeader } from '@/components/shell/page';
import { WorkspaceList } from '@/components/workspaces/workspace-list';
import { apiRequest } from '@/lib/api';

export default function DashboardPage() {
  // A real authenticated call: sends the access token and refreshes it transparently if expired.
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => apiRequest<{ user: UserDto }>('/auth/me', { auth: true }),
  });
  const firstName = me.data?.user.name.split(' ')[0];

  return (
    <Page className="space-y-6">
      <PageHeader
        title={firstName ? `Welcome back, ${firstName}` : 'Welcome back'}
        description="Open a workspace to see its projects and boards."
      />
      <WorkspaceList />
      <GitHubConnection />
    </Page>
  );
}
