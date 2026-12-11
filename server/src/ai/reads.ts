import { sql } from 'drizzle-orm';
import { extendSchema, type GraphQLSchema, parse } from 'graphql';
import type { QueryResolvers } from '../../__generated__/resolvers.ts';
import { attachResolvers } from '../graphql/attach-resolvers.ts';
import { resultRows } from '../todos/blocking.ts';
import { NO_MODEL, SPEND_SUMS, type SpendRow, spendLine } from './account-activity.ts';
import { requireAi } from './gate.ts';

// What the AI side reads of spend, which the generated lists cannot give it:
// `accountSpend` is a person's and covers every project they own, and this is
// the same sum over the projects AI may see.
//
// Applied only when the instance has AI on.

// biome-ignore lint/suspicious/noExplicitAny: drizzle-orm 1.0 table/column type compat
type AnyRow = any;

const AI_READS_SDL = parse(`
  "What the runs in projects open to AI spent since a moment."
  type AiSpend {
    since: DateTime!
    total: SpendLine!
    "Each such project with a run in the window, the most spent first."
    byProject: [SpendLine!]!
    "Each model with a run in the window, the most spent first."
    byModel: [SpendLine!]!
  }

  extend type Query {
    "What runs spent since a moment, in the projects that have AI on, by project and by model."
    aiSpend(since: DateTime!): AiSpend!
  }
`);

/**
 * Adds `aiSpend` to the schema.
 *
 * @param schema - The schema so far.
 * @returns The schema with the AI side's reads.
 */
export function applyAiReadsExtension(schema: GraphQLSchema): GraphQLSchema {
  const extendedSchema = extendSchema(schema, AI_READS_SDL);
  const queries: QueryResolvers = {};

  queries.aiSpend = async (_parent, args, context) => {
    const userId = await requireAi(context);
    const db = context.db as AnyRow;
    const since = new Date(args.since);
    const window = sql`r.user_id = ${userId} AND p.ai_enabled AND r.started_at >= ${since.toISOString()}::timestamptz`;
    const runs = sql`runs r JOIN projects p ON p.id = r.project_id`;

    const [total] = resultRows<SpendRow>(
      await db.execute(sql`SELECT NULL AS id, NULL AS name, ${SPEND_SUMS} FROM ${runs} WHERE ${window}`),
    );
    const byProject = resultRows<SpendRow>(
      await db.execute(sql`
        SELECT p.id, p.name, ${SPEND_SUMS}
        FROM ${runs}
        WHERE ${window}
        GROUP BY p.id, p.name
        ORDER BY total_tokens DESC, runs DESC, p.name
      `),
    );
    const byModel = resultRows<SpendRow>(
      await db.execute(sql`
        SELECT NULL AS id, r.model AS name, ${SPEND_SUMS}
        FROM ${runs}
        WHERE ${window}
        GROUP BY r.model
        ORDER BY total_tokens DESC, runs DESC, r.model
      `),
    );
    return {
      since,
      total: spendLine(total, 'Every project with AI on'),
      byProject: byProject.map((row) => spendLine(row, 'A project')),
      byModel: byModel.map((row) => spendLine(row, NO_MODEL)),
    };
  };

  return attachResolvers(extendedSchema, { Query: queries });
}
