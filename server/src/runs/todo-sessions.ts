import type { DB } from '@telos/db';
import * as dbSchema from '@telos/db/schema';

/**
 * Records that a todo is being worked, which is the session its runs' MCP hooks file things under. The
 * record is what a deleted todo's `sessionDelete` is owed from (runs/session-deletes.ts).
 *
 * @param tx - The transaction the run is claimed in.
 * @param todo - The todo being claimed.
 * @returns Whether no run had worked the todo before: the session opens now.
 */
export async function openSession(tx: DB, todo: Pick<dbSchema.Todo, 'id' | 'userId'>): Promise<boolean> {
  const opened = await tx
    .insert(dbSchema.todoSessions)
    .values({ userId: todo.userId, todoId: todo.id })
    .onConflictDoNothing({ target: dbSchema.todoSessions.todoId })
    .returning({ id: dbSchema.todoSessions.id });
  return opened.length > 0;
}
