import { defineTool } from "@earendil-works/pi-durable";
import { appendEntry, asConversationId } from "../board.ts";
import { LIMITS, type HivemindConfig } from "../config.ts";
import { TOOL_DESCRIPTIONS } from "../prompts.ts";
import { clip, scheduleBrief, scheduleRef } from "../render.ts";
import { follow, scheduleForUpdate } from "../schedules.ts";
import { arm } from "../timer.ts";
import { AT_PARAMETER, CRON_PARAMETER, unreachable } from "./create-schedule.ts";
import { noSchedule } from "./read-schedule.ts";
import { UPDATE_SCHEDULE_OUTPUT } from "./schemas.ts";
import { failure, firstReason, iso, nextText, nowText, parameters, result, SCHEDULE_PARAMETER, toConversationId, tooLong, toScheduleId, toText, toWhen } from "./shared.ts";

export const UPDATE_SCHEDULE_TOOL = "hivemind_update_schedule";

export function updateScheduleTool(config: HivemindConfig) {
  return defineTool({
    name: UPDATE_SCHEDULE_TOOL,
    description: TOOL_DESCRIPTIONS.updateSchedule,
    parameters: parameters(
      {
        schedule: SCHEDULE_PARAMETER,
        title: { type: "string", description: "The new title." },
        instructions: { type: "string", description: "The new instructions, which replace the old ones." },
        cron: CRON_PARAMETER,
        at: AT_PARAMETER,
        to: { type: ["integer", "null"], description: "Id of the conversation that receives the instructions from now on, or null to start a new conversation at each firing." },
      },
      ["title", "instructions", "cron", "at", "to"],
    ),
    structuredOutputSchema: UPDATE_SCHEDULE_OUTPUT,
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const now = api.now();
      const refuse = (error: string) => failure(error, { changed: [], now: iso(now) });
      const input = args as { schedule?: unknown; title?: unknown; instructions?: unknown; cron?: unknown; at?: unknown; to?: unknown };
      const self = api.conversationId as number;
      const id = toScheduleId(input.schedule);
      if (Number.isNaN(id)) return refuse('`schedule` must be a schedule id such as "sch-3".');
      const title = toText(input.title)?.replace(/\s+/g, " ");
      const instructions = toText(input.instructions);
      const timed = (input.cron !== undefined && input.cron !== null) || (input.at !== undefined && input.at !== null);
      if (title === undefined && instructions === undefined && !timed && input.to === undefined) {
        return refuse("Pass at least one of `title`, `instructions`, `cron`, `at` or `to`.");
      }
      const reason = firstReason(tooLong("title", title, LIMITS.title), tooLong("instructions", instructions, LIMITS.instructions));
      if (reason !== undefined) return refuse(reason);
      const when = timed ? toWhen(input, now, config) : undefined;
      if (typeof when === "string") return refuse(when);
      const to = input.to === undefined || input.to === null ? undefined : toConversationId(input.to);
      if (to !== undefined && Number.isNaN(to)) return refuse("`to` must be a conversation id, a number, or null to start a new conversation at each firing.");

      const updated = await api.commit(async (tx) => {
        const schedule = await scheduleForUpdate(tx, id);
        if (schedule === undefined) return { error: noSchedule(id) };
        if (schedule.status !== "active") {
          return { error: `${scheduleRef(id)} ${schedule.status === "done" ? "is done" : "was cancelled"} and cannot be changed. Create a new schedule with hivemind_create_schedule.` };
        }
        if (to !== undefined) {
          const reason = unreachable(to, await tx.conversation(asConversationId(to)));
          if (reason !== undefined) return { error: reason };
        }
        const changed: string[] = [];
        if (title !== undefined && title !== schedule.title) {
          schedule.title = title;
          changed.push("changed the title");
        }
        if (instructions !== undefined && instructions !== schedule.instructions) {
          schedule.instructions = instructions;
          changed.push("rewrote the instructions");
        }
        if (input.to !== undefined && to !== schedule.to) {
          if (to === undefined) delete schedule.to;
          else schedule.to = to;
          changed.push("changed who receives it");
        }
        if (when !== undefined) {
          if ("cron" in when) {
            schedule.cron = when.cron;
            delete schedule.at;
          } else {
            schedule.at = when.at;
            delete schedule.cron;
          }
          schedule.next = when.next;
          // The timer that sleeps on the old time stops when it wakes, because the schedule no longer names it.
          await arm(tx, schedule);
          changed.push("changed when it fires");
        }
        if (changed.length > 0) {
          schedule.updatedAt = now;
          schedule.updatedBy = self;
          await follow(tx, schedule);
          await appendEntry(tx, config, { by: self, at: now, text: clip(`Changed ${scheduleRef(id)}, now ${scheduleBrief(schedule)}: ${schedule.title}`, LIMITS.entry) });
        }
        return { changed, next: schedule.next };
      }, context);
      if (updated.error !== undefined) return refuse(updated.error);

      const next = updated.next === undefined ? "" : ` Next firing: ${nextText(updated.next, now)}.`;
      const structured = { changed: updated.changed, ...(updated.next === undefined ? {} : { next: iso(updated.next) }), now: iso(now) };
      if (updated.changed.length === 0) return result(`Nothing changed: ${scheduleRef(id)} already was as you passed it.${next} ${nowText(now)}`, structured);
      return result(`${scheduleRef(id)}: ${updated.changed.join(", ")}.${next} ${nowText(now)}`, structured);
    },
  });
}
