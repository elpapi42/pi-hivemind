import type { ToolExecutionResult } from "@earendil-works/pi-durable";
import { DirectoryDoc, IndexDoc, LogPageDoc, WorkstreamDoc, type Index } from "../board.ts";
import type { HivemindConfig } from "../config.ts";
import { nextAfter, parseCron, shortestGapMinutes } from "../cron.ts";
import { duration, stamp } from "../render.ts";
import { ScheduleDoc, type Schedule } from "../schedules.ts";
import type { LogSource } from "../log.ts";

type Structured = NonNullable<ToolExecutionResult["structuredOutput"]>;

/** An answer: the text for a model that calls the tool directly, the object for scripts. */
export const result = (text: string, structuredOutput: Structured): ToolExecutionResult => ({ output: [{ type: "text", text }], structuredOutput });

/**
 * A refusal that keeps the tool's object, with `error` saying why, so a script receives the object and reads `error`
 * instead of ending.
 */
export const failure = (error: string, empty: { readonly [key: string]: Structured }): ToolExecutionResult => ({
  output: [{ type: "text", text: error }],
  structuredOutput: { ...empty, error },
  isError: true,
});

/** A time as scripts get it. */
export const iso = (ms: number): string => new Date(ms).toISOString();

/** A JSON Schema object whose properties are required unless listed in `optional`. */
export function parameters(properties: Record<string, object>, optional: readonly string[] = []) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties).filter((key) => !optional.includes(key)),
    additionalProperties: false,
  } as const;
}

export const WORKSTREAM_PARAMETER = { type: ["string", "integer"], description: 'Id of the workstream: "ws-12", or the number alone.' };

/** A workstream id from "ws-12", "12" or 12; `NaN` for anything else. */
export function toWorkstreamId(value: unknown): number {
  if (typeof value === "number") return Number.isInteger(value) && value > 0 ? value : Number.NaN;
  if (typeof value !== "string") return Number.NaN;
  const digits = /^\s*(?:ws[-_ ]?|#)?(\d+)\s*$/i.exec(value)?.[1];
  return digits === undefined ? Number.NaN : Number(digits);
}

/** A conversation id as a number; models sometimes send it as a string. */
export function toConversationId(value: unknown): number {
  const id = typeof value === "number" ? value : typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : Number.NaN;
  return Number.isInteger(id) && id > 0 ? id : Number.NaN;
}

/** A text argument without surrounding space; `undefined` when it is absent or empty. */
export function toText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  return text === "" ? undefined : text;
}

/** Why a text is refused for its length, or `undefined` when it fits. */
export function tooLong(name: string, text: string | undefined, limit: number): string | undefined {
  if (text === undefined || text.length <= limit) return undefined;
  return `\`${name}\` has ${text.length} characters; the most is ${limit}. Shorten it and call again.`;
}

/** The first reason that is not `undefined`. */
export const firstReason = (...reasons: (string | undefined)[]): string | undefined => reasons.find((reason) => reason !== undefined);

/** A moment from "2026-11-17", "2026-11-17T14:30:00Z" or a number of milliseconds; `NaN` for anything else. */
export function toTime(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
  return typeof value === "string" && value.trim() !== "" ? Date.parse(value.trim()) : Number.NaN;
}

/** The committed documents of the log, as a tool reads them. */
export function sourceOf(api: { snapshot: (...args: never[]) => Promise<unknown> }, context: unknown): LogSource {
  const snapshot = api.snapshot as unknown as (...args: unknown[]) => Promise<never>;
  return {
    index: () => snapshot(IndexDoc, context),
    page: (number) => snapshot(LogPageDoc, String(number), context),
    piece: (number) => snapshot(DirectoryDoc, String(number), context),
    workstream: (id) => snapshot(WorkstreamDoc, String(id), context),
  };
}

export const SCHEDULE_PARAMETER = { type: ["string", "integer"], description: 'Id of the schedule: "sch-3", or the number alone.' };

/** A schedule id from "sch-3", "3" or 3; `NaN` for anything else. */
export function toScheduleId(value: unknown): number {
  if (typeof value === "number") return Number.isInteger(value) && value > 0 ? value : Number.NaN;
  if (typeof value !== "string") return Number.NaN;
  const digits = /^\s*(?:sch[-_ ]?|#)?(\d+)\s*$/i.exec(value)?.[1];
  return digits === undefined ? Number.NaN : Number(digits);
}

/**
 * A moment in UTC from "2026-11-19T14:30:00Z", "2026-11-19 14:30" or "2026-11-19"; `NaN` for anything else. A time
 * without a zone is UTC, never the zone of the machine. A time with an offset is taken as written.
 */
export function toUtcTime(value: unknown): number {
  if (typeof value !== "string") return Number.NaN;
  let text = value.trim().replace(/\s*(?:UTC|GMT)$/i, "Z").replace(/^(\d{4}-\d\d-\d\d)\s+/, "$1T");
  if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/i.test(text)) return Number.NaN;
  if (/^\d{4}-\d\d-\d\d$/.test(text)) text += "T00:00:00Z";
  else if (!/(Z|[+-]\d\d:?\d\d)$/i.test(text)) text += "Z";
  return Date.parse(text);
}

/** The current time as a tool answer states it, so the caller can check a time it scheduled. */
export const nowText = (now: number): string => `The time now is ${stamp(now)} UTC.`;

export type When = { cron: string; next: number } | { at: number; next: number };

/**
 * When a schedule fires, from the `cron` and the `at` of a call, of which exactly one is given: the first firing with
 * it, or a sentence that says why it is refused.
 */
export function toWhen(input: { cron?: unknown; at?: unknown }, now: number, config: Pick<HivemindConfig, "minScheduleMinutes">): When | string {
  const given = (value: unknown) => value !== undefined && value !== null;
  if (given(input.cron) && given(input.at)) return "Pass `cron` for a schedule that repeats, or `at` for one that fires once, not both.";
  if (given(input.cron)) {
    if (typeof input.cron !== "string") return "`cron` must be a cron expression of five fields, as text.";
    const cron = parseCron(input.cron);
    if (typeof cron === "string") return cron;
    const next = nextAfter(cron, now);
    if (next === undefined) return `The cron expression "${cron.text}" never fires. Check the day of the month and the month.`;
    const gap = shortestGapMinutes(cron);
    if (gap < config.minScheduleMinutes) {
      return `The cron expression "${cron.text}" fires ${gap === 1 ? "every minute" : `${gap} minutes apart`} at its shortest. A schedule may fire every ${config.minScheduleMinutes} minutes at most. Use an expression that fires less often.`;
    }
    return { cron: cron.text, next };
  }
  const at = toUtcTime(input.at);
  if (Number.isNaN(at)) return '`at` must be a time in UTC, such as "2026-11-19T14:30:00Z".';
  if (at <= now) return `\`at\` is ${stamp(at)} UTC, which is not in the future. ${nowText(now)}`;
  return { at, next: at };
}

/** How far away the next firing is, as a tool answer states it. */
export const nextText = (next: number, now: number): string => `${stamp(next)} UTC, in ${duration(next - now)}`;

/** A schedule as scripts get it. */
export function scheduleObject(schedule: Schedule) {
  const last = schedule.last;
  return {
    id: `sch-${schedule.id}`,
    title: schedule.title,
    status: schedule.status,
    instructions: schedule.instructions,
    ...(schedule.cron === undefined ? {} : { cron: schedule.cron }),
    ...(schedule.at === undefined ? {} : { at: iso(schedule.at) }),
    ...(schedule.to === undefined ? {} : { to: schedule.to }),
    ...(schedule.next === undefined ? {} : { next: iso(schedule.next) }),
    createdBy: schedule.createdBy,
    createdAt: iso(schedule.createdAt),
    updatedAt: iso(schedule.updatedAt),
    fired: schedule.fired,
    ...(last === undefined
      ? {}
      : {
          last: {
            due: iso(last.due),
            at: iso(last.at),
            ...(last.conversation === undefined ? {} : { conversation: last.conversation }),
            ...(last.error === undefined ? {} : { error: last.error }),
          },
        }),
  };
}

/** The committed documents of the schedules, as a tool reads them. */
export function schedulesOf(api: { snapshot: (...args: never[]) => Promise<unknown> }, context: unknown) {
  const snapshot = api.snapshot as unknown as (...args: unknown[]) => Promise<never>;
  return {
    index: (): Promise<Index | undefined> => snapshot(IndexDoc, context),
    schedule: (id: number): Promise<Schedule | undefined> => snapshot(ScheduleDoc, String(id), context),
  };
}
