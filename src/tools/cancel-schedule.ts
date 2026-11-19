import { defineTool } from "@earendil-works/pi-durable";
import { appendEntry } from "../board.ts";
import { LIMITS, type HivemindConfig } from "../config.ts";
import { TOOL_DESCRIPTIONS } from "../prompts.ts";
import { clip, scheduleRef } from "../render.ts";
import { follow, scheduleForUpdate } from "../schedules.ts";
import { noSchedule } from "./read-schedule.ts";
import { CANCEL_SCHEDULE_OUTPUT } from "./schemas.ts";
import { failure, parameters, result, SCHEDULE_PARAMETER, toScheduleId } from "./shared.ts";

export const CANCEL_SCHEDULE_TOOL = "hivemind_cancel_schedule";

export function cancelScheduleTool(config: HivemindConfig) {
  return defineTool({
    name: CANCEL_SCHEDULE_TOOL,
    description: TOOL_DESCRIPTIONS.cancelSchedule,
    parameters: parameters({ schedule: SCHEDULE_PARAMETER }),
    structuredOutputSchema: CANCEL_SCHEDULE_OUTPUT,
    executionMode: "sequential",
    execute: async (args, api, context) => {
      const refuse = (error: string) => failure(error, { cancelled: false });
      const self = api.conversationId as number;
      const id = toScheduleId((args as { schedule?: unknown }).schedule);
      if (Number.isNaN(id)) return refuse('`schedule` must be a schedule id such as "sch-3".');

      const cancelled = await api.commit(async (tx) => {
        const schedule = await scheduleForUpdate(tx, id);
        if (schedule === undefined) return { error: noSchedule(id) };
        if (schedule.status !== "active") return { error: `${scheduleRef(id)} ${schedule.status === "done" ? "is done: it fired and does not fire again" : "was already cancelled"}.` };
        schedule.status = "cancelled";
        delete schedule.next;
        schedule.updatedAt = api.now();
        schedule.updatedBy = self;
        // Its timer stops when it wakes, because the schedule is no longer active.
        await follow(tx, schedule);
        await appendEntry(tx, config, { by: self, at: api.now(), text: clip(`Cancelled ${scheduleRef(id)}: ${schedule.title}`, LIMITS.entry) });
        return { title: schedule.title };
      }, context);
      if (cancelled.error !== undefined) return refuse(cancelled.error);
      return result(`Cancelled ${scheduleRef(id)} · ${cancelled.title}. It does not fire again.`, { cancelled: true });
    },
  });
}
