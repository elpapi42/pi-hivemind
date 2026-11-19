import { parameters } from "./shared.ts";

/** The objects scripts get from the tools, as JSON Schemas. Codemode shows them as types, with these descriptions. */

const string = (description?: string) => (description === undefined ? { type: "string" } : { type: "string", description });
const integer = (description?: string) => (description === undefined ? { type: "integer" } : { type: "integer", description });
const array = (items: object, description?: string) => (description === undefined ? { type: "array", items } : { type: "array", items, description });

const YOU = integer("This conversation's id.");
const ID = string('Workstream id, such as "ws-12".');
const STATUS = { type: "string", enum: ["open", "done"] };
const TIME = string("ISO time.");
const ERROR = (then: string) => string(`Present when the call was refused, and says why; ${then}. Check it after every call.`);
const OLDER = integer("Present when older entries exist that were not read: pass it as `before` to read on.");

const ENTRY = { n: integer("Number of the entry in the log."), at: TIME, by: integer("Id of the conversation that wrote it."), text: string() };

export const WRITE_LOG_OUTPUT = parameters(
  {
    n: integer("Number of the new entry."),
    warning: string("Present when the entry was written but is longer than it may be."),
    error: ERROR("nothing was written and `n` is absent"),
  },
  ["n", "warning", "error"],
);

export const READ_LOG_OUTPUT = parameters(
  {
    you: YOU,
    total: integer("How many entries the log has."),
    entries: array(parameters({ ...ENTRY, workstream: string('The workstream it is about, such as "ws-12", when it names one.') }, ["workstream"]), "The entries, oldest first."),
    older: OLDER,
    matchedWords: integer("Present when no entry has every word of `query`: how many of its words the entries have."),
    error: ERROR("`entries` is then empty"),
  },
  ["older", "matchedWords", "error"],
);

export const LIST_WORKSTREAMS_OUTPUT = parameters(
  {
    you: YOU,
    total: integer("How many open workstreams match; `workstreams` holds the first of them."),
    workstreams: array(
      parameters({
        id: ID,
        title: string(),
        updatedAt: string("ISO time its description, an involvement or its status last changed."),
        involved: array(integer(), "Ids of the conversations involved."),
        description: string(),
      }),
    ),
    error: ERROR("`workstreams` is then empty"),
  },
  ["error"],
);

export const READ_WORKSTREAM_OUTPUT = parameters(
  {
    you: YOU,
    workstream: parameters(
      {
        id: ID,
        title: string(),
        status: STATUS,
        updatedAt: TIME,
        description: string(),
        involved: array(
          parameters({ conversation: integer(), part: string("Its own account of its part."), since: TIME }),
          "Every conversation involved, earliest first.",
        ),
        entries: array(parameters(ENTRY), "The newest log entries about it, oldest first."),
        older: OLDER,
      },
      ["older"],
    ),
    error: ERROR("`workstream` is then absent"),
  },
  ["workstream", "error"],
);

export const OPEN_WORKSTREAM_OUTPUT = parameters(
  {
    id: string("Id of the new workstream."),
    similar: array(parameters({ id: ID, title: string() }), "Open workstreams with similar titles."),
    error: ERROR("nothing was opened and `id` is absent"),
  },
  ["id", "error"],
);

export const UPDATE_WORKSTREAM_OUTPUT = parameters(
  {
    changed: array(string(), 'What was done, such as "rewrote the description".'),
    warning: string("Present when the outcome was written to the log but is longer than an entry may be."),
    error: ERROR("nothing changed"),
  },
  ["warning", "error"],
);

export const SEND_MESSAGE_OUTPUT = parameters(
  {
    sent: { type: "boolean" },
    error: ERROR("nothing was sent"),
  },
  ["error"],
);

const PART = parameters({ id: ID, title: string(), part: string("The conversation's own account of its part.") });

export const WHOAMI_OUTPUT = parameters(
  {
    you: YOU,
    copyOf: integer("The conversation this one started as a copy of, when it is a copy."),
    workstreams: array(PART, "The open workstreams you are involved in, most recently changed first."),
    copyOfWorkstreams: array(PART, "The open workstreams the conversation in `copyOf` is involved in."),
  },
  ["copyOf", "copyOfWorkstreams"],
);

const SCHEDULE_ID = string('Schedule id, such as "sch-3".');
const NOW = string("ISO time now, in UTC.");
const NEXT = string("ISO time of the next firing, in UTC.");

const SCHEDULE = parameters(
  {
    id: SCHEDULE_ID,
    title: string(),
    status: { type: "string", enum: ["active", "done", "cancelled"] },
    instructions: string("The text that is delivered."),
    cron: string("Present on a schedule that repeats: its cron expression, in UTC."),
    at: string("Present on a schedule that fires once: its ISO time."),
    to: integer("The conversation that receives the instructions. Absent when each firing starts a new conversation."),
    next: string("ISO time of the next firing. Absent once the schedule is done or cancelled."),
    createdBy: integer("Id of the conversation that created it."),
    createdAt: TIME,
    updatedAt: TIME,
    fired: integer("How many times it delivered its instructions."),
    last: parameters(
      {
        due: string("ISO time it was due."),
        at: string("ISO time it was delivered."),
        conversation: integer("The conversation that received the instructions."),
        error: string("Present when the instructions were not delivered, and says why."),
      },
      ["conversation", "error"],
    ),
  },
  ["cron", "at", "to", "next", "last"],
);

export const CREATE_SCHEDULE_OUTPUT = parameters(
  {
    id: string("Id of the new schedule."),
    next: NEXT,
    now: NOW,
    error: ERROR("nothing was created, and `id` and `next` are absent"),
  },
  ["id", "next", "error"],
);

export const LIST_SCHEDULES_OUTPUT = parameters({
  you: YOU,
  now: NOW,
  total: integer("How many schedules are active."),
  schedules: array(SCHEDULE, "The active schedules, the one that fires next first."),
});

export const READ_SCHEDULE_OUTPUT = parameters(
  {
    you: YOU,
    now: NOW,
    schedule: SCHEDULE,
    error: ERROR("`schedule` is then absent"),
  },
  ["schedule", "error"],
);

export const UPDATE_SCHEDULE_OUTPUT = parameters(
  {
    changed: array(string(), 'What was done, such as "changed when it fires".'),
    next: NEXT,
    now: NOW,
    error: ERROR("nothing changed"),
  },
  ["next", "error"],
);

export const CANCEL_SCHEDULE_OUTPUT = parameters(
  {
    cancelled: { type: "boolean" },
    error: ERROR("nothing was cancelled"),
  },
  ["error"],
);
