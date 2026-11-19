import { defineDocFamily, type AgentState, type ConversationId, type Tx } from "@earendil-works/pi-durable";
import { asConversationId, checkpointWhen, IndexDoc, type Index } from "./board.ts";
import { nextAfter, parseCron } from "./cron.ts";

/*
 * A schedule belongs to all the conversations. Each is one document, `hivemind.schedule`, keyed by its id; the index
 * (`board.ts`) has the next id and a row for each active one.
 *
 * Each active schedule has a timer, a durable task that sleeps until the next firing (`timer.ts`). Every task has a
 * conversation, so the timers are background tasks of one conversation that exists for nothing else, the holder. No
 * person and no other conversation works in it, so nothing that stops a conversation stops the schedules. The
 * schedule says which timer is its own with `armed`, so a timer that wakes after the schedule was changed or
 * cancelled knows that it is no longer needed.
 */

export type ScheduleStatus = "active" | "done" | "cancelled";

/** What a conversation that a schedule starts is given: the model and the working folder of the conversation that created the schedule. */
export type ScheduleAgent = Pick<AgentState, "model" | "thinkingLevel" | "cwd">;

/** One firing, as the schedule remembers its last. */
export type Firing = {
  /** When it was due. */
  due: number;
  /** When it was delivered, later than `due` when the process was not running then. */
  at: number;
  /** The conversation that received the instructions. */
  conversation?: number;
  /** Why the instructions were not delivered, when they were not. */
  error?: string;
};

/** Instructions that are delivered at a time: to one conversation, or to a new one at each firing. */
export type Schedule = {
  id: number;
  /** One line that says what the schedule is for. */
  title: string;
  /** The text that is delivered. */
  instructions: string;
  /** A recurring schedule: a cron expression of five fields, in UTC. */
  cron?: string;
  /** A one-time schedule: its time. */
  at?: number;
  /** The conversation that receives the instructions. Absent: each firing starts a new conversation. */
  to?: number;
  status: ScheduleStatus;
  createdAt: number;
  createdBy: number;
  updatedAt: number;
  updatedBy: number;
  agent: ScheduleAgent;
  /** When it fires next; absent once it is done or cancelled. */
  next?: number;
  /** Counts the timers started for it. Only the timer that carries this number may fire it. */
  armed: number;
  /** How many times it delivered its instructions. */
  fired: number;
  last?: Firing;
};

type Seed = Pick<Schedule, "id" | "title" | "instructions" | "agent"> & { at: number; by: number };

export const ScheduleDoc = defineDocFamily<Schedule, Seed>({
  kind: "hivemind.schedule",
  version: 1,
  scope: "session",
  family: true,
  initial: (seed) => ({
    id: seed.id,
    title: seed.title,
    instructions: seed.instructions,
    status: "active",
    createdAt: seed.at,
    createdBy: seed.by,
    updatedAt: seed.at,
    updatedBy: seed.by,
    agent: seed.agent,
    armed: 0,
    fired: 0,
  }),
  checkpointWhen,
});

/** Whether a schedule has this id. Ids are given out in order and never taken back, so no document is read. */
export const scheduleExists = (index: Pick<Index, "nextSchedule"> | undefined, id: number): boolean =>
  index !== undefined && Number.isInteger(id) && id >= 1 && id < index.nextSchedule;

/** Create a schedule with its id. The caller sets when it fires and starts its timer in the same commit. */
export async function createSchedule(tx: Tx, input: Omit<Seed, "id">): Promise<Schedule> {
  const index = await tx.doc(IndexDoc);
  const id = index.nextSchedule++;
  return tx.doc(ScheduleDoc, String(id), { ...input, id });
}

/** The schedule to change, or `undefined` when no schedule has this id. Asking never creates one. */
export async function scheduleForUpdate(tx: Tx, id: number): Promise<Schedule | undefined> {
  if (!scheduleExists(await tx.doc(IndexDoc), id)) return undefined;
  // The seed is only used for an absent document, which the id rules out.
  return tx.doc(ScheduleDoc, String(id), { id, title: "", instructions: "", agent: {}, at: 0, by: 0 });
}

/** Make the index follow the schedule: its row while it is active, no row after. Call it in the commit that changed the schedule. */
export async function follow(tx: Tx, schedule: Schedule): Promise<void> {
  const index = await tx.doc(IndexDoc);
  if (schedule.status === "active" && schedule.next !== undefined) {
    index.schedules[String(schedule.id)] = { id: schedule.id, title: schedule.title, next: schedule.next };
  } else {
    delete index.schedules[String(schedule.id)];
  }
}

/**
 * The conversation that holds the timers, created when the first schedule needs it. It is owned by nobody, has no
 * model and is given no input: it exists so that the timers have a conversation that nothing stops.
 */
export async function holder(tx: Tx): Promise<ConversationId> {
  const index = await tx.doc(IndexDoc);
  if (index.holder === undefined) index.holder = (await tx.createConversation({ ownership: { kind: "ownerless" } })).id;
  return asConversationId(index.holder);
}

/**
 * Move a schedule on after a firing. A recurring one gets its next time, counted from now: firings that were missed
 * while the process was not running are not made up for. A one-time one is done.
 */
export function advance(schedule: Schedule, now: number): void {
  const cron = schedule.cron === undefined ? undefined : parseCron(schedule.cron);
  const next = cron === undefined || typeof cron === "string" ? undefined : nextAfter(cron, now);
  if (next === undefined) {
    schedule.status = "done";
    delete schedule.next;
  } else {
    schedule.next = next;
  }
}
