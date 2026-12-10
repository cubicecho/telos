import { useMutation } from '@apollo/client';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { RefreshCw } from '@/components/ui/icons';
import { describeError } from '@/lib/errors';
import { formatAgo } from '@/lib/format';
import { SyncProjectDocument } from '@/lib/graphql';
import { GithubLink } from './github-link';

/** What a project says about the GitHub project it follows. All null for a project of telos's own. */
export interface GithubSource {
  id: string;
  githubProjectId: string | null;
  githubUrl: string | null;
  githubSyncedAt: string | null;
  githubSyncError: string | null;
}

/**
 * The strip under a followed project's header, in the AI bar's place: where its board comes from,
 * when it was last pulled, why the last pull failed if it did, and Sync now. Its board changes on
 * GitHub only for now, which this says too, as nothing on the board offers to change it.
 */
export function GithubSourceBar({ project }: { project: GithubSource }) {
  const [syncProject, { loading }] = useMutation(SyncProjectDocument);
  const [failure, setFailure] = useState<string | null>(null);

  async function sync() {
    setFailure(null);
    try {
      await syncProject({ variables: { id: project.id } });
    } catch (cause) {
      setFailure(describeError(cause));
    }
  }

  const problem = failure ?? project.githubSyncError;

  return (
    <View
      role="region"
      aria-label="Followed on GitHub"
      className="gap-1 border-foreground/10 border-b bg-secondary px-4 py-1.5"
    >
      <View className="flex-row flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <Text className="text-foreground/60 text-xs">
          Follows a project on GitHub, where its board changes.{' '}
          {project.githubSyncedAt ? `Synced ${formatAgo(project.githubSyncedAt)}.` : 'Not synced yet.'}
        </Text>
        <View className="flex-row items-center gap-3">
          {project.githubUrl ? (
            <GithubLink url={project.githubUrl}>
              <Text className="text-foreground text-xs underline">Open on GitHub</Text>
            </GithubLink>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            content="Sync now"
            loading={loading}
            iconSlot={<RefreshCw className="h-3.5 w-3.5" />}
            onPress={() => void sync()}
          />
        </View>
      </View>
      {problem ? (
        <Text className="text-negative text-xs" aria-live="polite">
          {problem}
        </Text>
      ) : null}
    </View>
  );
}
