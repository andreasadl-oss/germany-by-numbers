// Runs the pipeline's own tests (pipeline/test_*.py, Python standard library only).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";
import { ROOT } from "./harness.mjs";

test("the data pipeline's tests pass", async () => {
  const { stderr } = await promisify(execFile)("python3", ["-m", "unittest", "discover", "-s", "pipeline", "-p", "test_*.py"], { cwd: ROOT })
    .catch((e) => assert.fail(e.stderr || e.message));
  assert.match(stderr, /\nOK/);
});
