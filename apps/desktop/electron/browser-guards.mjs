// Defense in depth for agent-driven tabs on systems with destructive controls.
// The prompt tells the model not to change records in SEI; the host also
// refuses known mutating SEI navigations (main frame or subframe) and clicks on
// controls that up front say they save, change, sign, delete or finish a record.
// These rules are scoped to SEI controller pages so ordinary web automation is
// not restricted.

const SEI_CONTROLLER_PATH = /\/sei\/controlador\.php$/i;
const SEI_MUTATING_ACTION = /^(documento_alterar|documento_excluir|documento_assinar|documento_tramitar|documento_cancelar|procedimento_concluir)/i;
const SEI_OFF_LIMITS_ACTION = /^(usuario_configurar|usuario_alterar|infra_configurar)/i;
const DANGEROUS_LABEL = /(^|[^\p{L}\p{N}])(salvar|atualizar|assinar|concluir|tramitar|cancelar|excluir|alterar|configurar|configurações)(?=$|[^\p{L}\p{N}])/iu;

function parseUrl(value) {
  try {
    return new URL(String(value ?? ""));
  } catch {
    return null;
  }
}

/** Whether the URL is a SEI controller page (the system this guard protects). */
export function isSeiControllerUrl(value) {
  const url = parseUrl(value);
  return Boolean(url && SEI_CONTROLLER_PATH.test(url.pathname));
}

/** The blocked SEI action in a URL, or null when the URL is allowed. */
export function blockedNavigation(value) {
  const url = parseUrl(value);
  if (!url || !SEI_CONTROLLER_PATH.test(url.pathname)) return null;
  const action = (url.searchParams.get("acao") || "").trim();
  if (!action) return null;
  const mutating = SEI_MUTATING_ACTION.test(action);
  const offLimits = SEI_OFF_LIMITS_ACTION.test(action);
  if (!mutating && !offLimits) return null;
  return {
    code: "protected_action",
    action,
    url: url.href,
    message: mutating
      ? `Blocked the SEI action "${action}": this agent may only consult and generate PDFs on SEI, not change records.`
      : `Blocked the SEI settings page "${action}": this agent may only consult and generate PDFs on SEI.`,
  };
}

/** The destructive term named by a control's label, title, alt or value, if any. */
export function dangerousControlLabel(value) {
  const label = String(value ?? "").normalize("NFC").trim();
  if (!label) return null;
  const match = label.match(DANGEROUS_LABEL);
  return match ? match[2].toLowerCase() : null;
}

/**
 * Decide whether a click would operate a destructive SEI control. The target
 * describes the clicked element and its closest actionable ancestor:
 * `pageUrl` is the document that owns it, `label` joins title/alt/aria-label/
 * text, and `href` is the link or form action if any.
 * @param {{ pageUrl?: string, label?: string, href?: string | null } | null | undefined} target
 */
export function blockedClick(target) {
  if (!target || typeof target !== "object") return null;
  if (typeof target.href === "string" && target.href) {
    const navigation = blockedNavigation(target.href);
    if (navigation) {
      return {
        code: "protected_action",
        action: navigation.action,
        message: `This control opens the SEI action "${navigation.action}", which changes records. This agent may only consult and generate PDFs on SEI. Nothing was clicked.`,
      };
    }
  }
  if (isSeiControllerUrl(target.pageUrl)) {
    const term = dangerousControlLabel(target.label);
    if (term) {
      return {
        code: "protected_action",
        term,
        message: `This control is related to "${term}" on SEI, which changes records. This agent may only consult and generate PDFs on SEI. Nothing was clicked.`,
      };
    }
  }
  return null;
}
