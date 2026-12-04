import {
  failedRun,
  type HookContext,
  HookEvent,
  type HookNote,
  type HookRunner,
  notify,
  PRESELECT_APPEND,
  type RunEventInput,
  runAgentLoop,
  type UsageTotals,
} from '@cubicecho/agent-core';
import type { ElicitHandler, McpPool } from '@cubicecho/agent-mcp-pool';
import { ArtifactLog, type DescribeTool, detectsFor, noteArtifact } from './artifacts.ts';
import { ASK_PERSON, ASK_PERSON_DEFINITION, ASKED_REPLY, questionOf } from './ask.ts';
import { ELICIT_CANCEL, ELICITED_REPLY, elicitationQuestion } from './elicit.ts';
import { assignmentPrompt, readReply, systemPromptFor } from './prompts.ts';
import { type ResolvedRunAgent, remoteAgentConfig, resolveAgent, unrunnable } from './spec.ts';
import type { Beat, Claim, RunEvent, RunPrompt, RunResult, RunUsage, Telos } from './telos.ts';
import { openTools, TELOS_SERVER } from './tools.ts';

// One run, start to finish: open the agent's tools, run the loop, keep the
// lease, and tell telos what came of it. What happens to the todo is not
// decided here — finishRun reads the result against the lane.

/**
 * How often a run sends what it has done since it last did: the live view's
 * refresh. A beat with nothing to say is skipped until the lease wants one.
 */
export const HEARTBEAT_MS = 2_000;

/** The longest a run goes without renewing its lease. Telos gives a claim two minutes. */
export const LEASE_RENEW_MS = 10_000;

/** Every hook's `{{host}}`, so a server shared with other hosts can tell them apart. */
export const HOST = 'telos';

/** The most of a tool's arguments or answer an event carries. Telos cuts again. */
const EVENT_TEXT_CHARS = 2000;

/** The most of a streamed block one beat carries; telos keeps the end of the whole. */
const STREAM_TEXT_CHARS = 16_000;

/** The kinds that arrive a token at a time and are joined into one block. */
const STREAMED = new Set<RunEvent['kind']>(['thinking', 'output']);

/**
 * What a run has done since it last told telos: its events, the prompt until
 * telos has it, and what it has spent. The heartbeat and the finish drain it;
 * a heartbeat that fails puts what it took back.
 */
export class EventFeed {
  #pending: RunEvent[] = [];
  #prompt: RunPrompt | undefined;
  #usage: RunUsage | undefined;
  #usageSent = true;
  #toolCalls = 0;

  push(event: RunEvent): void {
    const last = this.#pending.at(-1);
    if (STREAMED.has(event.kind)) {
      // A token at a time is a block at a time by the time anyone reads it.
      if (last?.kind === event.kind) {
        last.text = `${last.text ?? ''}${event.text ?? ''}`.slice(-STREAM_TEXT_CHARS);
        return;
      }
      this.#pending.push({ ...event, text: event.text ?? '' });
      return;
    }
    this.#pending.push({ ...event, text: event.text?.slice(0, EVENT_TEXT_CHARS) ?? null });
  }

  /** What the agent was told; sent with every beat until one lands. */
  prompt(prompt: RunPrompt): void {
    this.#prompt = prompt;
  }

  /** Whether a beat now would say anything. */
  get idle(): boolean {
    return this.#pending.length === 0 && !this.#prompt && this.#usageSent;
  }

  drain(): Beat {
    const beat: Beat = {
      events: this.#pending,
      ...(this.#prompt ? { prompt: this.#prompt } : {}),
      ...(this.#usage && !this.#usageSent ? { usage: this.#usage } : {}),
    };
    this.#pending = [];
    this.#prompt = undefined;
    this.#usageSent = true;
    return beat;
  }

  restore(beat: Beat): void {
    this.#pending = [...(beat.events ?? []), ...this.#pending];
    if (beat.prompt && !this.#prompt) this.#prompt = beat.prompt;
    if (beat.usage) this.#usageSent = false;
  }

  /**
   * The loop's events worth a watcher's time: tool traffic, notices, turns,
   * what the model thinks and says as it streams, and what it has spent.
   *
   * @param event What agent-core emitted.
   */
  fromLoop(event: RunEventInput): void {
    if (event.kind === 'thinking' || event.kind === 'output') {
      if (event.text) this.push({ kind: event.kind, text: event.text });
    } else if (event.kind === 'turn') {
      this.push({ kind: 'turn', text: event.text || null });
    } else if (event.kind === 'usage') {
      if (event.usage) {
        // A zero from an endpoint that says nothing about its cache is not a
        // miss, so the count goes only once some turn has reported one.
        this.#usage = {
          toolCalls: this.#toolCalls,
          promptTokens: event.usage.promptTokens,
          completionTokens: event.usage.completionTokens,
          totalTokens: event.usage.totalTokens,
          ...(event.usage.cacheReported ? { cachedInputTokens: event.usage.cachedTokens ?? 0 } : {}),
        };
        this.#usageSent = false;
      }
    } else if (event.kind === 'tool-call' || event.kind === 'tool-result') {
      if (event.kind === 'tool-call') this.#toolCalls++;
      this.push({
        kind: event.kind === 'tool-call' ? 'tool_call' : 'tool_result',
        name: event.name ?? null,
        ok: event.ok ?? null,
        text: event.text ?? null,
      });
    } else if (event.kind === 'notice') {
      this.push({ kind: 'notice', name: event.name || null, text: event.text ?? null });
    }
  }

  /**
   * A hook's note: what it added, or why it added nothing.
   *
   * @param note What agent-core said about the hook.
   */
  fromHook(note: HookNote): void {
    const tokens = note.tokens ? ` (+${note.tokens} tokens)` : '';
    const summary = `${note.event} · ${note.source}/${note.hookId}${note.error ? `: ${note.error}` : tokens}`;
    this.push({
      kind: 'hook',
      name: note.source,
      ok: !note.error,
      text: note.text ? `${summary}\n\n${note.text}` : summary,
    });
  }
}

export interface ExecuteOptions {
  telos: Telos;
  telosUrl: string;
  heartbeatMs?: number;
  /** Stops the run from outside, as a shutdown does. */
  signal?: AbortSignal;
  /** Opens the run's tools; `openTools` unless a test says otherwise. */
  open?: typeof openTools;
  log?: (text: string) => void;
}

/**
 * What went wrong, as a string.
 *
 * @param error What was thrown.
 * @returns Its message.
 */
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Works one claimed run and reports it.
 *
 * @param claim What `claimRun` handed over.
 * @param options Telos, and how to reach it.
 * @returns What was reported.
 */
export async function execute(claim: Claim, options: ExecuteOptions): Promise<RunResult> {
  const log = options.log ?? ((text: string) => console.log(`[run ${claim.runId.slice(0, 8)}] ${text}`));
  const stop = new AbortController();
  const onOuterAbort = () => stop.abort(new Error('The runner is shutting down.'));
  options.signal?.addEventListener('abort', onOuterAbort, { once: true });

  // The lease is the only thing keeping another runner off this todo, and the
  // heartbeat is how telos says stop: a switch turned off, or a person's cancel.
  let stopRequested = false;
  const feed = new EventFeed();
  const artifacts = new ArtifactLog();
  const heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS;
  let lastBeat = Date.now();
  let beating = false;
  const beat = setInterval(() => {
    // One beat at a time, and none with nothing to say until the lease wants it.
    if (beating || (feed.idle && Date.now() - lastBeat < Math.max(LEASE_RENEW_MS, heartbeatMs))) return;
    beating = true;
    const sent = feed.drain();
    options.telos
      .heartbeat(claim.runId, sent)
      .then(
        (halt) => {
          lastBeat = Date.now();
          if (halt && !stopRequested) {
            stopRequested = true;
            log('telos asked this run to stop');
            stop.abort(new Error('Stopped.'));
          }
        },
        (error) => {
          feed.restore(sent);
          log(`heartbeat failed: ${messageOf(error)}`);
        },
      )
      .finally(() => {
        beating = false;
      });
  }, heartbeatMs);

  let pool: McpPool | null = null;
  let result: RunResult;
  // The todo is the session and this run a turn of it, so a memory server
  // files a todo's work run and its review run under the same id.
  const hookContext: HookContext = {
    session: { id: claim.todoId },
    host: HOST,
    turn: { index: claim.turn },
    vars: { todoId: claim.todoId, runId: claim.runId, lane: claim.assignment.laneName },
  };
  try {
    // What the agent leaves blank comes from its account's defaults. One that
    // resolves to nowhere fails here, before any tool is opened for it.
    const resolved = resolveAgent(claim.agent.defaults, claim.agent);
    const cannot = unrunnable(resolved.config, claim.agent.name);
    if (cannot) throw new Error(cannot);
    for (const warning of resolved.warnings) {
      feed.push({ kind: 'notice', text: `A setting was left out: ${warning}` });
      log(warning);
    }
    pool = await (options.open ?? openTools)(claim, {
      telosUrl: options.telosUrl,
      onNotice: (text) => {
        feed.push({ kind: 'notice', text });
        log(text);
      },
    });
    result = await work(claim, pool, resolved, { signal: stop.signal, log, feed, artifacts, hookContext });
  } catch (error) {
    result = stop.signal.aborted ? { status: 'stopped' } : { status: 'error', error: messageOf(error) };
  } finally {
    clearInterval(beat);
    options.signal?.removeEventListener('abort', onOuterAbort);
  }
  try {
    // Every run ends, whatever became of it. Not on the run's signal: a run
    // that was stopped has not asked for its end not to be heard.
    if (pool)
      await notify(
        hooksOf(pool, log),
        HookEvent.SessionEnd,
        // A hook's status is ok, error or stopped; a run that asked a person
        // stopped short of its work, and says so in full in `vars.runStatus`.
        {
          ...hookContext,
          vars: { ...hookContext.vars, runStatus: result.status },
          status: hookStatus(result.status),
        },
        (note) => feed.fromHook(note),
      );
  } finally {
    await pool?.shutdown().catch((error: unknown) => log(`closing tools failed: ${messageOf(error)}`));
  }
  const last = feed.drain();
  result = {
    ...result,
    events: last.events ?? [],
    ...(last.prompt ? { prompt: last.prompt } : {}),
    // A run that ended without a reply still spent what the loop last said.
    ...(result.totalTokens == null && last.usage ? last.usage : {}),
    artifacts: artifacts.list(),
  };

  log(`${result.status}${result.error ? `: ${result.error}` : ''}`);
  try {
    await options.telos.finish(claim.runId, result);
  } catch (error) {
    // Most likely the lease lapsed and telos already wrote this run off.
    log(`finishing failed: ${messageOf(error)}`);
  }
  return result;
}

/**
 * A run's status as a hook is told it: agent-mcp-pool's hooks know ok, error
 * and stopped, and a run that asked a person stopped before its work was done.
 *
 * @param status - How the run ended.
 * @returns The hook's status.
 */
export function hookStatus(status: RunResult['status']): 'ok' | 'error' | 'stopped' {
  return status === 'asked' ? 'stopped' : status;
}

/**
 * The pool's hooks as agent-core runs them, failures logged. Every server in
 * the pool is the run's, so the runner is not scoped further.
 *
 * @param pool The run's servers.
 * @param log Where failures go.
 * @returns The runner.
 */
function hooksOf(pool: McpPool, log: (text: string) => void): HookRunner {
  return pool.hookRunner({ onNotice: (text) => log(`[hooks] ${text}`) });
}

/**
 * What a run spent, as telos is told it.
 *
 * @param usage The loop's totals.
 * @param toolCalls How many calls it made.
 * @returns The usage fields of a result. The cache count only where some turn reported one.
 */
const spentBy = (usage: UsageTotals, toolCalls: number) => ({
  toolCalls,
  promptTokens: usage.promptTokens,
  completionTokens: usage.completionTokens,
  totalTokens: usage.totalTokens,
  ...(usage.cacheReported ? { cachedInputTokens: usage.cachedTokens } : {}),
});

interface WorkOptions {
  signal: AbortSignal;
  log: (text: string) => void;
  feed: EventFeed;
  artifacts: ArtifactLog;
  hookContext: HookContext;
}

/**
 * The agent loop over one run.
 *
 * @param claim The run.
 * @param pool Its tools.
 * @param resolved The agent over its account's defaults.
 * @param options Its signal, and where what it does goes.
 * @returns The result to report.
 */
async function work(claim: Claim, pool: McpPool, resolved: ResolvedRunAgent, options: WorkOptions): Promise<RunResult> {
  const { signal, log, feed, artifacts } = options;
  const { agent, assignment } = claim;
  // A remote agent runs its own loop on its server: its sampling, and which of
  // its tools it loads or picks first, are its own, so the catalog and the
  // preselect below are left off for it.
  const config = resolved.remoteAgent ? remoteAgentConfig(resolved.config) : resolved.config;
  const prompt = assignmentPrompt(assignment);
  const system = systemPromptFor(assignment, agent.prompt);
  feed.prompt({ system, user: prompt });
  const catalog = config.toolDiscovery === 'eager' ? undefined : pool.catalog();
  const describe: DescribeTool = (name) => pool.describe(name);

  // Only an agent with somewhere to store things besides the board is offered
  // record_artifact, which the loop declares and answers: one with just telos
  // has nothing to record, and would record its own answer as a file it never
  // wrote. A remote agent is never offered it: its own loop (ai-router's) has a
  // record_artifact of its own, and refuses a request that offers one beside it.
  const stores =
    !resolved.remoteAgent &&
    (catalog ?? pool.catalog()).some((server) => server.id !== TELOS_SERVER && server.tools.length > 0);

  // Every agent may stop and ask a person (`ask_person`), and a server may ask
  // one mid-call. Either answer ends the loop (`end`) once the step's calls are
  // answered, and the question is kept; a stop from telos is still a stop.
  // Held on an object: the dispatcher sets it, and a `let` would read as never set here.
  const ask: { question: string | null } = { question: null };

  let loop: Awaited<ReturnType<typeof runAgentLoop>>;
  try {
    loop = await runAgentLoop({
      config,
      systemPrompt: system,
      messages: [{ role: 'user', content: prompt }],
      tools: pool.tools(),
      // The runner's own, offered in every mode and never catalogued or loaded.
      hostTools: [ASK_PERSON_DEFINITION],
      ...(catalog ? { catalog } : {}),
      // The front of every request is what a prompt cache keeps, so it stays put:
      // all tools sorted by name when they are all sent, and on demand the same
      // opening set, with each tool loaded (or preselected) after it in the order
      // it came. Sorted, a load would land mid-array and move every tool after it.
      toolOrder: !catalog,
      // The loop picks on the question before the hooks' context goes on it. An
      // agent with no tool-picking model has none picked, rather than the loop
      // asking its own model.
      preselect: Boolean(config.toolSelectModel),
      preselectRouting: PRESELECT_APPEND,
      dispatch: async (call, callSignal) => {
        if (call.name === ASK_PERSON) {
          const asking = questionOf(call.args);
          if (!asking) throw new Error('ask_person needs a question.');
          ask.question ??= asking;
          return { text: ASKED_REPLY, end: { reason: 'Asked a person.' } };
        }
        // A server that asks a person mid-call is asking what ask_person asks,
        // so the run ends the same way: the server is told nobody is there
        // (`cancel`), and what it asked becomes the run's question. The call is
        // let finish first, so the server hears the cancel and answers it.
        const elicited: { question: string | null } = { question: null };
        const onElicit: ElicitHandler = (serverId, params) => {
          if (elicited.question === null) {
            const server = pool.state().find((entry) => entry.id === serverId)?.label ?? serverId;
            elicited.question = elicitationQuestion(server, call.name, params);
            feed.push({ kind: 'notice', name: server, text: `${server} asked a person for input; the run stops.` });
          }
          return ELICIT_CANCEL;
        };
        let answer: string;
        try {
          answer = await pool.call(call.name, call.args, { signal: callSignal ?? signal, onElicit });
        } catch (error) {
          // Most servers answer a cancelled question with an error; the question is the result.
          if (elicited.question === null) throw error;
          answer = '';
        }
        if (elicited.question !== null) {
          ask.question ??= elicited.question;
          return { text: ELICITED_REPLY, end: { reason: 'A server asked a person.' } };
        }
        artifacts.note(noteArtifact(call.name, call.args, answer, claim.todoId, describe));
        return answer;
      },
      artifacts: { declare: stores, detect: detectsFor(describe) },
      signal,
      hooks: {
        run: hooksOf(pool, log),
        // A todo's first run opens its session; every run after is another exchange
        // of it. A run never compacts, so beforeCompact is not listed.
        fire: claim.opensSession
          ? [HookEvent.SessionStart, HookEvent.BeforeExchange, HookEvent.AfterExchange]
          : [HookEvent.BeforeExchange, HookEvent.AfterExchange],
        context: { ...options.hookContext, prompt },
        onNote: (note) => feed.fromHook(note),
      },
      onEvent: (event) => {
        feed.fromLoop(event);
        if (event.kind === 'notice') log(event.text ?? '');
      },
    });
  } catch (error) {
    // What it made exists whatever became of the run.
    const run = failedRun(error);
    if (run?.artifacts) artifacts.fromLoop(run.artifacts, describe);
    throw error;
  }

  artifacts.fromLoop(loop.artifacts, describe);
  const spent = spentBy(loop.usage, loop.toolCalls.length);
  // Ended by its answer: the question is the result, whatever the model wrote beside the call.
  if (ask.question !== null) return { status: 'asked', question: ask.question, ...spent };
  const { report, todos, refine } = readReply(loop.turn.content.trim());
  return { status: 'ok', output: report, todos, refine, ...spent };
}
