import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { MutationResolvers, QueryResolvers } from '../../__generated__/resolvers.ts';
import { requireAi } from '../ai/gate.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { DEFAULT_BASE_PROMPT } from './prompts.ts';

// The account's base prompt (`users.basePrompt`): the top of every run's system prompt, before the
// project's layers and the lane's prompt, which is appended to it (`assignmentFor` in runs/resolvers.ts,
// `systemPromptFor` in the runner). Null is the built-in default, so the default can improve under an
// account that never changed it, and "Reset to default" in the app is writing null.
//
// A person's only, as prompts are: they are instructions, and a run that could rewrite them could widen
// its own job. `users` takes no generated writes (tenancy.ts), so this is the one way in.
//
// Applied only when the server offers AI.

const BASE_PROMPT_SDL = parse(`
  extend type Query {
    "The base prompt every run is told first while an account has written none of its own (User.basePrompt null)."
    defaultBasePrompt: String!
  }

  extend type Mutation {
    "Replaces the base prompt: what every run is told first, before its lane's prompt. Null or blank resets it to the default."
    setBasePrompt(prompt: String): User!
  }
`);

/**
 * The base prompt a run is told: the account's own, or the default.
 *
 * @param own - The account's `basePrompt`.
 * @returns The base prompt.
 */
export function basePromptOf(own: string | null | undefined): string {
  return own?.trim() ? own : DEFAULT_BASE_PROMPT;
}

export function applyBasePromptExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(schema, BASE_PROMPT_SDL);
  const queries: QueryResolvers = {};
  const mutations: MutationResolvers = {};

  queries.defaultBasePrompt = async (_parent, _args, context) => {
    await requireAi(context);
    return DEFAULT_BASE_PROMPT;
  };

  mutations.setBasePrompt = async (_parent, args, context) => {
    const userId = await requireAi(context);
    // The default is stored as null, not copied, so saving it unchanged is a reset too.
    const text = args.prompt?.trim();
    const own = text && text !== DEFAULT_BASE_PROMPT.trim() ? text : null;
    const [user] = await context.db
      .update(dbSchema.users)
      .set({ basePrompt: own, updatedAt: new Date() })
      .where(eq(dbSchema.users.id, userId))
      .returning();
    return user;
  };

  return attachResolvers(extendedSchema, { Query: queries, Mutation: mutations });
}
