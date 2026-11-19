import { defineTool } from "@earendil-works/pi-durable";
import { TOOL_DESCRIPTIONS } from "../prompts.ts";
import { scheduleRef, scheduleText } from "../render.ts";
import { scheduleExists } from "../schedules.ts";
import { READ_SCHEDULE_OUTPUT } from "./schemas.ts";
import { failure, iso, nowText, parameters, result, SCHEDULE_PARAMETER, scheduleObject, schedulesOf, toScheduleId } from "./shared.ts";

export const READ_SCHEDULE_TOOL = "hivemind_read_schedule";

/** What a tool says when no schedule has the id it was given. */
export const noSchedule = (id: number): string => `There is no schedule ${scheduleRef(id)}. Call hivemind_list_schedules to see the active ones.`;

export function readScheduleTool() {
  return defineTool({
    name: READ_SCHEDULE_TOOL,
    description: TOOL_DESCRIPTIONS.readSchedule,
    parameters: parameters({ schedule: SCHEDULE_PARAMETER }),
    structuredOutputSchema: READ_SCHEDULE_OUTPUT,
    replay: "safe",
    execute: async (args, api, context) => {
      const self = api.conversationId as number;
      const now = api.now();
      const refuse = (error: string) => failure(error, { you: self, now: iso(now) });
      const id = toScheduleId((args as { schedule?: unknown }).schedule);
      if (Number.isNaN(id)) return refuse('`schedule` must be a schedule id such as "sch-3".');
      const source = schedulesOf(api, context);
      const schedule = scheduleExists(await source.index(), id) ? await source.schedule(id) : undefined;
      if (schedule === undefined) return refuse(noSchedule(id));
      return result(`${scheduleText(schedule, now, self)}\n\n${nowText(now)}`, { you: self, now: iso(now), schedule: scheduleObject(schedule) });
    },
  });
}
