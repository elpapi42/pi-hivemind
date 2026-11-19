import { AgentDoc, defineTool } from "@earendil-works/pi-durable";
import { appendEntry, asConversationId, IndexDoc } from "../board.ts";
import { LIMITS, type HivemindConfig } from "../config.ts";
import { TOOL_DESCRIPTIONS } from "../prompts.ts";
import { clip, scheduleBrief, scheduleRef, targetText } from "../render.ts";
import { createSchedule, follow, type ScheduleAgent } from "../schedules.ts";
import { arm } from "../timer.ts";
import { CREATE_SCHEDULE_OUTPUT } from "./schemas.ts";
import { failure, firstReason, iso, nextText, nowText, parameters, result, toConversationId, tooLong, toText, toWhen } from "./shared.ts";

export const CREATE_SCHEDULE_TOOL = "hivemind_create_schedule";

export const CRON_PARAMETER = {
  type: "string",
  description: 'For a schedule that repeats: a cron expression of five fields, in UTC: minute, hour, day of the month, month, day of the week. "0 13 * * 1-5" is 13:00 UTC from Monday to Friday.',
};
export const AT_PARAMETER = { type: "string", description: 'For a schedule that fires once: its time in UTC, such as "2026-11-19T14:30:00Z".' };

/** Why a conversation cannot receive a schedule's instructions, or `undefined` when it can. */
export const unreachable = (to: number, record: { owner?: unknown } | undefined): string | undefined =>
  record === undefined
    ? `There is no conversation ${to}. Conversation ids are the numbers the log and the workstreams show.`
    : record.owner !== undefined
      ? `Conversation ${to} belongs to a background task of another conversation and takes no instructions.`
      : undefined;

export function createScheduleTool(config: HivemindConfig) {
  return defineTool({
    name: CREATE_SCHEDULE_TOOL,
    description: TOOL_DESCRIPTIONS.createSchedule,
    parameters: parameters(
      {
        title: { type: "string", description: "One line that says what the schedule is for." },
        instructions: { type: "string", description: "The text that is delivered. It must stand alone: its reader does not see your context." },
        cron: CRON_PARAMETER,
        at: AT_PARAMETER,
        to: { type: "integer", description: "Id of the conversation that receives the instructions; it may be this one. Leave it out to start a new conversation at each firing." },
      },
      ["cron", "at", "to"],
    ),
    structuredOutputSchema: CREATE_SCHEDULE_OUTPUT,
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const now = api.now();
      const refuse = (error: string) => failure(error, { now: iso(now) });
      const input = args as { title?: unknown; instructions?: unknown; cron?: unknown; at?: unknown; to?: unknown };
      const self = api.conversationId as number;
      const title = toText(input.title)?.replace(/\s+/g, " ");
      const instructions = toText(input.instructions);
      if (title === undefined || instructions === undefined) return refuse("`title` and `instructions` are both needed, and neither may be empty.");
      const reason = firstReason(tooLong("title", title, LIMITS.title), tooLong("instructions", instructions, LIMITS.instructions));
      if (reason !== undefined) return refuse(reason);
      if ((input.cron === undefined || input.cron === null) && (input.at === undefined || input.at === null)) {
        return refuse("Say when it fires: pass `cron` for a schedule that repeats, or `at` for one that fires once.");
      }
      const when = toWhen(input, now, config);
      if (typeof when === "string") return refuse(when);
      const to = input.to === undefined || input.to === null ? undefined : toConversationId(input.to);
      if (to !== undefined && Number.isNaN(to)) return refuse("`to` must be a conversation id, a number, as the log or a workstream shows it. Leave it out to start a new conversation at each firing.");

      const created = await api.commit(async (tx) => {
        if (Object.keys((await tx.doc(IndexDoc)).schedules).length >= config.maxSchedules) {
          return { error: `${config.maxSchedules} schedules are active, which is the most allowed. Call hivemind_list_schedules, and cancel one that is no longer needed.` };
        }
        if (to !== undefined) {
          const reason = unreachable(to, await tx.conversation(asConversationId(to)));
          if (reason !== undefined) return { error: reason };
        }
        // A conversation that the schedule starts works as this one does: on its model, in its folder.
        const own = await tx.doc(AgentDoc, api.conversationId);
        const agent = JSON.parse(
          JSON.stringify({
            ...(own.model === undefined ? {} : { model: own.model }),
            ...(own.thinkingLevel === undefined ? {} : { thinkingLevel: own.thinkingLevel }),
            ...(own.cwd === undefined ? {} : { cwd: own.cwd }),
          }),
        ) as ScheduleAgent;
        const schedule = await createSchedule(tx, { title, instructions, agent, at: now, by: self });
        if ("cron" in when) schedule.cron = when.cron;
        else schedule.at = when.at;
        if (to !== undefined) schedule.to = to;
        schedule.next = when.next;
        await arm(tx, schedule);
        await follow(tx, schedule);
        await appendEntry(tx, config, { by: self, at: now, text: clip(`Created ${scheduleRef(schedule.id)}, ${scheduleBrief(schedule)}: ${title}`, LIMITS.entry) });
        return { id: schedule.id };
      }, context);
      if (created.error !== undefined) return refuse(created.error);

      return result(
        `Created ${scheduleRef(created.id)} · ${title}. It delivers its instructions to ${targetText({ ...(to === undefined ? {} : { to }) }, self)}. ` +
          `${"cron" in when ? "First firing" : "It fires"}: ${nextText(when.next, now)}. ${nowText(now)}`,
        { id: scheduleRef(created.id), next: iso(when.next), now: iso(now) },
      );
    },
  });
}
