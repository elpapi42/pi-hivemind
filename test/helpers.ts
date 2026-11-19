import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from "@earendil-works/pi-ai";
import { createRegistry, defineExtension, defineTool, Harness, MemoryStorage, type Conversation } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import { createHivemindExtension, DirectoryDoc, IndexDoc, LogPageDoc, resolveConfig, WorkstreamDoc, type DirectoryPiece, type HivemindConfig, type Index, type LogPage, type Workstream } from "../src/index.ts";
import { appendEntry, workstreamForUpdate } from "../src/board.ts";
import { ScheduleDoc, type Schedule } from "../src/schedules.ts";
import { readLog, type LogQuery, type LogSource } from "../src/log.ts";

export const ctx = BACKGROUND_CONTEXT;

/** Plain text of one provider-facing message. */
export function textOf(message: Message): string {
  if (typeof message.content === "string") return message.content;
  return message.content.map((part) => (part.type === "text" ? part.text : part.type === "toolCall" ? `[call ${part.name}]` : "")).join("\n");
}

/**
 * The model of the tests. A message that contains "call <tool> <json>" makes it call that tool with those arguments,
 * also when the message came from another conversation; anything else gets a short answer.
 */
function respond(messages: readonly Message[]): AssistantMessage {
  const last = messages[messages.length - 1]!;
  if (last.role === "toolResult") return fauxAssistantMessage("ok");
  const call = /call (\w+) (\{.*\})/s.exec(textOf(last));
  if (call !== null) return fauxAssistantMessage(fauxToolCall(call[1]!, JSON.parse(call[2]!)), { stopReason: "toolUse" });
  return fauxAssistantMessage("Understood.");
}

/** Creates a conversation that a task owns, as a subagent tool would, and answers with its id. */
const spawn = defineTool({
  name: "spawn",
  description: "Create a conversation owned by this call.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  execute: async (_args, api, context) => {
    const child = await api.commit((tx) => tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } }), context);
    return { output: [{ type: "text", text: `spawned ${child.id}` }] };
  },
});

/** Takes a moment, so a test can reach a conversation while it is working. */
const pause = defineTool({
  name: "pause",
  description: "Wait a moment.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  execute: async () => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { output: [{ type: "text", text: "waited" }] };
  },
});

/** Where the clock of a test starts when the test moves the time itself. */
export const START = Date.UTC(2026, 10, 18, 20, 40);

/**
 * A harness with Hivemind and as many conversations as asked for, all on the same scripted model.
 *
 * With `clock`, the time stands at `START` until the test moves it with `pass()`, so a schedule fires when the test
 * says. With `file`, the harness is stored in that SQLite file, and `reopen()` closes it and opens it again, as a
 * restart of the process does.
 */
export async function setup(config: Partial<HivemindConfig> = {}, options: { conversations?: number; codemode?: boolean; clock?: boolean; file?: string } = {}) {
  const models = createModels();
  const faux = fauxProvider();
  models.setProvider(faux.provider);
  /** The system messages of every request, as one text each. */
  const systems: string[] = [];
  faux.setResponses(
    Array.from({ length: 400 }, () => (context: { messages: Message[] }) => {
      systems.push(JSON.stringify(context.messages.filter((message) => message.role === "system")));
      return respond(context.messages.filter((message) => message.role !== "system"));
    }),
  );
  const registry = createRegistry();
  registry.install(defineExtension({ name: "test-tools", tools: [spawn, pause] }));
  // The thirteen declarations take about 5,400 tokens; the default budget of the section, 3,000, would leave some out.
  if (options.codemode) registry.install(createCodemodeExtension({ sandbox: new CodemodeSandbox(), inlineBudget: 8000 }));
  registry.install(createHivemindExtension(config));
  const clock = { now: START };
  // The harness asks for a timer at each sleep. A short one makes it look at the clock again soon after the test moved it.
  const timed = options.clock
    ? {
        now: () => clock.now,
        setTimer: (callback: () => void, delayMs: number) => {
          const timer = setTimeout(callback, Math.min(delayMs, 10));
          return () => clearTimeout(timer);
        },
      }
    : {};
  const open = async () => Harness.open(options.file === undefined ? new MemoryStorage() : await openNodeSqliteStorage(options.file), { models, registry, ...timed }, ctx);
  let harness = await open();
  const agent = { model: { provider: faux.provider.id, modelId: faux.provider.getModels()[0]!.id } };
  const conversations: Conversation[] = [await harness.root(ctx, { agent })];
  for (let i = 1; i < (options.conversations ?? 2); i++) {
    conversations.push(await harness.createConversation({ ownership: { kind: "ownerless" }, agent }, ctx));
  }

  /** Send a user message, and wait until every conversation is idle again. */
  const say = async (conversation: Conversation, text: string) => {
    const settled = await (await conversation.submit({ type: "input", content: text }, ctx)).wait(ctx);
    await harness.waitForIdle(ctx);
    return settled.status;
  };
  /** What the model of a conversation would be sent now, without the system message. */
  const messages = async (conversation: Conversation) => (await conversation.context(ctx)).messages.filter((message) => message.role !== "system");
  /** Have a conversation call a tool, and return the text of the result it read. */
  const call = async (conversation: Conversation, tool: string, args: Record<string, unknown>) => {
    await say(conversation, `call ${tool} ${JSON.stringify(args)}`);
    const results = (await messages(conversation)).filter((message) => message.role === "toolResult");
    return textOf(results[results.length - 1]!);
  };
  /** A copy of a conversation as it is now, under a new id, as a thread started from it would be. */
  const fork = async (conversation: Conversation) => {
    const at = await conversation.commit((tx) => tx.latestEntryId(conversation.id), ctx);
    return conversation.fork(at!, { ownership: { kind: "ownerless" } }, ctx);
  };
  const index = async () => (await harness.snapshot(IndexDoc, ctx)) as Index | undefined;
  const workstream = async (id: number) => (await harness.snapshot(WorkstreamDoc, String(id), ctx)) as Workstream | undefined;
  const page = async (number: number) => (await harness.snapshot(LogPageDoc, String(number), ctx)) as LogPage | undefined;
  const piece = async (number: number) => (await harness.snapshot(DirectoryDoc, String(number), ctx)) as DirectoryPiece | undefined;
  const resolved = resolveConfig(config);
  /** Write an entry as the tool would, at a chosen time and as a chosen conversation. Returns its number. */
  const write = (by: number, text: string, at: number, about?: number) =>
    conversations[0]!.commit(async (tx) => {
      const tagged = about === undefined ? undefined : await workstreamForUpdate(tx, about);
      return appendEntry(tx, resolved, { by, at, text, ...(tagged === undefined ? {} : { workstream: tagged }) });
    }, ctx);
  const source: LogSource = { index, page, piece, workstream };
  /** Read the log as the tools do. */
  const read = (query: Partial<LogQuery> = {}) => readLog(source, resolved.scanPages, { limit: resolved.readLimit, ...query });
  const schedule = async (id: number) => (await harness.snapshot(ScheduleDoc, String(id), ctx)) as Schedule | undefined;
  /** The ids of every conversation of the harness. */
  const ids = async () => (await harness.commit((tx) => tx.scanConversations({}, 500), ctx)).items.map((record) => Number(record.id));
  /** Wait until `done` holds; fail when it does not within three seconds. */
  const until = async (done: () => boolean | Promise<boolean>, what: string) => {
    for (let waited = 0; waited < 3000; waited += 20) {
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out waiting until ${what}`);
  };
  /** Let work that was started in the background, such as a firing, come to rest. */
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 120));
    await harness.waitForIdle(ctx);
    await new Promise((resolve) => setTimeout(resolve, 60));
    await harness.waitForIdle(ctx);
  };
  /** Move the clock of a test with `clock` forward, and let what became due happen. */
  const pass = async (ms: number) => {
    clock.now += ms;
    await settle();
  };
  const t = {
    harness, conversations, say, call, messages, fork, index, workstream, page, piece, write, read, systems, schedule, ids, until, settle, pass, clock,
    /** A conversation by its id, on the harness as it is open now. */
    conversation: async (id: number) => (await harness.conversation(id as Conversation["id"], ctx))!,
    /** Close the harness and open it again on the same file. The clock may be moved in between. */
    reopen: async (away = 0) => {
      await harness.close(ctx);
      clock.now += away;
      harness = await open();
      harness.resume();
      t.harness = harness;
      await settle();
    },
    close: () => harness.close(ctx),
  };
  return t;
}
