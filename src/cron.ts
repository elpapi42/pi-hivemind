// Cron expressions of five fields, always read in UTC: minute, hour, day of the month, month, day of the week.
// A field is a star, a number, a range (1-5), a step over either (every 5 from a star, 0-30/10, 5/15), or a list of
// those with commas. Months and days of the week also take their English three-letter names; day of the week 0 and 7
// are both Sunday. When both the day of the month and the day of the week are restricted, a day matches when either
// does, as in cron.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** How far ahead a next firing is looked for: far enough for a 29 February. */
const HORIZON_DAYS = 366 * 8;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export type Cron = {
  /** The expression with single spaces, as it is stored and shown. */
  text: string;
  minutes: boolean[];
  hours: boolean[];
  /** By day of the month, 1 to 31; position 0 is unused. */
  days: boolean[];
  /** By month, 1 to 12; position 0 is unused. */
  months: boolean[];
  /** By day of the week, 0 (Sunday) to 6. */
  weekdays: boolean[];
  /** Whether the field is restricted, which is when it does not start with `*`. */
  daysRestricted: boolean;
  weekdaysRestricted: boolean;
};

type Field = { name: string; min: number; max: number; names?: readonly string[]; offset?: number };

const FIELDS: readonly Field[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of the month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: MONTHS, offset: 1 },
  { name: "day of the week", min: 0, max: 7, names: WEEKDAYS, offset: 0 },
];

/** The values one field allows, or a sentence that says what is wrong with it. */
function parseField(text: string, field: Field): boolean[] | string {
  const allowed: boolean[] = Array.from({ length: field.max + 1 }, () => false);
  const wrong = `The ${field.name} field, "${text}", is not valid: it takes ${field.min} to ${field.max}, \`*\`, ranges such as ${field.min}-${field.max}, steps such as */5, and lists with commas.`;
  const number = (value: string): number => {
    const named = field.names?.indexOf(value.toLowerCase()) ?? -1;
    if (named >= 0) return named + (field.offset ?? 0);
    return /^\d+$/.test(value) ? Number(value) : Number.NaN;
  };
  for (const part of text.split(",")) {
    const [range, stepText, extra] = part.split("/");
    if (range === undefined || range === "" || extra !== undefined) return wrong;
    const step = stepText === undefined ? 1 : /^\d+$/.test(stepText) ? Number(stepText) : Number.NaN;
    if (!Number.isInteger(step) || step < 1) return wrong;
    let from: number;
    let to: number;
    if (range === "*") {
      from = field.min;
      to = field.max === 7 ? 6 : field.max;
    } else if (range.includes("-")) {
      const [a, b, more] = range.split("-");
      if (a === undefined || b === undefined || more !== undefined) return wrong;
      from = number(a);
      to = number(b);
    } else {
      from = number(range);
      // "5/15" means from 5 on, every 15.
      to = stepText === undefined ? from : field.max === 7 ? 6 : field.max;
    }
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < field.min || to > field.max || from > to) return wrong;
    for (let value = from; value <= to; value += step) allowed[value] = true;
  }
  return allowed;
}

/** A cron expression, or a sentence that says why it is not one. */
export function parseCron(expression: string): Cron | string {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    return `A cron expression has five fields: minute, hour, day of the month, month, day of the week. "${expression.trim()}" has ${parts.length}. Example: "0 13 * * 1-5" is 13:00 UTC from Monday to Friday.`;
  }
  const sets: boolean[][] = [];
  for (const [position, field] of FIELDS.entries()) {
    const parsed = parseField(parts[position]!, field);
    if (typeof parsed === "string") return parsed;
    sets.push(parsed);
  }
  const weekdays = sets[4]!.slice(0, 7);
  if (sets[4]![7]) weekdays[0] = true;
  return {
    text: parts.join(" "),
    minutes: sets[0]!,
    hours: sets[1]!,
    days: sets[2]!,
    months: sets[3]!,
    weekdays,
    daysRestricted: !parts[2]!.startsWith("*"),
    weekdaysRestricted: !parts[4]!.startsWith("*"),
  };
}

/** Whether the expression fires on the UTC day that starts at `dayStart`. */
function matchesDay(cron: Cron, dayStart: number): boolean {
  const date = new Date(dayStart);
  if (!cron.months[date.getUTCMonth() + 1]) return false;
  const day = cron.days[date.getUTCDate()] === true;
  const weekday = cron.weekdays[date.getUTCDay()] === true;
  if (cron.daysRestricted && cron.weekdaysRestricted) return day || weekday;
  return day && weekday;
}

/** The minutes of a day at which the expression fires, in order. */
function minutesOfDay(cron: Cron): number[] {
  const times: number[] = [];
  for (let hour = 0; hour < 24; hour++) {
    if (!cron.hours[hour]) continue;
    for (let minute = 0; minute < 60; minute++) if (cron.minutes[minute]) times.push(hour * 60 + minute);
  }
  return times;
}

/** The first firing after `after`, a time in milliseconds; `undefined` when the expression never fires, such as 31 February. */
export function nextAfter(cron: Cron, after: number): number | undefined {
  const start = (Math.floor(after / MINUTE) + 1) * MINUTE;
  const firstDay = Math.floor(start / DAY) * DAY;
  const times = minutesOfDay(cron);
  for (let day = firstDay, count = 0; count < HORIZON_DAYS; day += DAY, count++) {
    if (!matchesDay(cron, day)) continue;
    const earliest = day === firstDay ? (start - firstDay) / MINUTE : 0;
    const time = times.find((minute) => minute >= earliest);
    if (time !== undefined) return day + time * MINUTE;
  }
  return undefined;
}

/**
 * The shortest time between two firings, in minutes. Within a day it follows from the minutes and the hours. From the
 * last firing of a day to the first of the next it counts only when the expression fires on two days in a row.
 */
export function shortestGapMinutes(cron: Cron): number {
  const times = minutesOfDay(cron);
  let shortest = Number.POSITIVE_INFINITY;
  for (let i = 1; i < times.length; i++) shortest = Math.min(shortest, times[i]! - times[i - 1]!);
  if (times.length === 0) return shortest;
  const overnight = times[0]! + 24 * 60 - times[times.length - 1]!;
  if (overnight >= shortest) return shortest;
  const from = Date.UTC(2024, 0, 1);
  let before = false;
  for (let day = from, count = 0; count < HORIZON_DAYS; day += DAY, count++) {
    const now = matchesDay(cron, day);
    if (now && before) return overnight;
    before = now;
  }
  return shortest;
}
