import type { McpServer } from '@cubicecho/mcp-host';
import { z } from 'zod';

// The prompts offered beside the MCP door's tools (mcp/endpoint.ts).
//
// A tool's description has room to say what it does, not how the board works:
// that a lane's agent works each todo that arrives in it, that a request is a
// todo, that the agents do the work and a client steers it. A prompt does have
// that room. It is fetched deliberately, once, so it is the one place a client
// can be given the model rather than the schema.
//
// `telos_guide` is that orientation, and takes no arguments. The other three are
// jobs of work, written as instructions to the agent that fetched them, naming
// the tools in the order they are used, because the order is the hard part to
// guess from a tool listing.
//
// Arguments are strings, as MCP prompt arguments always are, and are pasted
// into the text. Nothing here runs anything, so there is nothing to escape.

const project = z.string().describe('The project, by name or id. Resolve it with the `projects` tool.');

const GUIDE = `You are handing work to a Telos board through its MCP tools. Read this before
the first call. The tools say what each one does; this says how the board works.

## What is here

- **Project**: a board, and a body of work. Its \`description\` is shown to every agent
  working on it. You only see projects whose owner has switched AI on for them.
- **Lane**: a column, in board order. A lane may have an agent: the agent works each
  todo that arrives there, and the lane says where the todo goes when that run succeeds
  (its success route) or fails (its failure route). A lane without an agent is a resting place, for a person to act
  on. One lane per project may be the done lane: a todo that reaches it is complete.
- **Todo**: the unit of work. A *request* is simply a todo you submitted: its \`brief\`
  and \`acceptance\` are all the first agent gets about the work.
- **Thread**: notes on a todo. \`report\` is what an agent made of it, \`verdict\` is a
  reviewer's PASS or FAIL and why, \`note\` is anything a person or you added. Every one
  is handed to the next agent that works the todo.
- **History**: each move, edit, completion and reopening, with who did it and why.
- **What an agent is told**: the account's agent instructions, then the project's
  description and prompt, then the agent's own prompt (Planner, Reviewer, Worker or one
  the owner wrote). The owner writes the instructions, the project prompt and the
  agents' prompts; they are not yours to change, and you do not see them. The todo and
  its thread come after, as the agent's assignment.

## What a run does

An agent's instructions say what it does with a todo. Every run ends the same way: a
reply that starts with FAIL fails, and anything else passes. The todo then follows the
lane's success or failure route, if it has one. A run may also propose new todos; they
land where the project's new todos do, and the todo it was working is done when they all are. A lane
gives up on a todo after a few failed attempts, until a person touches it or someone
retries it.

A todo is *blocked* while another it depends on is unfinished: agents skip it until
then. That is queued, not stuck.

## What you can do, and what you cannot

You can read the board and what happened on it: \`projects\`, \`lanes\`, \`todos\`,
\`request\`, \`todo_notes\`, \`todo_history\`, \`blockers\`, \`runs\`, \`run_events\`,
\`artifacts\`, \`agents\`, \`spend\` and \`board_templates\`. To keep a
copy of the board in step, read \`changes\` from the cursor it handed you last time.

You can work it too. Make projects and change their name or description
(\`create_project\`, \`update_project\`).
Hand work over (\`submit_request\`, or \`create_todo\` for a lane you choose), and
change what a todo says (\`update_todo\`). Move a todo (\`move_todo\`; into the done lane completes it), make it
wait on others (\`set_todo_dependencies\`), send it round its lane's agent again
(\`retry_todo\`), ask for it to be worked now (\`run_todo\`), stop a run (\`stop_run\`),
archive or restore it (\`archive_todo\`, \`restore_todo\`) or delete it for good
(\`delete_todo\`). Say more about it (\`add_todo_note\`, \`edit_todo_note\`,
\`delete_todo_note\`), point the board at something you made for it elsewhere
(\`record_artifact\`), and withdraw a request (\`cancel_request\`). Save a board's
lanes as a template, or give an empty board one (\`save_board_template\`,
\`apply_board_template\`).

What stays a person's: switching AI on or off, for a project or a todo; whether a
project's agents run by themselves; agents, their keys and their MCP servers;
changing a lane or its agent, beyond giving an empty board a template; archiving or deleting a project; and changing many todos
at once. The owner may also have switched some of the tools above off for your key,
in which case they are not listed to you. When something needs one of those, say what
and why, and leave it to the person.

The lanes' agents still do the board's work. Moving a todo past a lane with an agent,
or completing it, skips what that agent would have checked: do it when you were asked to, not
to hurry the board along.

## Start here

Call \`projects\` to see the boards open to you, with their lanes in order, before
putting anything onto one.`;

/**
 * One prompt. `args` is a zod object of strings, since MCP prompt arguments
 * are strings; `render` is handed whatever of them arrived.
 */
interface Prompt {
  name: string;
  title: string;
  description: string;
  args?: z.ZodObject<Record<string, z.ZodString | z.ZodOptional<z.ZodString>>>;
  render: (args: Record<string, string | undefined>) => string;
}

export const PROMPTS: readonly Prompt[] = [
  {
    name: 'telos_guide',
    title: 'How a Telos board works',
    description:
      'Orientation for an agent about to hand work to Telos: what a project, lane, agent, ' +
      'todo, thread and history are, what the agents do, and what an MCP client may and may ' +
      'not do. Fetch this before the first tool call.',
    render: () => GUIDE,
  },
  {
    name: 'start_project',
    title: 'Get new work started on a fitting board',
    description: 'Finds the board a new body of work belongs on, or makes one, then puts the first request onto it.',
    args: z.object({
      goal: z.string().describe('What the work is for, in as much detail as you have.'),
      name: z.string().optional().describe('What the board should be called, if a new one is needed.'),
    }),
    render: (args) => `Get this work started on a Telos board.

**The work:** ${args.goal}
**Board name, if one is needed:** ${args.name || 'suggest one: short, and about the work'}

1. \`projects\`. Look for a board this work belongs on, by name and description.
   Only boards whose owner has switched AI on are listed.
2. If none fits, \`create_project\`: its name, and a line or two of description every
   agent on it is shown (what the project is and where the work lives). It starts with
   the default lanes. If
   \`board_templates\` has one that fits, \`apply_board_template\` before adding any work.
   If \`create_project\` is not listed to you, stop and tell the person what to set up
   instead, and wait for them.
3. With a board, read its lanes in order with \`lanes\`. The request lands in the lane
   the project sends new todos to, or else its first open lane, so check what that lane
   is: if it has no agent, nothing will happen until someone moves the todo on. Whether the agents run by themselves is the owner's
   setting; \`run_todo\` asks for one run when they do not.
4. \`submit_request\`. Put the work in whole, in \`brief\`: what is wanted, where it lives,
   what must not change. Put how anyone could tell it was done in \`acceptance\`, as checks
   a reviewer could make. An agent may break it up into smaller todos; do not pre-divide it.
5. \`request\` with the id you got back, to confirm where it landed.

Finish by reporting the project, the request's id and the lane it is in.`,
  },
  {
    name: 'submit_work',
    title: 'Hand a request to an existing board',
    description:
      "Turns a request in somebody's own words into a todo on a board that exists: resolving " +
      'the project, writing a brief and acceptance the first agent can use, and checking where ' +
      'it landed.',
    args: z.object({
      project,
      request: z.string().describe('What is being asked for, in the words it was asked in.'),
    }),
    render: (args) => `Hand this request to an existing Telos board.

**Board:** ${args.project}
**The request:** ${args.request}

1. Resolve the board with \`projects\`, matching on name or id. If nothing matches, say so
   and ask: never guess at a board.
2. Check it is not already there: \`todos\` for the project, looking for the same work. If
   it is, add what is new to it with \`add_todo_note\` instead of submitting it twice.
3. Write it properly, because the brief and the acceptance are all the first agent gets
   about the work. \`title\`: one line. \`brief\`: what is wanted and why, where it
   lives, what must not change. \`acceptance\`: the checks that say it is done, one per
   line, not buried in the brief. \`parentId\` if it is part of a todo already there.
4. \`submit_request\`, then \`request\` with the id, to confirm the lane it landed in.

Finish by reporting its id and lane. Check on it later with \`request\`: its thread will
carry the agents' reports and verdicts.`,
  },
  {
    name: 'triage_board',
    title: 'Find out what is stuck on a board',
    description:
      "Reads a board's todos, threads and histories, explains why each stuck todo is where it " +
      'is, and proposes one thing per todo: a note and a retry, a move, a withdrawal, or what ' +
      'its owner should do.',
    args: z.object({ project }),
    render: (args) => `Work out what is stuck on this Telos board, and what should be done about it.

**Board:** ${args.project}

1. Resolve it with \`projects\`; note its lanes, which have agents and which is done.
2. \`todos\` for it. Say what the board looks like: how many todos in each lane, which are
   blocked, which are complete.
3. For each open todo that is not blocked, call \`request\` and read its thread and history,
   newest first; \`runs\` and \`run_events\` say what its agents tried. It is stuck if an
   agent's last verdict was FAIL, if its reports say it could not be done, if it has
   failed in a lane more than once, or if it sits in a lane with no agent. Say why,
   from what the thread, history and runs say, rather than that it is.
4. Blocked todos are queued, not stuck, unless what blocks them will never be done
   (\`blockers\` lists them). Say so when that is the case.
5. Propose one thing per stuck todo:
   - \`add_todo_note\` then \`retry_todo\`: the todo is right and the agent went wrong, and
     you can tell the next one why.
   - \`update_todo\`: what it asks for is unclear or wrong. Then \`retry_todo\`.
   - \`move_todo\`: it is in the wrong lane, or waits in a lane with no agent.
   - \`set_todo_dependencies\`: it waits on something it should not, or should wait on
     something it does not.
   - \`cancel_request\` or \`archive_todo\`: nobody wants it any more.
   - For its owner: put an agent on a lane that needs one, or let AI at a todo it was told
     to ignore. You cannot do these; say which and why.

Say what you would do before doing any of it, unless you were told to go ahead.`,
  },
];

/**
 * Registers the prompts on a freshly minted server, before it is connected:
 * the SDK declares the prompts capability on the first registration, and
 * cannot once a transport is attached (graphql-mcp's `decorateServer`).
 *
 * @param server The server.
 */
export function registerPrompts(server: McpServer): void {
  for (const prompt of PROMPTS) {
    const config = { title: prompt.title, description: prompt.description };
    const render = (args: Record<string, string | undefined>) => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: prompt.render(args) } }],
    });
    // No arguments is no schema, rather than an empty one: there is nothing to send.
    if (!prompt.args) {
      server.registerPrompt(prompt.name, config, () => render({}));
      continue;
    }
    // Loosened: inferring the callback's arguments from the shape is "excessively
    // deep" for tsc. The shape is strings throughout, which is what `render` takes.
    const register = server.registerPrompt.bind(server) as (
      name: string,
      config: { title: string; description: string; argsSchema: NonNullable<Prompt['args']> },
      callback: typeof render,
    ) => void;
    register(prompt.name, { ...config, argsSchema: prompt.args }, render);
  }
}
