import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AgentDoc } from "@earendil-works/pi-durable";
import { ctx, setup, START, textOf } from "./helpers.ts";

const MINUTE = 60_000;
type Setup = Awaited<ReturnType<typeof setup>>;
type Talk = Setup["conversations"][0];

/** The texts a conversation was sent by schedules. */
const delivered = async (t: Setup, conversation: Talk) => (await t.messages(conversation)).map(textOf).filter((text) => text.startsWith("<hivemind-schedule"));

test("a schedule that fires once wakes the conversation it names, and is done", async () => {
  const t = await setup({}, { clock: true });
  const [a, b] = t.conversations as [Talk, Talk];
  try {
    const created = await t.call(a, "hivemind_create_schedule", {
      title: "Check that the alarm stayed quiet",
      instructions: "The fix for the queue alarm went out at 20:35 UTC. Check that it stayed quiet since then.",
      at: "2026-11-18T21:10:00Z",
      to: Number(b.id),
    });
    assert.equal(
      created,
      `Created sch-1 · Check that the alarm stayed quiet. It delivers its instructions to conversation ${b.id}. It fires: 2026-11-18 21:10 UTC, in 30 minutes. The time now is 2026-11-18 20:40 UTC.`,
    );
    const log = await t.read();
    assert.equal(log.entries.at(-1)!.text, `Created sch-1, once at 2026-11-18 21:10 UTC, for conversation ${b.id}: Check that the alarm stayed quiet`, "the log says so");
    assert.equal(log.entries.at(-1)!.by, Number(a.id));

    const listed = await t.call(b, "hivemind_list_schedules", {});
    assert.equal(
      listed,
      [
        "1 active schedule, the one that fires next first. The time now is 2026-11-18 20:40 UTC.",
        "",
        "sch-1 · Check that the alarm stayed quiet",
        `  once at 2026-11-18 21:10 UTC · next 2026-11-18 21:10 UTC, in 30 minutes · for conversation ${b.id} (you)`,
        `  Created by conversation ${a.id}. It has not fired yet.`,
        "  The fix for the queue alarm went out at 20:35 UTC. Check that it stayed quiet since then.",
      ].join("\n"),
    );

    await t.pass(29 * MINUTE);
    assert.deepEqual(await delivered(t, b), [], "nothing before the time");
    await t.pass(MINUTE);
    assert.deepEqual(await delivered(t, b), [
      `<hivemind-schedule id="sch-1" title="Check that the alarm stayed quiet" due="2026-11-18 21:10 UTC" fired="2026-11-18 21:10 UTC" created-by="${a.id}">\nThe fix for the queue alarm went out at 20:35 UTC. Check that it stayed quiet since then.\n</hivemind-schedule>`,
    ]);
    assert.equal((await t.messages(b)).map(textOf).at(-1), "Understood.", "and the conversation ran on it");

    const schedule = (await t.schedule(1))!;
    assert.deepEqual([schedule.status, schedule.next, schedule.fired, schedule.last?.conversation, schedule.last?.error], ["done", undefined, 1, Number(b.id), undefined]);
    assert.deepEqual((await t.index())!.schedules, {}, "a done schedule leaves the index");
    assert.match(await t.call(a, "hivemind_list_schedules", {}), /^There are no active schedules\./);
    const read = await t.call(a, "hivemind_read_schedule", { schedule: "sch-1" });
    assert.match(read, /^sch-1 · Check that the alarm stayed quiet · done\n/);
    assert.match(read, new RegExp(`Fired 1 time\\. Last fired 2026-11-18 21:10 UTC to conversation ${b.id}\\.`));

    await t.pass(24 * 60 * MINUTE);
    assert.equal((await delivered(t, b)).length, 1, "it does not fire again");
  } finally {
    await t.close();
  }
});

test("a schedule without a target starts a new conversation at each firing, on the creator's model and folder", async () => {
  const t = await setup({}, { clock: true });
  const [a] = t.conversations as [Talk];
  try {
    await a.configure({ cwd: "/work" }, ctx);
    const created = await t.call(a, "hivemind_create_schedule", {
      title: "Error review",
      instructions: "Read the errors of the last ten minutes. Nobody needs a report unless one is new.",
      cron: "*/10 * * * *",
    });
    const before = await t.ids();
    assert.equal(
      created,
      "Created sch-1 · Error review. It delivers its instructions to a new conversation at each firing. First firing: 2026-11-18 20:50 UTC, in 10 minutes. The time now is 2026-11-18 20:40 UTC.",
    );
    assert.equal((await t.read()).entries.at(-1)!.text, 'Created sch-1, cron "*/10 * * * *" UTC, for a new conversation: Error review');

    await t.pass(10 * MINUTE);
    const first = (await t.ids()).filter((id) => !before.includes(id));
    assert.equal(first.length, 1, "one new conversation");
    const started = await t.conversation(first[0]!);
    const record = await t.harness.commit((tx) => tx.conversation(started.id), ctx);
    assert.deepEqual([record?.owner, record?.parent], [undefined, undefined], "it belongs to nobody and is a copy of nothing");
    assert.deepEqual(await t.harness.snapshot(AgentDoc, started.id, ctx), { ...(await t.harness.snapshot(AgentDoc, a.id, ctx)) }, "the creator's model and folder, and no extension selection of its own");
    assert.equal(((await t.harness.snapshot(AgentDoc, started.id, ctx)) as { cwd?: string }).cwd, "/work");
    assert.deepEqual((await t.messages(started)).map(textOf), [
      `<hivemind-schedule id="sch-1" title="Error review" cron="*/10 * * * *" due="2026-11-18 20:50 UTC" fired="2026-11-18 20:50 UTC" created-by="${a.id}">\nRead the errors of the last ten minutes. Nobody needs a report unless one is new.\n</hivemind-schedule>`,
      "Understood.",
    ]);
    assert.ok((await started.agent(ctx)).tools.some((tool) => tool.name === "hivemind_write_log"), "it has the tools of the hive");
    assert.ok(t.systems.at(-1)!.includes("You are one of several conversations"), "and its prompt section");

    await t.pass(10 * MINUTE);
    const both = (await t.ids()).filter((id) => !before.includes(id));
    assert.equal(both.length, 2, "the next firing starts another one");
    const schedule = (await t.schedule(1))!;
    assert.deepEqual([schedule.status, schedule.fired, schedule.next, schedule.last?.conversation], ["active", 2, START + 30 * MINUTE, both.find((id) => id !== first[0])]);
    assert.equal((await t.index())!.schedules["1"]!.next, START + 30 * MINUTE, "the index follows");
    assert.deepEqual(await delivered(t, a), [], "the creator is not woken");
  } finally {
    await t.close();
  }
});

test("a conversation can schedule itself, and firings that were missed are made once", async () => {
  const t = await setup({}, { clock: true });
  const [a] = t.conversations as [Talk];
  try {
    await t.call(a, "hivemind_create_schedule", { title: "Look at the queue", instructions: "Look at the queue again.", cron: "0 * * * *", to: Number(a.id) });
    // Three firings pass at once, as when the process was not running.
    await t.pass(3 * 60 * MINUTE + 5 * MINUTE);
    assert.deepEqual(await delivered(t, a), [
      `<hivemind-schedule id="sch-1" title="Look at the queue" cron="0 * * * *" due="2026-11-18 21:00 UTC" fired="2026-11-18 23:45 UTC" created-by="${a.id}">\nLook at the queue again.\n</hivemind-schedule>`,
    ]);
    const schedule = (await t.schedule(1))!;
    assert.deepEqual([schedule.fired, schedule.next], [1, Date.UTC(2026, 10, 19, 0, 0)], "the next firing is counted from now");
    await t.pass(15 * MINUTE);
    assert.equal((await delivered(t, a)).length, 2);
  } finally {
    await t.close();
  }
});

test("any conversation can change a schedule: its time, its receiver, its words", async () => {
  const t = await setup({}, { clock: true, conversations: 3 });
  const [a, b, c] = t.conversations as [Talk, Talk, Talk];
  try {
    await t.call(a, "hivemind_create_schedule", { title: "Tell Ana", instructions: "Tell Ana that the export shipped.", at: "2026-11-18T21:00:00Z", to: Number(b.id) });

    const moved = await t.call(c, "hivemind_update_schedule", { schedule: "sch-1", at: "2026-11-18 22:00", to: Number(c.id), instructions: "Tell Ana in the billing channel that the export shipped." });
    assert.equal(moved, "sch-1: rewrote the instructions, changed who receives it, changed when it fires. Next firing: 2026-11-18 22:00 UTC, in 1 hour 20 minutes. The time now is 2026-11-18 20:40 UTC.");
    const entry = (await t.read()).entries.at(-1)!;
    assert.deepEqual([entry.by, entry.text], [Number(c.id), `Changed sch-1, now once at 2026-11-18 22:00 UTC, for conversation ${c.id}: Tell Ana`]);

    await t.pass(30 * MINUTE);
    assert.deepEqual([await delivered(t, b), await delivered(t, c)], [[], []], "the old time passes and nothing fires");
    assert.equal((await t.schedule(1))!.status, "active");
    await t.pass(50 * MINUTE);
    assert.deepEqual(await delivered(t, b), [], "the old receiver gets nothing");
    assert.deepEqual(await delivered(t, c), [
      `<hivemind-schedule id="sch-1" title="Tell Ana" due="2026-11-18 22:00 UTC" fired="2026-11-18 22:00 UTC" created-by="${a.id}">\nTell Ana in the billing channel that the export shipped.\n</hivemind-schedule>`,
    ]);

    assert.match(await t.call(a, "hivemind_update_schedule", { schedule: 1, title: "Tell Ana again" }), /sch-1 is done and cannot be changed\. Create a new schedule/);

    // A one-time schedule becomes a repeating one, for a new conversation each time.
    await t.call(a, "hivemind_create_schedule", { title: "Queue check", instructions: "Check the queue.", at: "2026-11-19T08:00:00Z", to: Number(a.id) });
    const repeating = await t.call(b, "hivemind_update_schedule", { schedule: "sch-2", cron: "30 9 * * *", to: null, title: "Daily queue check" });
    assert.equal(repeating, "sch-2: changed the title, changed who receives it, changed when it fires. Next firing: 2026-11-19 09:30 UTC, in 11 hours 30 minutes. The time now is 2026-11-18 22:00 UTC.");
    const schedule = (await t.schedule(2))!;
    assert.deepEqual([schedule.cron, schedule.at, schedule.to, schedule.title, schedule.updatedBy], ["30 9 * * *", undefined, undefined, "Daily queue check", Number(b.id)]);
    assert.equal((await t.index())!.schedules["2"]!.title, "Daily queue check");
    assert.match(await t.call(a, "hivemind_update_schedule", { schedule: "sch-2", title: "Daily queue check" }), /^Nothing changed: sch-2 already was as you passed it\./);
    assert.match(await t.call(a, "hivemind_update_schedule", { schedule: "sch-2" }), /Pass at least one of `title`, `instructions`, `cron`, `at` or `to`\./);
    assert.match(await t.call(a, "hivemind_update_schedule", { schedule: "sch-9", title: "x" }), /There is no schedule sch-9\. Call hivemind_list_schedules/);
  } finally {
    await t.close();
  }
});

test("a cancelled schedule does not fire, and stays readable", async () => {
  const t = await setup({}, { clock: true });
  const [a, b] = t.conversations as [Talk, Talk];
  try {
    await t.call(a, "hivemind_create_schedule", { title: "Error review", instructions: "Read the errors.", cron: "*/30 * * * *", to: Number(a.id) });
    assert.equal(await t.call(b, "hivemind_cancel_schedule", { schedule: "sch-1" }), "Cancelled sch-1 · Error review. It does not fire again.");
    const entry = (await t.read()).entries.at(-1)!;
    assert.deepEqual([entry.by, entry.text], [Number(b.id), "Cancelled sch-1: Error review"]);
    assert.match(await t.call(a, "hivemind_list_schedules", {}), /^There are no active schedules\./);
    assert.match(await t.call(a, "hivemind_read_schedule", { schedule: 1 }), /^sch-1 · Error review · cancelled\n/);
    assert.match(await t.call(a, "hivemind_cancel_schedule", { schedule: "sch-1" }), /sch-1 was already cancelled\./);
    await t.pass(2 * 60 * MINUTE);
    assert.deepEqual(await delivered(t, a), []);
    assert.equal((await t.schedule(1))!.fired, 0);
  } finally {
    await t.close();
  }
});

test("a schedule is refused when its time, its receiver or its words are wrong", async () => {
  const t = await setup({ maxSchedules: 2 }, { clock: true });
  const [a] = t.conversations as [Talk];
  const words = { title: "Queue check", instructions: "Check the queue." };
  const create = (extra: Record<string, unknown>) => t.call(a, "hivemind_create_schedule", { ...words, ...extra });
  try {
    assert.match(await create({}), /Say when it fires: pass `cron` for a schedule that repeats, or `at` for one that fires once\./);
    assert.match(await create({ cron: "0 9 * * *", at: "2026-11-19T09:00:00Z" }), /Pass `cron` for a schedule that repeats, or `at` for one that fires once, not both\./);
    assert.match(await create({ cron: "every day at nine" }), /A cron expression has five fields/);
    assert.match(await create({ cron: "*/2 * * * *" }), /The cron expression "\*\/2 \* \* \* \*" fires 2 minutes apart at its shortest\. A schedule may fire every 5 minutes at most\./);
    assert.match(await create({ cron: "* * * * *" }), /fires every minute at its shortest/);
    assert.match(await create({ cron: "0 0 31 2 *" }), /never fires/);
    assert.match(await create({ at: "2026-11-18T20:00:00Z" }), /`at` is 2026-11-18 20:00 UTC, which is not in the future\. The time now is 2026-11-18 20:40 UTC\./);
    assert.match(await create({ at: "in half an hour" }), /`at` must be a time in UTC, such as "2026-11-19T14:30:00Z"\./);
    assert.match(await create({ at: "2026-11-19T09:00:00Z", to: 987654 }), /There is no conversation 987654\./);
    const spawned = Number(/spawned (\d+)/.exec(await t.call(a, "spawn", {}))![1]);
    assert.match(await create({ at: "2026-11-19T09:00:00Z", to: spawned }), new RegExp(`Conversation ${spawned} belongs to a background task of another conversation and takes no instructions\\.`));
    assert.match(await t.call(a, "hivemind_create_schedule", { title: " ", instructions: "x", cron: "0 9 * * *" }), /`title` and `instructions` are both needed/);
    assert.match(await t.call(a, "hivemind_create_schedule", { title: "x".repeat(121), instructions: "x", cron: "0 9 * * *" }), /`title` has 121 characters; the most is 120\./);
    assert.deepEqual([(await t.index())?.nextSchedule ?? 1, (await t.index())?.holder], [1, undefined], "none of these created a schedule, or the conversation that holds the timers");
    assert.match(await t.call(a, "hivemind_read_schedule", { schedule: "sch-1" }), /There is no schedule sch-1\./);

    assert.match(await create({ cron: "*/5 * * * *" }), /^Created sch-1/, "every five minutes is allowed");
    assert.match(await create({ cron: "0 9 * * *" }), /^Created sch-2/);
    assert.match(await create({ cron: "0 10 * * *" }), /2 schedules are active, which is the most allowed\. Call hivemind_list_schedules, and cancel one that is no longer needed\./);
    await t.call(a, "hivemind_cancel_schedule", { schedule: "sch-1" });
    assert.match(await create({ cron: "0 10 * * *" }), /^Created sch-3/, "a cancelled one makes room");
    assert.match(await t.call(a, "hivemind_update_schedule", { schedule: "sch-3", cron: "*/3 * * * *" }), /fires 3 minutes apart at its shortest/);
    assert.equal((await t.schedule(3))!.cron, "0 10 * * *", "a refused change leaves it as it was");
  } finally {
    await t.close();
  }
});

test("the timers are held by a conversation of their own, so stopping a conversation does not stop a schedule", async () => {
  const t = await setup({}, { clock: true });
  const [a, b] = t.conversations as [Talk, Talk];
  /** The timers that are not ended, as the conversations that hold them. */
  const holders = async () =>
    (await t.harness.commit((tx) => tx.scanTasks({ kind: "hivemind.schedule-timer" }, 50), ctx)).items.filter((task) => task.state.status !== "terminal").map((task) => Number(task.conversationId));
  try {
    const before = await t.ids();
    await t.call(a, "hivemind_create_schedule", { title: "Queue check", instructions: "Check the queue.", cron: "0 * * * *", to: Number(b.id) });
    const holder = (await t.index())!.holder!;
    assert.deepEqual((await t.ids()).filter((id) => !before.includes(id)), [holder], "the first schedule creates the holder");
    const record = await t.harness.commit((tx) => tx.conversation(holder as Talk["id"]), ctx);
    assert.deepEqual([record?.owner, record?.parent], [undefined, undefined], "it belongs to nobody");
    assert.deepEqual((await t.harness.snapshot(AgentDoc, holder as Talk["id"], ctx)) ?? {}, {}, "and has no model");
    assert.deepEqual(await holders(), [holder]);

    await t.call(b, "hivemind_create_schedule", { title: "Error review", instructions: "Read the errors.", cron: "30 * * * *", to: Number(b.id) });
    assert.equal((await t.index())!.holder, holder, "the next schedule uses the same holder");
    assert.deepEqual(await holders(), [holder, holder]);

    // What a stop button does: the conversation and all its background work.
    await a.abort(ctx, { background: true });
    await b.abort(ctx, { background: true });
    await t.pass(25 * MINUTE);
    assert.equal((await delivered(t, b)).length, 1, "the schedule fires at the next hour");

    // If the holder itself is stopped, each timer starts its replacement.
    await (await t.conversation(holder)).abort(ctx, { background: true });
    await t.settle();
    assert.deepEqual(await holders(), [holder, holder]);
    await t.pass(60 * MINUTE);
    assert.equal((await delivered(t, b)).length, 3, "both schedules fired in the next hour");
    assert.deepEqual([(await t.schedule(1))!.fired, (await t.schedule(2))!.fired], [2, 1]);
  } finally {
    await t.close();
  }
});

test("a firing that was due while the process was not running is made when it runs again", async () => {
  const folder = mkdtempSync(join(tmpdir(), "hivemind-schedules-"));
  const t = await setup({}, { clock: true, file: join(folder, "session.sqlite") });
  const [a, b] = t.conversations as [Talk, Talk];
  try {
    await t.call(a, "hivemind_create_schedule", { title: "Queue check", instructions: "Check the queue.", at: "2026-11-18T21:00:00Z", to: Number(b.id) });
    await t.call(a, "hivemind_create_schedule", { title: "Error review", instructions: "Read the errors.", cron: "0 * * * *" });
    const before = await t.ids();
    await t.reopen(5 * 60 * MINUTE);
    const woken = await t.conversation(Number(b.id));
    assert.deepEqual(await delivered(t, woken), [
      `<hivemind-schedule id="sch-1" title="Queue check" due="2026-11-18 21:00 UTC" fired="2026-11-19 01:40 UTC" created-by="${a.id}">\nCheck the queue.\n</hivemind-schedule>`,
    ]);
    assert.equal((await t.schedule(1))!.status, "done");
    assert.equal((await t.ids()).filter((id) => !before.includes(id)).length, 1, "the repeating one fired once for the five hours");
    assert.deepEqual([(await t.schedule(2))!.fired, (await t.schedule(2))!.next], [1, Date.UTC(2026, 10, 19, 2, 0)]);
  } finally {
    await t.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test("scripts get objects from the schedule tools, and a refusal does not end the script", async () => {
  const t = await setup({ codemodeOnly: true }, { codemode: true, clock: true });
  const [a, b] = t.conversations as [Talk, Talk];
  try {
    const code = [
      `const show = (name, value) => console.log(name + " " + JSON.stringify(value));`,
      `show("bad", await tools.hivemind_create_schedule({ title: "Queue check", instructions: "Check the queue.", cron: "* * * * *" }));`,
      `show("created", await tools.hivemind_create_schedule({ title: "Queue check", instructions: "Check the queue.", cron: "0 9 * * 1-5", to: ${b.id} }));`,
      `show("once", await tools.hivemind_create_schedule({ title: "Tell Ana", instructions: "Tell Ana that the export shipped.", at: "2026-11-18T21:10:00Z" }));`,
      `show("updated", await tools.hivemind_update_schedule({ schedule: "sch-1", to: null }));`,
      `show("list", await tools.hivemind_list_schedules({}));`,
      `show("cancelled", await tools.hivemind_cancel_schedule({ schedule: "sch-2" }));`,
      `show("again", await tools.hivemind_cancel_schedule({ schedule: "sch-2" }));`,
      `show("read", await tools.hivemind_read_schedule({ schedule: "sch-2" }));`,
      `show("missing", await tools.hivemind_read_schedule({ schedule: "sch-7" }));`,
    ].join("\n");
    await t.say(a, `call codemode ${JSON.stringify({ code })}`);
    const output = (await t.messages(a)).map(textOf).filter((text) => text.includes("Script completed")).at(-1)!;
    const got = (name: string) => JSON.parse(new RegExp(`^${name} (.*)$`, "m").exec(output)![1]!);
    const now = "2026-11-18T20:40:00.000Z";

    assert.deepEqual(got("bad"), { now, error: 'The cron expression "* * * * *" fires every minute at its shortest. A schedule may fire every 5 minutes at most. Use an expression that fires less often.' });
    assert.deepEqual(got("created"), { id: "sch-1", next: "2026-11-19T09:00:00.000Z", now });
    assert.deepEqual(got("once"), { id: "sch-2", next: "2026-11-18T21:10:00.000Z", now });
    assert.deepEqual(got("updated"), { changed: ["changed who receives it"], next: "2026-11-19T09:00:00.000Z", now });
    const list = got("list");
    assert.deepEqual([list.you, list.now, list.total], [a.id, now, 2]);
    assert.deepEqual(list.schedules.map((schedule: { id: string }) => schedule.id), ["sch-2", "sch-1"], "the one that fires next first");
    assert.deepEqual(list.schedules[1], {
      id: "sch-1",
      title: "Queue check",
      status: "active",
      instructions: "Check the queue.",
      cron: "0 9 * * 1-5",
      next: "2026-11-19T09:00:00.000Z",
      createdBy: a.id,
      createdAt: now,
      updatedAt: now,
      fired: 0,
    });
    assert.deepEqual(got("cancelled"), { cancelled: true });
    assert.deepEqual(got("again"), { cancelled: false, error: "sch-2 was already cancelled." });
    const read = got("read");
    assert.deepEqual([read.you, read.schedule.status, read.schedule.at, read.schedule.next, read.schedule.to], [a.id, "cancelled", "2026-11-18T21:10:00.000Z", undefined, undefined]);
    assert.deepEqual(got("missing"), { you: a.id, now, error: "There is no schedule sch-7. Call hivemind_list_schedules to see the active ones." });
    assert.ok(t.systems.at(-1)!.includes("hivemind_cancel_schedule"), "the codemode section lists the schedule tools");
    assert.ok(t.systems.at(-1)!.includes("## Schedules"), "and the prompt section explains schedules");
  } finally {
    await t.close();
  }
});
