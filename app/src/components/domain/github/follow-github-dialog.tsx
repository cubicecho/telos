import { useMutation, useQuery } from '@apollo/client';
import { useStore } from '@tanstack/react-form';
import { Link, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import type { GithubFieldsQuery } from '@/__generated__/graphql';
import { useAppForm } from '@/components/app-form';
import { DialogLayout } from '@/components/dialog-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { describeError } from '@/lib/errors';
import {
  FollowGithubProjectDocument,
  GithubConnectionDocument,
  GithubFieldsDocument,
  GithubProjectsDocument,
  ProjectsDocument,
} from '@/lib/graphql';

// Making a project that follows a GitHub project: which project, which of its single-select fields
// are the lanes, and which option is done. The server picks the same defaults when they are left out
// (server/src/github/follow.ts); they are filled in here so a person sees what they will get.

type Field = GithubFieldsQuery['githubFields'][number];

interface FollowValues {
  githubProjectId: string;
  fieldId: string;
  doneOptionId: string;
}

const BLANK: FollowValues = { githubProjectId: '', fieldId: '', doneOptionId: '' };

/**
 * The field a board's columns usually are: the one called Status, else the first.
 *
 * @param fields - The project's single-select fields.
 * @returns Its id, or '' with none.
 */
export function defaultFieldId(fields: readonly Field[]): string {
  return (fields.find((field) => field.name.toLowerCase() === 'status') ?? fields[0])?.id ?? '';
}

/**
 * The option that marks work done: the one called Done, else the last. Matches the server's default.
 *
 * @param field - The field the lanes come from.
 * @returns Its id, or '' with no field or no options.
 */
export function defaultDoneOptionId(field: Field | undefined): string {
  const options = field?.options ?? [];
  return (options.find((option) => option.name.toLowerCase() === 'done') ?? options.at(-1))?.id ?? '';
}

/**
 * Asks which GitHub project to follow, and makes a project of it: its lanes and todos come from
 * GitHub at once, and the page opens on it.
 */
export function FollowGithubDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const connectionQuery = useQuery(GithubConnectionDocument, { skip: !open });
  const connected = connectionQuery.data?.githubConnection != null;
  const projectsQuery = useQuery(GithubProjectsDocument, { skip: !open || !connected });
  const [follow] = useMutation(FollowGithubProjectDocument, { refetchQueries: [ProjectsDocument] });
  const [failure, setFailure] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: BLANK,
    onSubmit: async ({ value }) => {
      setFailure(null);
      try {
        const { data } = await follow({
          variables: {
            githubProjectId: value.githubProjectId,
            fieldId: value.fieldId,
            doneOptionId: value.doneOptionId === '' ? null : value.doneOptionId,
          },
        });
        const id = data?.followGithubProject.id;
        onOpenChange(false);
        if (id) router.push(`/projects/${id}`);
      } catch (cause) {
        setFailure(describeError(cause));
      }
    },
  });

  useEffect(() => {
    if (!open) return;
    form.reset(BLANK);
    setFailure(null);
  }, [open, form]);

  const githubProjectId = useStore(form.store, (state) => state.values.githubProjectId);
  const fieldId = useStore(form.store, (state) => state.values.fieldId);
  const fieldsQuery = useQuery(GithubFieldsDocument, {
    variables: { githubProjectId },
    skip: !open || githubProjectId === '',
  });
  const fields = fieldsQuery.data?.githubFields ?? [];
  const field = fields.find((row) => row.id === fieldId);

  // A new project, or its fields arriving, starts from the usual field and its done option.
  useEffect(() => {
    const loaded = fieldsQuery.data?.githubFields;
    if (!loaded) return;
    const first = defaultFieldId(loaded);
    form.setFieldValue('fieldId', first);
    form.setFieldValue('doneOptionId', defaultDoneOptionId(loaded.find((row) => row.id === first)));
  }, [fieldsQuery.data, form]);

  // One already followed is left out: a second project following it would only be refused.
  const githubProjects = projectsQuery.data?.githubProjects;
  const choices = (githubProjects ?? [])
    .filter((project) => project.followedBy == null)
    .map((project) => ({
      label: `${project.title} (${project.owner} #${project.number}${project.closed ? ', closed' : ''})`,
      value: project.id,
    }));
  const allFollowed = githubProjects !== undefined && githubProjects.length > 0 && choices.length === 0;
  const loadError = connectionQuery.error ?? projectsQuery.error ?? fieldsQuery.error;

  return (
    <form.AppForm>
      <DialogLayout
        open={open}
        onOpenChange={onOpenChange}
        title="Follow a GitHub project"
        description="Its columns become lanes and its items todos, kept in step every few minutes. For now its board changes on GitHub only."
        size="md"
        footerSlot={
          failure ? (
            <Text role="alert" className="text-negative text-sm">
              {failure}
            </Text>
          ) : null
        }
        footerActionsSlot={(close) => (
          <>
            <Button variant="outline" onPress={close} content="Cancel" />
            {connected ? <form.SubmitButton createLabel="Follow" loadingLabel="Following…" /> : null}
          </>
        )}
        contentSlot={
          <Form className="gap-4">
            {loadError ? (
              <Alert variant="destructive" title="Could not read GitHub" description={describeError(loadError)} />
            ) : null}
            {connectionQuery.data && !connected ? (
              <Alert
                variant="info"
                title="Connect GitHub first"
                description={
                  <>
                    Paste a token under GitHub in{' '}
                    <Link href="/settings" className="underline" onPress={() => onOpenChange(false)}>
                      Settings
                    </Link>
                    , then come back.
                  </>
                }
              />
            ) : null}
            {connected && githubProjects?.length === 0 ? (
              <Alert
                variant="info"
                title="No projects to follow"
                description="This token sees no GitHub projects of yours or your organizations'."
              />
            ) : null}
            {allFollowed ? (
              <Alert
                variant="info"
                title="Every project is followed"
                description="Each of these GitHub projects has a project here already."
              />
            ) : null}
            {connected && choices.length > 0 ? (
              <form.AppField
                name="githubProjectId"
                validators={{ onChange: ({ value }) => (value === '' ? 'Pick a project.' : undefined) }}
              >
                {(row) => (
                  <row.SelectField
                    label="GitHub project"
                    placeholder={projectsQuery.loading ? 'Loading…' : 'Pick one'}
                    options={choices}
                  />
                )}
              </form.AppField>
            ) : null}
            {fields.length > 0 ? (
              <>
                <form.AppField
                  name="fieldId"
                  listeners={{
                    onChange: ({ value }) =>
                      form.setFieldValue('doneOptionId', defaultDoneOptionId(fields.find((row) => row.id === value))),
                  }}
                >
                  {(row) => (
                    <row.SelectField
                      label="Lanes from"
                      description="A single-select field. Each of its options is a lane, and items with none go in No status."
                      options={fields.map((choice) => ({ label: choice.name, value: choice.id }))}
                    />
                  )}
                </form.AppField>
                <form.AppField name="doneOptionId">
                  {(row) => (
                    <row.SelectField
                      label="Done lane"
                      description="Items in it are done here."
                      options={(field?.options ?? []).map((option) => ({ label: option.name, value: option.id }))}
                    />
                  )}
                </form.AppField>
              </>
            ) : null}
            {githubProjectId !== '' && fieldsQuery.data && fields.length === 0 ? (
              <Alert
                variant="warning"
                title="Nothing to make lanes of"
                description="This project has no single-select field. Add one, such as Status, on GitHub."
              />
            ) : null}
          </Form>
        }
      />
    </form.AppForm>
  );
}
