import * as dbSchema from '@telos/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { MutationResolvers } from '../../__generated__/resolvers.ts';
import { requireAi } from '../ai/gate.ts';
import { requireText } from '../ai/requests.ts';
import type { Context } from '../core/context.ts';
import { badInput, forbidden } from '../core/errors.ts';
import { loadAiTodo } from '../core/owned.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';

// Recording an artifact on a todo through the door. Two callers use it, and the
// row says which:
//
// - A run, through `telos__record_artifact`: the agent's word for something it
//   made, `declared` and tied to the run. Telos only sees the calls its runner
//   executes, so the word is kept either way. When the run finishes, a
//   declaration whose location one of the run's own calls was seen writing is
//   folded into that observed row (`foldDeclared`), and the rest stay claims.
// - An MCP client holding an API key, for work done outside any run: the client
//   says where the thing is and the board takes its word. These rows carry
//   their own source, `client`, and are signed as the key, the way a note is.
//
// Applied only when the instance has AI on.

// biome-ignore lint/suspicious/noExplicitAny: drizzle-orm 1.0 table/column type compat
type AnyDb = any;

/** What a caller records: the location and what it says of it. */
interface Recorded {
  location: string;
  title: string;
  mediaType: string | null;
  sizeBytes: number | null;
}

/** A run's artifact as `finishRun` is about to insert it. */
interface RunArtifactRow {
  location: string;
  source: dbSchema.ArtifactSource;
  title: string | null;
  description: string | null;
  mediaType: string | null;
}

const ARTIFACTS_SDL = parse(`
  extend type Mutation {
    """
    Records something made for a todo: where it is and what to call it. The
    board keeps the location, never a copy. From a run, it is the agent's word,
    kept with the run and checked against what the run was seen writing when it
    finishes; from anyone else, it is signed as the caller and listed as a
    client's word, which nothing checked. Recording the same location on the
    same todo again updates what was recorded.
    """
    recordArtifact(todoId: ID!, location: String!, label: String!, mediaType: String, sizeBytes: Int): Artifact!
  }
`);

/** The most of a location kept: a long URL, not a document. */
const MAX_LOCATION = 2000;
const MAX_LABEL = 200;
const MAX_MEDIA_TYPE = 200;
/** The scheme the runner files a run's notes under. Not a client's to claim. */
export const NOTE_LOCATION = 'telos:note/';

/**
 * A location as it is compared: no scheme, no leading or trailing slashes. It
 * mirrors agent-core's `bareLocation` (exported from 8.0), which this will
 * import once the runner is on it.
 *
 * @param location The path or URI.
 * @returns The bare form, so `/work/a.md`, `work/a.md` and `file:///work/a.md` compare equal.
 */
export function bareLocation(location: string): string {
  return location
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/^\/+|\/+$/g, '');
}

/**
 * `value` trimmed, or BAD_USER_INPUT when it is empty or longer than `limit`.
 *
 * @param value - What the caller sent.
 * @param field - The argument's name, for the message.
 * @param limit - The most characters kept.
 * @returns The trimmed text.
 */
function requireShortText(value: string, field: string, limit: number): string {
  const text = requireText(value, field);
  if (text.length > limit) {
    throw badInput(`${field} is ${text.length} characters. Keep it to ${limit}.`);
  }
  return text;
}

/**
 * Records a run's word for something it made: `declared`, tied to the run and
 * signed as its agent. The same location said again in the same run, bare,
 * updates the row rather than listing it twice.
 *
 * @param context The request, an `agent` actor's.
 * @param userId The owner.
 * @param todo The todo, which the run's reach has already allowed.
 * @param runId The run.
 * @param recorded What it said.
 * @returns The row.
 */
async function declare(
  context: Context,
  userId: string,
  todo: dbSchema.Todo,
  runId: string,
  recorded: Recorded,
): Promise<dbSchema.Artifact> {
  const declared: dbSchema.ArtifactSource = 'declared';
  return context.db.transaction(async (tx: AnyDb) => {
    const rows: { id: string; location: string }[] = await tx
      .select({ id: dbSchema.artifacts.id, location: dbSchema.artifacts.location })
      .from(dbSchema.artifacts)
      .where(
        and(
          eq(dbSchema.artifacts.todoId, todo.id),
          eq(dbSchema.artifacts.runId, runId),
          eq(dbSchema.artifacts.source, declared),
        ),
      )
      .for('update');
    const wanted = bareLocation(recorded.location);
    const existing = rows.find((row) => bareLocation(row.location) === wanted);
    if (existing) {
      const [updated] = await tx
        .update(dbSchema.artifacts)
        .set({ ...recorded, action: 'updated' })
        .where(eq(dbSchema.artifacts.id, existing.id))
        .returning();
      return updated;
    }
    const [inserted] = await tx
      .insert(dbSchema.artifacts)
      .values({
        userId,
        projectId: todo.projectId,
        todoId: todo.id,
        runId,
        source: declared,
        actorKind: 'agent',
        ...recorded,
      })
      .returning();
    return inserted;
  });
}

/**
 * Folds a run's declarations into what it was seen making. A `declared` row of
 * the run whose location, bare, is one a reported `detected` row has gives
 * that row its title, description and media type, and is removed: the file is
 * listed once, as observed, under the agent's words. The declarations left are
 * claims nothing in the run was seen making.
 *
 * @param tx The finish's transaction.
 * @param runId The run.
 * @param reported The rows the run reported, about to be inserted. Written to.
 * @returns Nothing.
 */
export async function foldDeclared(tx: AnyDb, runId: string, reported: RunArtifactRow[]): Promise<void> {
  const declarations: (RunArtifactRow & { id: string })[] = await tx
    .select({
      id: dbSchema.artifacts.id,
      location: dbSchema.artifacts.location,
      source: dbSchema.artifacts.source,
      title: dbSchema.artifacts.title,
      description: dbSchema.artifacts.description,
      mediaType: dbSchema.artifacts.mediaType,
    })
    .from(dbSchema.artifacts)
    .where(and(eq(dbSchema.artifacts.runId, runId), eq(dbSchema.artifacts.source, 'declared')));
  const folded: string[] = [];
  for (const declaration of declarations) {
    const wanted = bareLocation(declaration.location);
    const observed = reported.find((row) => row.source === 'detected' && bareLocation(row.location) === wanted);
    if (observed === undefined) {
      continue;
    }
    observed.title = declaration.title ?? observed.title;
    observed.description = declaration.description ?? observed.description;
    observed.mediaType = declaration.mediaType ?? observed.mediaType;
    folded.push(declaration.id);
  }
  if (folded.length > 0) {
    await tx.delete(dbSchema.artifacts).where(inArray(dbSchema.artifacts.id, folded));
  }
}

export function applyArtifactsExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(schema, ARTIFACTS_SDL);
  const mutations: MutationResolvers = {};

  mutations.recordArtifact = async (_parent, args, context) => {
    const userId = await requireAi(context);
    const { actor } = context;
    const todo = await loadAiTodo(context, args.todoId);
    const location = requireShortText(args.location, 'location', MAX_LOCATION);
    if (location.startsWith(NOTE_LOCATION)) {
      throw badInput(`A location under ${NOTE_LOCATION} is a note on the todo. Use add_todo_note to leave one.`);
    }
    const label = requireShortText(args.label, 'label', MAX_LABEL);
    const mediaType = args.mediaType?.trim() ? requireShortText(args.mediaType, 'mediaType', MAX_MEDIA_TYPE) : null;
    const sizeBytes = args.sizeBytes ?? null;
    if (sizeBytes !== null && sizeBytes < 0) {
      throw badInput('sizeBytes cannot be negative. Leave it out when the size is not known.');
    }
    const said = { location, title: label, mediaType, sizeBytes };
    if (actor.kind === 'agent') {
      if (actor.runId === undefined) {
        throw forbidden('Only a run records an artifact as an agent.');
      }
      return declare(context, userId, todo, actor.runId, said);
    }
    const signer = {
      actorKind: actor.kind === 'apiKey' ? ('apiKey' as const) : ('user' as const),
      actorKeyId: actor.keyId ?? null,
    };

    return context.db.transaction(async (tx) => {
      // Said twice, it is one artifact: a client that retries does not list
      // the same file again.
      const [existing] = await tx
        .select({ id: dbSchema.artifacts.id })
        .from(dbSchema.artifacts)
        .where(
          and(
            eq(dbSchema.artifacts.todoId, todo.id),
            eq(dbSchema.artifacts.location, location),
            eq(dbSchema.artifacts.source, dbSchema.CLIENT_ARTIFACT_SOURCE),
          ),
        )
        .for('update');
      if (existing) {
        const [updated] = await tx
          .update(dbSchema.artifacts)
          .set({ title: label, mediaType, sizeBytes, action: 'updated', ...signer })
          .where(eq(dbSchema.artifacts.id, existing.id))
          .returning();
        return updated;
      }
      const [recorded] = await tx
        .insert(dbSchema.artifacts)
        .values({
          userId,
          projectId: todo.projectId,
          todoId: todo.id,
          location,
          source: dbSchema.CLIENT_ARTIFACT_SOURCE,
          title: label,
          mediaType,
          sizeBytes,
          ...signer,
        })
        .returning();
      return recorded;
    });
  };

  return attachResolvers(extendedSchema, { Mutation: mutations });
}
