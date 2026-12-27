import { isGeneratedSessionTitle } from "@/app/lib/session-title";
import { currentLocale, LANGUAGES, t, type Language } from "@/i18n";

/** Name given to the session of a task: "Tarefa: Resumo", or just the name when it already says so. */
export function taskSessionTitle(taskName: string, locale: Language = currentLocale()): string {
  const name = taskName.trim();
  const word = t("scheduled.session_prefix", locale);
  // The word alone or its plural, and not one that only begins like it.
  const alreadySaid = new RegExp(`^${word}s?(?![\\p{L}\\p{N}_])`, "iu").test(name);
  return alreadySaid ? name : `${word}: ${name}`;
}

/**
 * New name for the session after its task is saved, or null to leave it alone.
 * Only a name that Rocket gave is replaced: the default one or, when the task is
 * renamed, the one made from its previous name, in whatever language it was made.
 */
export function sessionTitleAfterSave(input: {
  current: string | null | undefined;
  taskName: string;
  previousTaskName?: string;
}): string | null {
  const current = input.current?.trim() ?? "";
  const { previousTaskName } = input;
  const ours = previousTaskName === undefined
    ? !current || isGeneratedSessionTitle(current)
    : previousTaskName !== input.taskName
      && LANGUAGES.some((locale) => taskSessionTitle(previousTaskName, locale) === current);
  if (!ours) return null;
  const next = taskSessionTitle(input.taskName);
  return next === current ? null : next;
}
