import { connectSkillPrompt, parseConnectSkillToken } from "./connect-skill-token";
import { documentTemplatePrompt, parseDocumentTemplateToken } from "./document-template-token";

/**
 * Replaces the visual tokens of a draft with the text the model receives.
 * Attachment chips are dropped: their bytes travel separately.
 */
export function expandComposerTokens(text: string): string {
  return text
    .replace(/\[attachment [^\]]+\]/g, "")
    .replace(/\[connect-skill [^\]]+\]/g, (match) => {
      const token = parseConnectSkillToken(match);
      return token ? connectSkillPrompt(token) : match;
    })
    .replace(/\[document-template [^\]]+\]/g, (match) => {
      const token = parseDocumentTemplateToken(match);
      return token ? documentTemplatePrompt(token) : match;
    })
    .replace(/\[skill ([^\]]+)\]/g, (_match, name: string) => `the "${name}" skill`);
}
