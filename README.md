# Hivemind

Hivemind makes the conversations of one [Pi Durable](https://github.com/earendil-works/pi) agent work as a collective and present as one individual.

This repository is the Pi Durable extension, `pi-hivemind`. It is experimental.

## The idea

An agent that many people reach from many places runs as many conversations: one per chat channel, per ticket, per review. Each has its own memory, and none knows what the others do. To the people who talk to it, the agent then feels like several strangers who share a name. It asks again what it was already told, it does the same work twice, and it cannot say what it is doing elsewhere.

Hivemind gives the conversations four things, and a way of working with them:

- **A log.** Every conversation writes what it does to one shared log, while it does it: a request that arrived, a decision, a promise, something it changed. Reading the log is the cheap way to know the state of the hive.
- **Workstreams.** Work that needs more than log entries gets a workstream: a description that is the brief of the work, and the conversations that have a part in it. Its history is the log entries that name it.
- **Direct messages.** Any conversation can send a message to another: to ask for a report, to change the course of its work, or to pass on what a person said.
- **Schedules.** Any conversation can have instructions delivered at a time, once or again and again: to a conversation it names, or to a new one at each firing.
- **An operating mindset.** A prompt section explains the environment the conversations live in. Inside, they are a collective that keeps itself aligned. Outside, they are one individual that says "I" about all of its work.

The extension names no chat, ticket or code hosting service. It knows only conversations, log entries, workstreams, messages and schedules, so it works in any harness.

## The log

An entry is one fact in at most 200 characters, about 50 tokens. A model cannot count characters exactly, so the tool keeps an entry that is up to 40 characters over and tells its writer. A longer one is refused, and the refusal gives the length that was sent and the most allowed. It has the time, the conversation that wrote it, and the workstream it is about when there is one. Its number is its place in the log.

This is how a conversation reads the log:

```
3 entries, oldest first. The log has 4812.

4810 · 2026-11-17 16:02 · conversation 58 · ws-12 · Ana from finance asks in the billing channel when the invoice export ships. I am checking.
4811 · 2026-11-17 16:03 · conversation 31 · ws-12 · Added the tax id column to the plan. Waiting for the full column list.
4812 · 2026-11-17 16:05 · conversation 77 (you) · Told Luis in a direct message that the test database is refreshed every night.
```

A read gives the newest 100 entries, or those of one conversation, one workstream or a period, or those that have the words of a query. An entry is short on purpose: a full read of 100 is about 6,500 tokens at most.

## Workstreams

A workstream is a piece of work with an outcome that needs more than log entries can hold.

| Part | What it is |
| --- | --- |
| Title | Short and stable |
| Description | The brief of the work, written so that a conversation that has read nothing else could continue the work from it alone: the request in the asker's words, done when, the state as exact facts (checked apart from suspected), what was done, dead ends, next steps, pointers. It is rewritten whole when the state changes and when a conversation steps away from the work. It has no length limit. Writing it never replaces a log entry. |
| Involved | Each conversation that has a part in the work, by id, with its own account of that part |
| Status | Open or done. Marking a workstream done needs its outcome: one fact that says how the work ended. It is written to the log as the closing entry, so the end of a workstream is part of its history and not a field of its own. |
| Entries | The log entries that name it. Any conversation can write one, also one that has no part in the work. |

This is how a conversation reads one:

```
ws-12 · Bulk invoice export · open
Opened 2026-11-12 09:00 UTC by conversation 31 · changed 2026-11-14 16:40 UTC

Description:
Request: Ana from finance, in the billing channel: "a CSV of all invoices of a month, for the accountant".
Done when: finance downloads the month's CSV from the invoices screen and the accountant accepts it.
State: backend merged (export query with tax id, tests pass); the screen is in review.
Next: the full column list from finance (asked Ana), then merge the screen.
Pointers: export query in billing/export.ts, screen review in the frontend repository.

Involved:
- conversation 31, since 2026-11-12 09:00: Plans and implements the feature.

Log entries, oldest first:
1204 · 2026-11-12 09:00 · conversation 31 · Opened ws-12: Bulk invoice export
1377 · 2026-11-13 11:20 · conversation 31 · Backend of the invoice export merged.
4810 · 2026-11-17 16:02 · conversation 58 · Ana from finance asks in the billing channel when the invoice export ships. I am checking.
4811 · 2026-11-17 16:03 · conversation 31 · Added the tax id column to the plan. Waiting for the full column list.
```

A conversation changes a workstream (its description, its status) only after it has recorded its own part in it. The extension writes the entries that say a workstream was opened, closed or reopened: "Opened ws-12: Bulk invoice export", and at the end "Closed ws-12: Shipped with the tax id column. Finance confirmed the file.", where the text after the id is the outcome the closing conversation gave.

A done workstream is no longer listed. It is still read by its id, its conversations can still be asked about it, and the log says when and under which id it ended.

## Storage

Pi Durable reads a document only by its exact address, and always whole; it cannot list or search documents. So no document of Hivemind grows with history:

| Document | Key | Holds | Size |
| --- | --- | --- | --- |
| `hivemind.index` | Single document | The number of the newest log page, the next workstream id, and one small row for each open workstream: id, title, time of the last change, conversations involved. For the schedules: the next schedule id, one small row for each active schedule (id, title, next firing), and the id of the conversation that holds the timers. | Follows the open work and the active schedules |
| `hivemind.log` | Page number | One page of the log: 200 entries | At most about 64 KB; a full page never changes |
| `hivemind.directory` | Piece number | For each of 200 log pages: the time of its first entry and the conversations that wrote on it | At most about 30 KB |
| `hivemind.workstream` | Workstream id | The whole workstream, and the numbers of the log pages that hold its entries | Follows its own texts |
| `hivemind.schedule` | Schedule id | The whole schedule: its instructions, when it fires, who receives it, and its last firing | Follows its own texts |

How things are found:

| To find | Path |
| --- | --- |
| The newest entries | The index names the newest page |
| An entry by its number | Entry `n` is on page `floor((n - 1) / 200)` |
| The entries of a period | Pages are in time order, so a binary search over the directory finds the page of a moment |
| The entries of a conversation | The directory names the pages a conversation wrote on; the others are not read |
| The entries of a workstream | The workstream names its pages |
| Open workstreams, by title or by conversation | The index |
| A done workstream | By its id, which its entries in the log carry |
| Active schedules | The index |
| A schedule that is done or was cancelled | By its id, which its entries in the log carry |
| Entries by their words | No index: pages are read newest first, at most 50 for each call, and the answer says where to read on |

An entry is written in one commit: it goes on the newest page; the directory changes when a conversation first appears on a page, the index when a page starts, and a workstream when it first appears on a page. Pi Durable runs the commits of a harness one after the other, so entries from many conversations never collide.

Measured on SQLite storage: an entry is written in about 0.13 ms, the same at any size of the log, and 50 writers at once lose nothing. The earlier design kept a row for every workstream in the index; with 1,000,000 workstreams every change to one took 250 ms and stopped every other commit meanwhile, which is why the index now holds only the open ones.

## Messages

`hivemind_send_message` sends a text to one conversation by its id. A conversation that is working receives it after its current tool round, and goes on with it in view. An idle conversation is woken by it and starts a run, however old the conversation is. The call returns at once. An answer comes back the same way, as a message that the first conversation receives or is woken by.

A message arrives as a user message in this form:

```
<hivemind-message from="31" workstream="ws-12" reply="expected">
Where does the export stand? A person in finance asks whether it ships this week.
</hivemind-message>
```

The extension never decides who gets a message. The sender reads in the log and in the workstreams who does what, and chooses.

## Schedules

A schedule is instructions that are delivered at a time. It belongs to all the conversations, not to the one that created it: any conversation can read, change or cancel any schedule.

| Part | What it is |
| --- | --- |
| Title | One line that says what the schedule is for |
| Instructions | The text that is delivered. It must stand alone. |
| When | `cron` for a schedule that repeats: a cron expression of five fields. Or `at` for one that fires once. |
| Receiver | A conversation, by its id, which may be the one that created the schedule. Or none: each firing then starts a new conversation. |
| Status | Active, done (it fired once and does not fire again) or cancelled |

Every time is UTC, with no setting for another zone. The conversations convert to and from a person's local time when they talk to people.

A cron expression has the usual five fields: minute, hour, day of the month, month, day of the week. Each takes `*`, numbers, ranges, steps and lists; months and days of the week also take their English three-letter names. An expression that fires more often than every 5 minutes (`minScheduleMinutes`) is refused. So is one that never fires, such as 31 February.

When a schedule fires:

- **With a receiver,** the instructions are delivered as a message is. A conversation that is working receives them after its current tool round. An idle one is woken and starts a run.
- **Without a receiver,** a new conversation is created and given the instructions. It gets the model and the working folder of the conversation that created the schedule, and the harness's default selection of extensions. It belongs to no other conversation and is a copy of none, so it knows only what the instructions say.

The instructions arrive as a user message in this form. `fired` is later than `due` when the firing was late:

```
<hivemind-schedule id="sch-3" title="Morning error review" cron="0 13 * * *" due="2026-11-19 13:00 UTC" fired="2026-11-19 13:00 UTC" created-by="31">
Read the errors of the last day. Report in the alerts channel only if one is new.
</hivemind-schedule>
```

Creating, changing and cancelling a schedule each write an entry to the log. A firing writes none: a schedule that fires every 5 minutes would write 288 entries a day. The conversation that receives the instructions logs what it does, as for any request. The schedule keeps its last firing: when it was due, when it was delivered, and to which conversation.

### Timers

Each active schedule has a timer: a durable task of Pi Durable that sleeps until the next firing, delivers the instructions, and sleeps again. This is the only background work of the extension.

- **The sleep is stored.** It continues after a restart of the process.
- **A firing that was missed is made once.** When the process was not running at the time, the schedule fires as soon as it runs again. However many firings of a repeating schedule were missed, it fires once, and its next firing is counted from then.
- **A change of the time starts a new timer.** The schedule names its timer with a number. A timer that wakes and finds another number, or a schedule that is no longer active, ends without firing.
- **Stopping a conversation does not stop a schedule.** Every task of Pi Durable has a conversation, and a host can stop a conversation together with its background tasks. So the timers do not live in the conversations that create schedules. The first schedule creates one conversation for them, the holder: it is owned by nobody, has no model, and is given no input. Its id is in the index. No person and no other conversation works in it, so nothing that stops a conversation reaches the timers. If the holder itself is stopped with its background work, each timer starts its own replacement.
- **A delivery is not repeated.** It carries a request id made of the schedule and the time it was due, so a rerun after a crash delivers nothing twice.

## Tools

| Tool | What it does | What a script gets |
| --- | --- | --- |
| `hivemind_write_log` | Adds one entry to the log: `text`, and `workstream` when it is about one | `{ n?, warning?, error? }` |
| `hivemind_read_log` | Reads the log: the newest 100 entries, or those that pass `conversation`, `workstream`, `from`, `to` and `query`; `before` reads further back | `{ you, total, entries: [{ n, at, by, workstream?, text }], older?, matchedWords? }` |
| `hivemind_list_workstreams` | Lists the open workstreams. `query` looks in the titles; `conversation` filters. | `{ you, total, workstreams: [{ id, title, updatedAt, involved, description }] }` |
| `hivemind_read_workstream` | Shows one workstream in full, open or done, with the newest 20 of its entries; `before` reads further back | `{ you, workstream?: { id, title, status, updatedAt, description, involved: [{ conversation, part, since }], entries: [{ n, at, by, text }], older? } }` |
| `hivemind_open_workstream` | Opens a workstream and records the caller as involved. It names open workstreams with similar titles, so a duplicate is noticed at once. | `{ id, similar: [{ id, title }] }` |
| `hivemind_update_workstream` | Rewrites the description, sets the caller's involvement, marks the workstream done with its `outcome`, or reopens it | `{ changed: string[], warning? }` |
| `hivemind_send_message` | Sends a message to another conversation | `{ sent }` |
| `hivemind_create_schedule` | Creates a schedule: `title`, `instructions`, `cron` or `at`, and `to` when one conversation receives it | `{ id?, next?, now }` |
| `hivemind_list_schedules` | Lists the active schedules, the one that fires next first | `{ you, now, total, schedules: [schedule] }` |
| `hivemind_read_schedule` | Shows one schedule in full, whatever its status | `{ you, now, schedule?: { id, title, status, instructions, cron?, at?, to?, next?, createdBy, createdAt, updatedAt, fired, last?: { due, at, conversation?, error? } } }` |
| `hivemind_update_schedule` | Changes the title, the instructions, the time or the receiver of an active schedule. `to: null` makes each firing start a new conversation. | `{ changed: string[], next?, now }` |
| `hivemind_cancel_schedule` | Cancels an active schedule | `{ cancelled }` |
| `hivemind_whoami` | Tells the caller its own conversation id and the open workstreams it is involved in | `{ you, workstreams: [{ id, title, part }], copyOf?, copyOfWorkstreams? }` |

Every tool declares its object as structured output, so codemode scripts receive it and the codemode section shows its type; a model that calls a tool directly reads text. Times are ISO strings. Each tool checks what it is asked and refuses with an explanation. No refusal ends a script: in the object, `error` says why, and the script goes on. Every description tells the caller to check `error` after the call, because a refusal that is not read is, for a log entry, an entry the log never gets. Asking for a workstream or a schedule that does not exist creates nothing.

Every answer of a schedule tool states the time now, as `now` and in its text, and a new or changed schedule states its next firing with how far away it is. A conversation that has the time wrong sees it there: a time in the past is refused, and one that is hours off shows in the answer.

With `query`, a read of the log gives the entries that have every word, or else those that have the most, and `matchedWords` says how many. When a read stops before the start of the log, `older` is the number to pass as `before` to read on.

### A conversation's own id

A conversation should not keep its id in mind. A fork starts with the context of its parent, so an id it read there is the parent's, not its own. Hivemind therefore handles identity in three ways:

- **The tools act as the caller.** A log entry, a new workstream, an involvement and a message all carry the id of the conversation that really made the call.
- **Answers mark the caller:** the text marks it as "(you)", and the objects carry its id as `you`.
- **`hivemind_whoami` gives the id on request,** with the open workstreams the caller is involved in. For a fork it also names the parent and says that the work from before the fork is recorded under the parent.

A fork that changes a workstream its parent is involved in is told so, and asked for its own involvement.

The prompt section does not give the id either: a fork must be sent the same system prompt as its parent to read the parent's provider cache, so the section is the same text for every conversation.

## What the conversations are told

The prompt section is [`PROMPT.md`](PROMPT.md). The tools are the code-mode namespace `hivemind` ("The shared log, workstreams, messages and schedules of this agent's conversations."): code mode's own section lists it in one line, and a script reads the declarations with `api("hivemind")`. With `describeTools` the section also lists the tools. It is the main part of the extension, because the tools do nothing by themselves: nothing reminds a conversation. The section explains:

- **The environment.** The conversation is one of several that make up one agent, and others may be working right now.
- **The log as a way of working.** One rule: if this conversation stopped now, another must be able to answer for it and continue from the log alone. Nine moments at which to write an entry, each with an example, and four at which to read the log.
- **When work becomes a workstream,** and how to keep one current.
- **How messages work,** how to tell one from a person's input, and when not to answer.
- **How schedules work:** when to use one, that every time is UTC, the two ways a schedule delivers, and how to write instructions for a reader that has no context.
- **One individual outside.** The agent says "I" about all of its work, owns what any conversation promised, never sends a person to another conversation, and says "let me check" instead of inventing an answer.

## Install

### With Headless Pi

1. Put this folder in `<workspace>/.hpi/extensions/pi-hivemind`.
2. Add `"pi-hivemind"` to `defaultExtensions` in `<workspace>/.hpi/config.json`.
3. Restart the daemon.

The log only helps when every conversation of the harness writes to it, so enable Hivemind for all of them.

### With Pi Durable directly

```ts
import { createHivemindExtension } from "./src/index.ts";

registry.install(createHivemindExtension({ codemodeOnly: true }));
```

With code mode, the declarations of the thirteen tools take about 5,400 tokens of the `codemode` section. Its default budget is 3,000 tokens for all tools without a namespace, and the tools that do not fit are left out of the section, the largest first. Raise `inlineBudget` of the codemode extension so that every tool is listed.

## Settings

With Headless Pi, settings are read from `<workspace>/.hpi/pi-hivemind.json`. Every field is optional.

| Setting | Default | What it does |
| --- | --- | --- |
| `codemodeOnly` | false | Offer the tools only to codemode scripts, not to the model directly. Needs the codemode extension. In a script a refusal is returned as text, so the script goes on. |
| `describeTools` | false | Whether the prompt section also lists the tools: a line for each tool the model calls, then a `ts` block declaring each tool scripts call, for hosts whose code mode leaves each extension to list its own tools. Off where code mode lists the namespace and scripts use `api()`, as Pi Durable 1.9 does. |
| `readLimit` | 100 | Entries one read of the log returns when the caller names no limit. A caller can ask for up to 500. |
| `scanPages` | 50 | Most log pages one read of the log opens |
| `listLimit` | 30 | Most workstreams one list answer shows |
| `workstreamEntries` | 20 | Entries one read of a workstream shows |
| `pageSize` | 200 | Entries on one log page. It is used only when the log is created: entry numbers depend on it, so the index keeps the value from then on. |
| `piecePages` | 200 | Log pages one directory piece covers. Also fixed when the log is created. |
| `minScheduleMinutes` | 5 | The shortest time between two firings of a repeating schedule, in minutes. A cron expression that fires more often is refused. |
| `maxSchedules` | 50 | Most schedules that can be active at once. It stops a mistake where scheduled work keeps creating schedules. |

Texts have ceilings in characters: log entry 200 (up to 240 is still kept, with a warning), title 120, involvement 600, message 12000, instructions of a schedule 12000. A description has none: it is as long as the work needs, and the list shows only its first 280 characters. The outcome of a workstream is a log entry and has its ceiling. The ceiling of an entry keeps the log cheap to read. The others stop mistakes, such as a file pasted into a title.

## Limits of this version

- **It rests on the prompt.** No hook checks that a conversation wrote to the log, and no workstream closes by itself. A log that conversations neglect is wrong, and others will act on it. A workstream that is never marked done stays in the index.
- **Words have no index.** A search reads the newest 50 pages, 10,000 entries, for each call. Older entries are found with a period, or by reading on call after call.
- **A done workstream is found through the log,** not through the list. Words that are only in its description are not searched.
- **The newest 100 entries cover less time as the hive grows.** With a hundred conversations that each write once a minute, they are the last minute. The filters and the list of open workstreams then matter more than the plain read.
- **Nothing stops two conversations from answering each other forever.** Each message says whether a reply is expected, and the prompt says not to answer only to acknowledge.
- **A woken conversation pays for its whole context.** Its provider cache has usually expired.
- **A message is stored as an ordinary user message.** A program that shows the transcript shows it like a person's input, with the `<hivemind-message>` tag.
- **Conversations a task owns,** such as a subagent's, cannot be sent messages.
- **A schedule fires to the minute, in UTC only.** A cron expression has no seconds and no time zone.
- **Nothing ends a repeating schedule but a conversation.** It fires until one cancels it. The limit on active schedules stops only a runaway.
- **A conversation that a schedule starts has the default extensions of the harness.** An extension that only the creating conversation selected is not passed on.
- **The holder is an empty conversation in every list of conversations.** It has no model, so input sent to it fails.
- **A firing that is stopped half-way can leave an empty conversation.** When the holder is stopped after a timer created the new conversation and before it delivered the instructions, the timer's replacement fires again and creates another.
- **The timer of a cancelled or rescheduled schedule sleeps on** until its old time, and ends then. It costs one stored task.
- **Instructions are stored as an ordinary user message,** as messages are, with the `<hivemind-schedule>` tag.
- **The index cannot go back by itself.** The first read with this version stores the index as version 3, which adds the schedules. An earlier version of the extension then refuses to read it.
- **The first version is not carried over.** Its index and workstream documents are read as the new ones, but the log and the closing summary each workstream kept are dropped, and its done workstreams are no longer listed.
- Tested with Pi Durable 1.5.2, 1.6.0 and 1.8.0.

## Development

```sh
npm install
npm test          # tests with a fake provider
npm run typecheck
```

The code is TypeScript that Node runs directly, with no build step.

| File | What it holds |
| --- | --- |
| `PROMPT.md` | The prompt section |
| `src/index.ts` | The extension and its default export |
| `src/config.ts` | Settings, defaults and text ceilings |
| `src/board.ts` | The index, the log and the workstreams as documents, and the changes that keep them together |
| `src/schedules.ts` | The schedule documents, their rows in the index, and the conversation that holds the timers |
| `src/timer.ts` | The timer of a schedule: the durable task that sleeps, fires and sleeps again |
| `src/cron.ts` | Cron expressions: reading one, its next firing, and how often it fires |
| `src/log.ts` | Reading the log: which pages to open for a set of filters |
| `src/search.ts` | Matching the words of a query against titles and entries |
| `src/render.ts` | Entries, workstreams, schedules, lists and messages as the model reads them |
| `src/prompts.ts` | The tool descriptions, and loading the prompt section |
| `src/tools/` | The thirteen tools |
