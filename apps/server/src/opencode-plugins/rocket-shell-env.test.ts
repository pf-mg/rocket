import { afterEach, describe, expect, test } from "bun:test";

import { RocketShellEnv } from "./rocket-shell-env.js";

const original = process.env.ROCKET_ORIGINAL_ENV;
afterEach(() => {
  if (original === undefined) delete process.env.ROCKET_ORIGINAL_ENV;
  else process.env.ROCKET_ORIGINAL_ENV = original;
});

async function run(env: Record<string, string>) {
  const hooks = await RocketShellEnv();
  const output = { env };
  await hooks["shell.env"]({}, output);
  return output.env;
}

describe("rocket-shell-env", () => {
  test("restaura valores e remove chaves nulas", async () => {
    process.env.ROCKET_ORIGINAL_ENV = JSON.stringify({
      version: 1,
      vars: { XDG_DATA_HOME: "/home/u/.local/share", OPENCODE_DB: null },
    });
    const env = await run({ XDG_DATA_HOME: "/rocket", OPENCODE_DB: "/rocket/db", PATH: "/bin" });
    expect(env).toEqual({ XDG_DATA_HOME: "/home/u/.local/share", PATH: "/bin" });
  });

  test("sem ROCKET_ORIGINAL_ENV válido não altera nada", async () => {
    for (const value of [undefined, "{", JSON.stringify({ version: 2, vars: {} })]) {
      if (value === undefined) delete process.env.ROCKET_ORIGINAL_ENV;
      else process.env.ROCKET_ORIGINAL_ENV = value;
      const env = await run({ OPENCODE_DB: "/x" });
      expect(env).toEqual({ OPENCODE_DB: "/x" });
    }
  });
});
