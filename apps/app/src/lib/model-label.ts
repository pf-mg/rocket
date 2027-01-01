/**
 * Label shown to people for a model (spec: language-theme-standardization,
 * Requirement 7). The automatic model has the identifier `auto`; people see
 * "Auto". The word is the same in the four languages, so it is not a
 * translation key. The check uses the identifier, never the name, so a model
 * called `my-auto-tuner` is untouched, and the identifier is never rewritten.
 */
export const AUTO_MODEL_ID = "auto";
export const AUTO_MODEL_LABEL = "Auto";

export function modelLabel(model: { id: string; name?: string | null }): string {
  if (model.id === AUTO_MODEL_ID) return AUTO_MODEL_LABEL;
  return model.name || model.id;
}
