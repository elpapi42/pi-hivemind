import { defineTool } from "@earendil-works/pi-durable";
import { TOOL_DESCRIPTIONS } from "../prompts.ts";
import { scheduleRowText } from "../render.ts";
import type { Schedule } from "../schedules.ts";
import { LIST_SCHEDULES_OUTPUT } from "./schemas.ts";
import { iso, nowText, parameters, result, scheduleObject, schedulesOf } from "./shared.ts";

export const LIST_SCHEDULES_TOOL = "hivemind_list_schedules";

export function listSchedulesTool() {
  return defineTool({
    name: LIST_SCHEDULES_TOOL,
    description: TOOL_DESCRIPTIONS.listSchedules,
    parameters: parameters({}),
    structuredOutputSchema: LIST_SCHEDULES_OUTPUT,
    replay: "safe",
    execute: async (_args, api, context) => {
      const self = api.conversationId as number;
      const now = api.now();
      const source = schedulesOf(api, context);
      const rows = Object.values((await source.index())?.schedules ?? {}).sort((a, b) => a.next - b.next);
      // The index holds only what orders the schedules, so each is read for the rest.
      const schedules = (await Promise.all(rows.map((row) => source.schedule(row.id)))).filter((schedule): schedule is Schedule => schedule !== undefined);
      const structured = { you: self, now: iso(now), total: schedules.length, schedules: schedules.map(scheduleObject) };
      const done = "A schedule that is done or was cancelled is not listed: read it by its id with hivemind_read_schedule.";
      if (schedules.length === 0) return result(`There are no active schedules. ${done} ${nowText(now)}`, structured);
      const head = `${schedules.length} active schedule${schedules.length === 1 ? "" : "s"}, the one that fires next first. ${nowText(now)}`;
      return result(`${head}\n\n${schedules.map((schedule) => scheduleRowText(schedule, now, self)).join("\n\n")}`, structured);
    },
  });
}
