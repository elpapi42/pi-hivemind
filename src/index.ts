import { defineExtension, section } from "@earendil-works/pi-durable";
import { fileURLToPath } from "node:url";
import { loadConfig, resolveConfig, type HivemindConfig } from "./config.ts";
import { toolList } from "./tool-list.ts";
import { PROMPT } from "./prompts.ts";
import { ScheduleTimer } from "./timer.ts";
import { hivemindTools } from "./tools/index.ts";

export { DEFAULT_CONFIG, LIMITS, resolveConfig, type HivemindConfig } from "./config.ts";
export { ScheduleDoc, type Firing, type Schedule, type ScheduleStatus } from "./schedules.ts";
export {
  DirectoryDoc,
  IndexDoc,
  LogPageDoc,
  WorkstreamDoc,
  type DirectoryPiece,
  type Entry,
  type Index,
  type Involvement,
  type LogPage,
  type OpenRow,
  type PageRow,
  type ScheduleRow,
  type Workstream,
} from "./board.ts";

/** The name conversations select the extension by. */
export const EXTENSION_NAME = "pi-hivemind";

/** The code-mode namespace of the tools: code mode's section lists it in one line, and `api("hivemind")` shows its tools. */
export const NAMESPACE = {
  name: "hivemind",
  description: "The shared log, workstreams, messages and schedules of this agent's conversations.",
};

/**
 * Hivemind: the conversations of one agent work as a collective and present as one individual. Every conversation
 * writes what it does to one shared log, bigger work gets a workstream, any conversation can send a message to
 * another, and a schedule delivers instructions at a time.
 *
 * The extension has no hooks. Its only background work is the timers of the schedules. The prompt section tells the
 * conversations when to use the tools; nothing reminds them.
 */
export function createHivemindExtension(overrides: Partial<HivemindConfig> = {}) {
  const config = resolveConfig(overrides);
  const tools = hivemindTools(config);
  const list = config.describeTools ? toolList(tools) : undefined;
  const text = list ? `${PROMPT}\n\n${list}` : PROMPT;
  return defineExtension({
    name: EXTENSION_NAME,
    namespace: NAMESPACE,
    tools,
    tasks: [ScheduleTimer],
    // The same text for every conversation, so a fork is sent the system prompt of its parent and reads its provider cache.
    sections: [section("hivemind", () => text)],
  });
}

/** As Headless Pi loads it: settings come from `<workspace>/.hpi/pi-hivemind.json`, three folders above this one. */
export default createHivemindExtension(loadConfig(fileURLToPath(new URL(`../../../${EXTENSION_NAME}.json`, import.meta.url))));
