/** @jsxImportSource react */
import { LANGUAGE_OPTIONS, type Language } from "@/i18n";

export type LanguageOption = (typeof LANGUAGE_OPTIONS)[number];

export const languageOptionFor = (value: string | null | undefined): LanguageOption | undefined =>
  LANGUAGE_OPTIONS.find((option) => option.value === value);

/**
 * Flag image plus short code (`EN-US`, `PT-BR`, `ES-ES`, `ZH-CN`). The image has
 * an empty `alt` because the code and the native name carry the meaning, so a
 * screen reader reads the text once. If the image fails to load the text stays.
 */
export function LanguageBadge(props: { language: Language; showName?: boolean }) {
  const option = languageOptionFor(props.language);
  if (!option) return null;
  return (
    <span className="inline-flex items-center gap-2" data-language-badge={option.tag}>
      <img src={`/flags/${option.flag}.svg`} alt="" width={20} height={14} className="h-3.5 w-5 shrink-0 rounded-[2px]" />
      <span className="font-mono text-xs text-muted-foreground">{option.code}</span>
      {props.showName ? <span>{option.nativeName}</span> : null}
    </span>
  );
}
