import assert from "node:assert/strict";
import test from "node:test";

import { confirmQuitWithTasks, quitWarning } from "./scheduled-tasks.mjs";

const task = (/** @type {string} */ name, change = {}) => ({ name, nextRunAt: Date.UTC(2027, 0, 5, 12), running: false, ...change });

test("says nothing when no task is active", () => {
  assert.equal(quitWarning(null), null);
  assert.equal(quitWarning({ locale: "pt-BR", tasks: [] }), null);
});

test("lists the affected tasks in the app language, and cancels by default", () => {
  const warning = quitWarning({ locale: "pt-BR", tasks: [task("Resumo"), task("Relatório", { running: true })] });
  assert.match(warning.detail, /• Resumo \(próxima: /);
  assert.match(warning.detail, /• Relatório \(em execução agora/);
  assert.deepEqual(warning.buttons, ["Sair", "Cancelar"]);
  assert.equal(warning.defaultId, 1);
  assert.equal(warning.cancelId, 1);

  const many = quitWarning({ locale: "fr", tasks: Array.from({ length: 8 }, (_, index) => task(`T${index}`)) });
  assert.equal(many.message, "Quit Rocket?");
  assert.match(many.detail, /and 3 more/);
  assert.doesNotMatch(many.detail, /T5/);
});

test("quits only on the quit button when tasks would be left behind", async () => {
  const readSummary = async () => ({ locale: "en", tasks: [task("Daily")] });
  assert.equal(await confirmQuitWithTasks({ readSummary, ask: async () => ({ response: 0 }) }), true);
  assert.equal(await confirmQuitWithTasks({ readSummary, ask: async () => ({ response: 1 }) }), false);
});

test("never holds the app open without a question", async () => {
  const ask = async () => assert.fail("no question expected");
  assert.equal(await confirmQuitWithTasks({ readSummary: async () => null, ask }), true);
  assert.equal(await confirmQuitWithTasks({ readSummary: async () => { throw new Error("server gone"); }, ask }), true);
  assert.equal(await confirmQuitWithTasks({ readSummary: () => new Promise(() => {}), ask, timeoutMs: 5 }), true);
});
