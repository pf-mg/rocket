/**
 * Impede que a compactação automática entre em repetição.
 *
 * Quando as instruções e as ferramentas já ocupam quase todo o contexto do
 * modelo, compactar não libera espaço: o motor resume, pede ao modelo que
 * continue, estoura de novo e recomeça, sem fim. Este plugin observa quantas
 * respostas couberam entre uma compactação e a seguinte. Depois de duas
 * compactações seguidas sem trabalho entre elas, ele deixa a conversa parar em
 * vez de pedir a continuação.
 */

/** Respostas entre compactações abaixo das quais a compactação não ajudou. */
const MIN_PRODUCTIVE_RESPONSES = 2;
/** Compactações sem efeito, em sequência, antes de interromper. */
const MAX_UNPRODUCTIVE_COMPACTIONS = 2;
const MAX_TRACKED_SESSIONS = 200;

type SessionState = { responses: Set<string>; compacted: boolean; unproductive: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Exportação única: o carregador do OpenCode trata cada exportação do módulo
// como uma fábrica de plugin.
export const RocketCompactionGuard = async () => {
  const sessions = new Map<string, SessionState>();

  function stateFor(sessionID: string): SessionState {
    const current = sessions.get(sessionID);
    if (current) return current;
    if (sessions.size >= MAX_TRACKED_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest !== undefined) sessions.delete(oldest);
    }
    const created: SessionState = { responses: new Set(), compacted: false, unproductive: 0 };
    sessions.set(sessionID, created);
    return created;
  }

  return {
    // Só mensagens enviadas pelo usuário passam por aqui; o pedido de
    // continuação criado pelo motor, não.
    "chat.message": async (input: { sessionID: string }) => {
      sessions.delete(input.sessionID);
    },
    event: async ({ event }: { event: { type: string; properties?: unknown } }) => {
      const properties = isRecord(event.properties) ? event.properties : null;
      const info = properties && isRecord(properties.info) ? properties.info : null;
      if (!info) return;
      if (event.type === "session.deleted" && typeof info.id === "string") {
        sessions.delete(info.id);
        return;
      }
      if (event.type !== "message.updated" || info.role !== "assistant" || info.summary === true) return;
      if (typeof info.sessionID !== "string" || typeof info.id !== "string") return;
      if (!isRecord(info.time) || typeof info.time.completed !== "number") return;
      stateFor(info.sessionID).responses.add(info.id);
    },
    "experimental.compaction.autocontinue": async (
      input: { sessionID: string },
      output: { enabled: boolean },
    ) => {
      const state = stateFor(input.sessionID);
      const unproductive = state.compacted && state.responses.size < MIN_PRODUCTIVE_RESPONSES;
      state.unproductive = unproductive ? state.unproductive + 1 : 0;
      state.compacted = true;
      state.responses.clear();
      if (state.unproductive >= MAX_UNPRODUCTIVE_COMPACTIONS) output.enabled = false;
    },
  };
};
