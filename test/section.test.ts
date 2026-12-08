import assert from "node:assert/strict";
import { test } from "node:test";
import { createHivemindExtension } from "../src/index.ts";
import { PROMPT } from "../src/prompts.ts";

const render = (overrides: Record<string, unknown>) =>
  (createHivemindExtension(overrides).sections![0]! as unknown as { render(): string }).render();

test("the section lists every tool for hosts that leave it to each extension, unless describeTools is false", async () => {
  const listed = await render({});
  assert.ok(listed.startsWith(`${PROMPT}\n\n- hivemind_write_log(`));
  for (const name of ["hivemind_write_log", "hivemind_read_log", "hivemind_whoami", "hivemind_cancel_schedule"])
    assert.ok(listed.includes(`\ntools.${name}(args: `), name);
  // With codemodeOnly the model calls none of them, so only the declarations for scripts remain.
  assert.ok((await render({ codemodeOnly: true })).startsWith(`${PROMPT}\n\n\`\`\`ts\n`));
  assert.equal(await render({ describeTools: false }), PROMPT);
});
