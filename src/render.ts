import type { OpenRow, Workstream } from "./board.ts";
import type { Found } from "./log.ts";
import type { Schedule } from "./schedules.ts";

/** A time as the model reads it: UTC, to the minute. */
export const stamp = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** A workstream id as the model reads and writes it. */
export const ref = (id: number): string => `ws-${id}`;

export const clip = (text: string, limit: number): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= limit ? line : `${line.slice(0, limit - 1).trimEnd()}…`;
};

const involvedList = (conversations: readonly number[], self: number): string =>
  conversations.length === 0 ? "nobody" : conversations.map((id) => (id === self ? `${id} (you)` : String(id))).join(", ");

/** One entry of the log, on one line. `named` is false when every entry shown is about the same workstream. */
export function entryText(entry: Found, self: number, named = true): string {
  const who = entry.by === self ? `conversation ${entry.by} (you)` : `conversation ${entry.by}`;
  const about = named && entry.workstream !== undefined ? ` · ${ref(entry.workstream)}` : "";
  return `${entry.n} · ${stamp(entry.at)} · ${who}${about} · ${entry.text}`;
}

/** One open workstream of a list: enough to decide whether to read it. */
export function rowText(row: OpenRow, description: string, self: number): string {
  return [`${ref(row.id)} · ${row.title}`, `  Changed ${stamp(row.updatedAt)} UTC · involved: ${involvedList(row.involved, self)}`, `  ${clip(description, 280)}`].join("\n");
}

/** A whole workstream, with the newest of the log entries that name it. `older` is set when earlier entries exist. */
export function workstreamText(workstream: Workstream, entries: readonly Found[], older: number | undefined, self: number): string {
  const lines = [
    `${ref(workstream.id)} · ${workstream.title} · ${workstream.status}`,
    `Opened ${stamp(workstream.openedAt)} UTC by conversation ${workstream.openedBy} · changed ${stamp(workstream.updatedAt)} UTC` +
      (workstream.closedAt === undefined ? "" : ` · marked done ${stamp(workstream.closedAt)} UTC`),
    "",
    "Description:",
    workstream.description,
  ];

  lines.push("", "Involved:");
  for (const involvement of Object.values(workstream.involved).sort((a, b) => a.since - b.since)) {
    const who = involvement.conversation === self ? `conversation ${involvement.conversation} (you)` : `conversation ${involvement.conversation}`;
    lines.push(`- ${who}, since ${stamp(involvement.since)}: ${involvement.text}`);
  }

  lines.push("", entries.length === 0 ? "Log entries: no earlier entries." : "Log entries, oldest first:");
  for (const entry of entries) lines.push(entryText(entry, self, false));
  if (older !== undefined) lines.push("", `Older entries exist. Call hivemind_read_workstream with before ${older} to see them.`);
  return lines.join("\n");
}

/** A message as the conversation that receives it reads it. */
export function envelope(message: { from: number; workstream?: number; reply: boolean; text: string }): string {
  const about = message.workstream === undefined ? "" : ` workstream="${ref(message.workstream)}"`;
  return `<hivemind-message from="${message.from}"${about} reply="${message.reply ? "expected" : "not expected"}">\n${message.text}\n</hivemind-message>`;
}

/** A schedule id as the model reads and writes it. */
export const scheduleRef = (id: number): string => `sch-${id}`;

/** A length of time in words, such as "30 minutes" or "1 hour 20 minutes": to the minute below two days, to the hour above. */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(minutes % 60, "minute")}`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? plural(days, "day") : `${plural(days, "day")} ${plural(hours % 24, "hour")}`;
}

/** When a schedule fires, as its own words: the cron expression, or the one time. */
export const whenText = (schedule: Pick<Schedule, "cron" | "at">): string =>
  schedule.cron !== undefined ? `cron "${schedule.cron}" (UTC)` : `once at ${stamp(schedule.at ?? 0)} UTC`;

/** Who receives a schedule's instructions. */
export const targetText = (schedule: Pick<Schedule, "to">, self: number): string =>
  schedule.to === undefined ? "a new conversation at each firing" : schedule.to === self ? `conversation ${schedule.to} (you)` : `conversation ${schedule.to}`;

const lastText = (schedule: Schedule): string => {
  const last = schedule.last;
  if (last === undefined) return "It has not fired yet.";
  const where = last.conversation === undefined ? "" : ` to conversation ${last.conversation}`;
  return last.error === undefined ? `Last fired ${stamp(last.at)} UTC${where}.` : `Last firing, due ${stamp(last.due)} UTC, failed: ${last.error}`;
};

/** One active schedule of a list: enough to decide whether to read or change it. */
export function scheduleRowText(schedule: Schedule, now: number, self: number): string {
  const next = schedule.next === undefined ? "" : ` · next ${stamp(schedule.next)} UTC, in ${duration(schedule.next - now)}`;
  return [
    `${scheduleRef(schedule.id)} · ${schedule.title}`,
    `  ${whenText(schedule)}${next} · for ${targetText(schedule, self)}`,
    `  Created by conversation ${schedule.createdBy}${schedule.createdBy === self ? " (you)" : ""}. ${lastText(schedule)}`,
    `  ${clip(schedule.instructions, 280)}`,
  ].join("\n");
}

/** A whole schedule. */
export function scheduleText(schedule: Schedule, now: number, self: number): string {
  const who = (conversation: number) => (conversation === self ? `conversation ${conversation} (you)` : `conversation ${conversation}`);
  const lines = [
    `${scheduleRef(schedule.id)} · ${schedule.title} · ${schedule.status}`,
    `Created ${stamp(schedule.createdAt)} UTC by ${who(schedule.createdBy)} · changed ${stamp(schedule.updatedAt)} UTC by ${who(schedule.updatedBy)}`,
    `Fires: ${whenText(schedule)}`,
    `For: ${targetText(schedule, self)}`,
  ];
  if (schedule.next !== undefined) lines.push(`Next: ${stamp(schedule.next)} UTC, in ${duration(schedule.next - now)}`);
  lines.push(`Fired ${schedule.fired} time${schedule.fired === 1 ? "" : "s"}. ${lastText(schedule)}`, "", "Instructions:", schedule.instructions);
  return lines.join("\n");
}

const attribute = (text: string): string => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** A schedule's instructions as the conversation that receives them reads them. `due` and `fired` differ when the firing is late. */
export function scheduleEnvelope(schedule: Schedule, due: number, fired: number): string {
  const when = schedule.cron === undefined ? "" : ` cron="${attribute(schedule.cron)}"`;
  return `<hivemind-schedule id="${scheduleRef(schedule.id)}" title="${attribute(schedule.title)}"${when} due="${stamp(due)} UTC" fired="${stamp(fired)} UTC" created-by="${schedule.createdBy}">\n${schedule.instructions}\n</hivemind-schedule>`;
}

/** When a schedule fires and who receives it, short, for a log entry. */
export const scheduleBrief = (schedule: Pick<Schedule, "cron" | "at" | "to">): string =>
  `${schedule.cron !== undefined ? `cron "${schedule.cron}" UTC` : `once at ${stamp(schedule.at ?? 0)} UTC`}, for ${schedule.to === undefined ? "a new conversation" : `conversation ${schedule.to}`}`;
