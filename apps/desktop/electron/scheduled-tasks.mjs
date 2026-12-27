/**
 * Desktop side of scheduled tasks. The scheduler lives in the local server;
 * here is only what needs Electron: system notifications and the warning about
 * tasks that will not run while the app is closed.
 */

const MAX_LISTED = 5;

const TEXTS = {
  "pt-BR": {
    message: "Sair do Rocket?",
    waiting: "Estas tarefas não serão executadas enquanto o Rocket estiver fechado:",
    running: "em execução agora, será interrompida",
    next: "próxima:",
    more: (/** @type {number} */ count) => `e mais ${count}`,
    later: "Ao abrir de novo, o Rocket pergunta o que fazer com as que perderem o horário.",
    quit: "Sair",
    cancel: "Cancelar",
  },
  en: {
    message: "Quit Rocket?",
    waiting: "These tasks will not run while Rocket is closed:",
    running: "running now, will be interrupted",
    next: "next:",
    more: (/** @type {number} */ count) => `and ${count} more`,
    later: "When you open it again, Rocket asks what to do with the ones that missed their time.",
    quit: "Quit",
    cancel: "Cancel",
  },
};

/**
 * @typedef {{ name: string, nextRunAt: number | null, running: boolean }} QuitTask
 * @typedef {{ locale: string, tasks: QuitTask[] }} QuitSummary
 */

/**
 * Options of the quit warning, or null when no task would be affected.
 * @param {QuitSummary | null} summary
 */
export function quitWarning(summary) {
  if (!summary || summary.tasks.length === 0) return null;
  const locale = summary.locale === "pt-BR" ? "pt-BR" : "en";
  const text = TEXTS[locale];
  const format = new Intl.DateTimeFormat(locale, { weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  const lines = summary.tasks.slice(0, MAX_LISTED).map((task) => {
    const when = task.running ? text.running : task.nextRunAt === null ? "" : `${text.next} ${format.format(task.nextRunAt)}`;
    return `• ${task.name}${when ? ` (${when})` : ""}`;
  });
  if (summary.tasks.length > MAX_LISTED) lines.push(text.more(summary.tasks.length - MAX_LISTED));
  return {
    type: /** @type {const} */ ("warning"),
    message: text.message,
    detail: [text.waiting, "", ...lines, "", text.later].join("\n"),
    buttons: [text.quit, text.cancel],
    defaultId: 1,
    cancelId: 1,
  };
}

/**
 * Asks before a quit that would leave tasks behind. A failure to read them
 * never keeps the app open.
 * @param {{
 *   readSummary: () => Promise<QuitSummary | null>,
 *   ask: (options: NonNullable<ReturnType<typeof quitWarning>>) => Promise<{ response: number }>,
 *   timeoutMs?: number,
 * }} options
 * @returns {Promise<boolean>} true when the app may quit
 */
export async function confirmQuitWithTasks({ readSummary, ask, timeoutMs = 2_000 }) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<null>} */
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const warning = quitWarning(await Promise.race([readSummary(), timeout]));
    return warning ? (await ask(warning)).response === 0 : true;
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}
