import { configure, defineTask, type ConversationId, type Task, type Tx } from "@earendil-works/pi-durable";
import { asConversationId } from "./board.ts";
import { scheduleEnvelope } from "./render.ts";
import { advance, follow, holder, ScheduleDoc, scheduleForUpdate, type Schedule } from "./schedules.ts";

type TimerInput = {
  /** Id of the schedule. */
  schedule: number;
  /** The schedule's `armed` when this timer was started. */
  armed: number;
};

type TimerState =
  | { phase: "wait" }
  | { phase: "fire"; due: number }
  /** `to` receives the instructions; `started` says that this firing created it. */
  | { phase: "deliver"; due: number; to: number; started: boolean };

const completed = { status: "terminal", outcome: { status: "completed", result: null } } as const;
const aborted = { status: "terminal", outcome: { status: "aborted" } } as const;

/** Whether this timer is the one that fires the schedule. A timer of a schedule that was changed or cancelled since is not. */
const owns = (schedule: Schedule | undefined, input: TimerInput): schedule is Schedule & { next: number } =>
  schedule !== undefined && schedule.status === "active" && schedule.armed === input.armed && schedule.next !== undefined;

const asleep = (schedule: Schedule & { next: number }) => ({ status: "sleeping", until: schedule.next, checkpoint: { phase: "fire", due: schedule.next } }) as const;

/**
 * The timer of one schedule: it sleeps until the next firing, delivers the instructions, and sleeps again. The sleep
 * is stored, so it continues after a restart, and a firing that was due while the process was not running is made
 * as soon as it runs again.
 *
 * It is a background task of the holder, the conversation that exists only to have the timers (`schedules.ts`).
 * Nothing stops the holder in ordinary use. If it is stopped together with its background work all the same, the
 * timer starts its own replacement.
 */
export const ScheduleTimer: Task<TimerInput, TimerState, null, object> = defineTask<TimerInput, TimerState, null>({
  name: "hivemind.schedule-timer",
  version: 1,
  initial: () => ({ phase: "wait" }),
  phases: {
    wait: async (task, runtime, context) => {
      await runtime.commit(async (tx) => {
        const schedule = await scheduleForUpdate(tx, task.input.schedule);
        return owns(schedule, task.input) ? asleep(schedule) : completed;
      }, context);
    },
    fire: async (task, runtime, context) => {
      const { due } = task.state.checkpoint;
      await runtime.commit(async (tx) => {
        const schedule = await scheduleForUpdate(tx, task.input.schedule);
        if (!owns(schedule, task.input)) return completed;
        // The time was moved while this timer slept on the old one.
        if (schedule.next !== due) return asleep(schedule);
        if (schedule.to !== undefined) {
          const target = await tx.conversation(asConversationId(schedule.to));
          const reason =
            target === undefined
              ? `There is no conversation ${schedule.to}.`
              : target.owner !== undefined
                ? `Conversation ${schedule.to} belongs to a background task of another conversation and takes no input.`
                : undefined;
          if (reason === undefined) return { status: "running", checkpoint: { phase: "deliver", due, to: schedule.to, started: false } };
          schedule.last = { due, at: runtime.now(), error: reason };
          return next(tx, schedule, runtime.now());
        }
        const started = await tx.createConversation({ ownership: { kind: "ownerless" } });
        await configure(tx, started.id, schedule.agent);
        return { status: "running", checkpoint: { phase: "deliver", due, to: started.id, started: true } };
      }, context);
    },
    deliver: async (task, runtime, context) => {
      const { due, to } = task.state.checkpoint;
      let error: string | undefined;
      try {
        const schedule = await runtime.snapshot(ScheduleDoc, String(task.input.schedule), context);
        const handle = await runtime.conversation(asConversationId(to), context);
        if (schedule === undefined || handle === undefined) {
          error = `Conversation ${to} could not be reached.`;
        } else {
          // A working conversation gets it after its current tool round; an idle one starts a run on it. The request
          // id makes a rerun after a restart deliver nothing twice.
          await handle.submit(
            { type: "input", content: scheduleEnvelope(schedule as Schedule, due, runtime.now()), whenBusy: "steer", requestId: `hivemind.schedule:${task.input.schedule}:${due}` },
            context,
          );
        }
      } catch (failure) {
        error = `The instructions could not be delivered to conversation ${to}: ${failure instanceof Error ? failure.message : String(failure)}`;
        runtime.report(failure);
      }
      await runtime.commit(async (tx) => {
        const schedule = await scheduleForUpdate(tx, task.input.schedule);
        if (schedule === undefined) return completed;
        schedule.last = { due, at: runtime.now(), conversation: to, ...(error === undefined ? {} : { error }) };
        if (error === undefined) schedule.fired++;
        // It was changed or cancelled while this firing was delivered: its new timer, if it has one, goes on.
        if (!owns(schedule, task.input)) return completed;
        return next(tx, schedule, runtime.now());
      }, context);
    },
  },
  abort: async (task, runtime, context) => {
    await runtime.commit(async (tx) => {
      const schedule = await scheduleForUpdate(tx, task.input.schedule);
      if (owns(schedule, task.input)) await start(tx, task.input, runtime.conversationId);
      return aborted;
    }, context);
  },
});

/** After a firing: the next sleep of a recurring schedule, or the end of a one-time one. */
async function next(tx: Tx, schedule: Schedule, now: number) {
  advance(schedule, now);
  await follow(tx, schedule);
  return schedule.status === "active" && schedule.next !== undefined ? asleep(schedule as Schedule & { next: number }) : completed;
}

const start = (tx: Tx, input: TimerInput, owner: ConversationId) =>
  tx.createTask(ScheduleTimer, input, { ownership: { kind: "conversation" }, conversationId: owner, background: true });

/**
 * Start the timer of a schedule for its `next` as it stands, in the commit that set it. Timers started before stop
 * by themselves when they wake.
 */
export async function arm(tx: Tx, schedule: Schedule): Promise<void> {
  schedule.armed++;
  await start(tx, { schedule: schedule.id, armed: schedule.armed }, await holder(tx));
}
