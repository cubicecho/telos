import * as dbSchema from '@telos/db/schema';
import { eq } from 'drizzle-orm';
import { createClient, createUser, type TestClient, type TestDb } from './helpers.ts';

// A board wired for runs, for the runner's tests: a user with AI on and an AI
// config, a project with AI and auto-run on, and its first lane given a prompt
// and a success route to Done. Everything goes through the API a person would
// use, so the setup itself exercises the AI config and the generated prompt and
// lane writes.

export interface Board {
  userId: string;
  /** The board's person, signed in, on an instance with AI on. */
  person: TestClient;
  projectId: string;
  /** To do (with the prompt), In progress, Done. */
  lanes: Array<{ id: string; name: string; isDone: boolean }>;
  /** The first lane's prompt. */
  promptId: string;
  /** Adds a todo to the first lane. */
  addTodo: (title: string) => Promise<string>;
}

/** The runner, as the system principal. */
export function runnerClient(db: TestDb): TestClient {
  return createClient(db, null, { ai: true, actor: { kind: 'system', userId: null } });
}

/**
 * Builds a board with one lane that has a prompt.
 *
 * @param db The test database.
 * @param email The board owner's address.
 * @returns The board.
 */
export async function createBoard(db: TestDb, email: string): Promise<Board> {
  const userId = await createUser(db, email);
  await db.update(dbSchema.users).set({ aiEnabled: true }).where(eq(dbSchema.users.id, userId));
  const person = createClient(db, userId, { ai: true });
  const projectId = (await person.expectOk(`mutation { createProject(values: { name: "P" }) { id } }`)).createProject
    .id;
  await person.expectOk(`mutation ($id: ID!) { setProjectAiEnabled(projectId: $id, enabled: true) { id } }`, {
    id: projectId,
  });
  await person.expectOk(SET_AI_MODE, { id: projectId, mode: 'AUTO' });
  const lanes = (
    await person.expectOk(
      `query ($projectId: UUID!) {
        lanes(where: { projectId: { eq: $projectId } }, orderBy: { position: { direction: asc, priority: 1 } }) { id name isDone }
      }`,
      { projectId },
    )
  ).lanes;
  await person.expectOk(`mutation { setAiConfig(values: { baseUrl: "http://llm.test/v1", model: "tiny" }) { id } }`);
  await person.expectOk(`mutation { setAiConfigApiKey(apiKey: "sk-secret") { id } }`);
  const promptId = (
    await person.expectOk(`mutation { createPrompt(values: { name: "Worker", body: "Do the work." }) { id } }`)
  ).createPrompt.id;
  await setLane(person, lanes[0].id, { promptId, onSuccessLaneId: lanes[2].id });

  const addTodo = async (title: string) =>
    (
      await person.expectOk(
        `mutation ($projectId: UUID!, $title: String!) { createTodo(values: { projectId: $projectId, title: $title }) { id } }`,
        { projectId, title },
      )
    ).createTodo.id as string;

  return { userId, person, projectId, lanes, promptId, addTodo };
}

/**
 * Changes a lane's prompt and routes as its person.
 *
 * @param person The lane's owner.
 * @param id The lane.
 * @param set The columns to write.
 * @returns Nothing.
 */
export async function setLane(person: TestClient, id: string, set: Record<string, unknown>): Promise<void> {
  await person.expectOk(
    `mutation ($id: UUID!, $set: UpdateLaneInput!) { updateLane(set: $set, where: { id: { eq: $id } }) { id } }`,
    {
      id,
      set,
    },
  );
}

export const SET_AI_MODE = `mutation ($id: ID!, $mode: AiMode!) {
  setProjectAiMode(projectId: $id, mode: $mode) { id aiEnabled runMode }
}`;
export const QUEUE = `query { runnerQueue { todoId laneId projectId } }`;
export const CLAIM = `mutation ($todoId: ID!, $laneId: ID!) {
  claimRun(todoId: $todoId, laneId: $laneId) {
    runId todoId token leaseExpiresAt
    ai { config { baseUrl model apiKey maxToolIterations } prompt mcpServers }
    assignment { basePrompt projectName projectDescription projectPrompt laneName title brief acceptance report why notes reviews ruling artifacts { location action title } }
  }
}`;
export const HEARTBEAT = `mutation ($id: ID!, $events: [RunEventInput!], $prompt: RunPromptInput, $usage: RunUsageInput) {
  heartbeatRun(id: $id, events: $events, prompt: $prompt, usage: $usage)
}`;
export const FINISH = `mutation ($id: ID!, $result: RunResultInput!) {
  finishRun(id: $id, result: $result) { id status verdict output error totalTokens }
}`;
