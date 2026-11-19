import assert from "node:assert/strict";
import { test } from "node:test";
import { nextAfter, parseCron, shortestGapMinutes, type Cron } from "../src/cron.ts";
import { toUtcTime } from "../src/tools/shared.ts";

const cron = (text: string): Cron => {
  const parsed = parseCron(text);
  assert.ok(typeof parsed !== "string", `"${text}" should be a cron expression: ${String(parsed)}`);
  return parsed as Cron;
};
const utc = (text: string): number => Date.parse(`${text}:00Z`);
const next = (text: string, after: string): string | undefined => {
  const time = nextAfter(cron(text), utc(after));
  return time === undefined ? undefined : new Date(time).toISOString().slice(0, 16);
};

test("the next firing follows the fields, in UTC", () => {
  // 2026-11-18 is a Wednesday.
  assert.equal(next("0 13 * * *", "2026-11-18T12:59"), "2026-11-18T13:00");
  assert.equal(next("0 13 * * *", "2026-11-18T13:00"), "2026-11-19T13:00", "a firing is after the moment, never at it");
  assert.equal(next("*/15 * * * *", "2026-11-18T20:40"), "2026-11-18T20:45");
  assert.equal(next("30 8 * * 1-5", "2026-11-20T09:00"), "2026-11-23T08:30", "Friday after the time goes to Monday");
  assert.equal(next("30 8 * * mon-fri", "2026-11-20T09:00"), "2026-11-23T08:30", "days of the week take their names");
  assert.equal(next("0 0 1 jan *", "2026-11-18T20:40"), "2027-01-01T00:00");
  assert.equal(next("0 0 * * 7", "2026-11-18T20:40"), "2026-11-22T00:00", "7 is Sunday, as 0 is");
  assert.equal(next("0 0 * * 0", "2026-11-18T20:40"), "2026-11-22T00:00");
  assert.equal(next("59 23 31 12 *", "2026-12-31T23:59"), "2027-12-31T23:59");
  assert.equal(next("0 12 29 2 *", "2026-11-18T20:40"), "2028-02-29T12:00", "29 February waits for a leap year");
  assert.equal(next("5/20 10 * * *", "2026-11-18T10:06"), "2026-11-18T10:25", "a number with a step starts there");
  assert.equal(next("0 9,17 * * *", "2026-11-18T09:00"), "2026-11-18T17:00");
});

test("a day matches the day of the month or the day of the week when both are restricted", () => {
  // The 20th is a Friday; the next Monday is the 23rd.
  assert.equal(next("0 0 20 * 1", "2026-11-18T20:40"), "2026-11-20T00:00");
  assert.equal(next("0 0 20 * 1", "2026-11-20T00:00"), "2026-11-23T00:00");
  assert.equal(next("0 0 20 * *", "2026-11-20T00:00"), "2026-12-20T00:00", "only the day of the month restricts");
});

test("an expression that is not cron is refused with a sentence that says what is wrong", () => {
  assert.match(String(parseCron("0 13 * *")), /has five fields: minute, hour, day of the month, month, day of the week\. "0 13 \* \*" has 4\./);
  assert.match(String(parseCron("0 0 13 * * *")), /has 6\./);
  assert.match(String(parseCron("60 * * * *")), /The minute field, "60", is not valid: it takes 0 to 59/);
  assert.match(String(parseCron("0 24 * * *")), /The hour field, "24", is not valid/);
  assert.match(String(parseCron("0 0 0 * *")), /The day of the month field, "0", is not valid/);
  assert.match(String(parseCron("0 0 * 13 *")), /The month field, "13", is not valid/);
  assert.match(String(parseCron("0 0 * * 8")), /The day of the week field, "8", is not valid/);
  assert.match(String(parseCron("*/0 * * * *")), /The minute field/);
  assert.match(String(parseCron("5-1 * * * *")), /The minute field/);
  assert.match(String(parseCron("a * * * *")), /The minute field/);
  assert.match(String(parseCron("1,,2 * * * *")), /The minute field/);
  assert.equal(cron("  0   13 * *   1-5 ").text, "0 13 * * 1-5", "it is stored with single spaces");
});

test("an expression that never fires has no next firing", () => {
  assert.equal(nextAfter(cron("0 0 31 2 *"), utc("2026-11-18T20:40")), undefined);
  assert.equal(nextAfter(cron("0 0 31 4,6,9,11 *"), utc("2026-11-18T20:40")), undefined);
});

test("the shortest time between two firings", () => {
  assert.equal(shortestGapMinutes(cron("* * * * *")), 1);
  assert.equal(shortestGapMinutes(cron("*/5 * * * *")), 5);
  assert.equal(shortestGapMinutes(cron("*/2 9 * * *")), 2);
  assert.equal(shortestGapMinutes(cron("0,2 * * * *")), 2);
  assert.equal(shortestGapMinutes(cron("0 * * * *")), 60);
  assert.equal(shortestGapMinutes(cron("0 13 * * *")), 24 * 60, "once a day");
  assert.equal(shortestGapMinutes(cron("58 23 * * *")), 24 * 60);
  assert.equal(shortestGapMinutes(cron("0,58 0,23 * * *")), 2, "23:58 and 00:00 of the next day are two minutes apart");
  assert.equal(shortestGapMinutes(cron("0,58 0,23 * * 1")), 58, "but not when it fires on Mondays only");
  assert.equal(shortestGapMinutes(cron("0 0 1 1 *")), Number.POSITIVE_INFINITY, "one firing a day, and never two days in a row");
});

test("a time without a zone is UTC", () => {
  const time = Date.UTC(2026, 10, 19, 14, 30);
  assert.equal(toUtcTime("2026-11-19T14:30:00Z"), time);
  assert.equal(toUtcTime("2026-11-19T14:30"), time);
  assert.equal(toUtcTime("2026-11-19 14:30"), time);
  assert.equal(toUtcTime("2026-11-19 14:30 UTC"), time);
  assert.equal(toUtcTime("2026-11-19T09:30:00-05:00"), time, "a time with an offset is taken as written");
  assert.equal(toUtcTime("2026-11-19"), Date.UTC(2026, 10, 19));
  assert.ok(Number.isNaN(toUtcTime("tomorrow at nine")));
  assert.ok(Number.isNaN(toUtcTime("14:30")));
  assert.ok(Number.isNaN(toUtcTime(1763562600000)));
});
