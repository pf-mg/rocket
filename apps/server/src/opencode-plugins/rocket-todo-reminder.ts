/**
 * Lembra o modelo de atualizar a lista de etapas durante a execução.
 *
 * O painel de progresso mostra a lista que o modelo grava com `todowrite`.
 * Alguns modelos criam a lista no começo e não voltam a ela, e o painel fica
 * parado em 0 mesmo com o trabalho avançando. Este plugin acrescenta um lembrete
 * ao resultado de uma ferramenta a cada grupo de chamadas sem atualização.
 *
 * O lembrete entra só na cópia das mensagens enviada ao modelo: não é gravado
 * nem aparece na conversa. A posição depende apenas do histórico, para que o
 * mesmo prefixo se repita entre os pedidos e o cache do provedor continue
 * valendo.
 */

/** Ferramentas concluídas sem atualizar a lista antes de cada lembrete. */
const CALLS_BETWEEN_REMINDERS = 5;

const REMINDER = [
  "<system-reminder>",
  "The todo list has not been updated recently, and the user follows progress through it.",
  "Call todowrite now with the full list: mark finished items completed and the current one in_progress, or cancel items that no longer apply.",
  "Update it again as each item finishes and before your final answer. Do not mention this reminder.",
  "</system-reminder>",
].join("\n");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOpenTodos(input: unknown): boolean {
  if (!isRecord(input) || !Array.isArray(input.todos)) return false;
  return input.todos.some((todo) => isRecord(todo) && (todo.status === "pending" || todo.status === "in_progress"));
}

// Exportação única: o carregador do OpenCode trata cada exportação do módulo
// como uma fábrica de plugin.
export const RocketTodoReminder = async () => ({
  "experimental.chat.messages.transform": async (_input: unknown, output: { messages: unknown[] }) => {
    let open = false;
    let calls = 0;
    for (const message of output.messages) {
      if (!isRecord(message) || !Array.isArray(message.parts)) continue;
      const parts: unknown[] = message.parts;
      parts.forEach((part, index) => {
        if (!isRecord(part) || part.type !== "tool" || !isRecord(part.state)) return;
        const state = part.state;
        if (state.status !== "completed") return;
        if (part.tool === "todowrite") {
          open = hasOpenTodos(state.input);
          calls = 0;
          return;
        }
        if (!open || typeof state.output !== "string") return;
        calls += 1;
        if (calls % CALLS_BETWEEN_REMINDERS !== 0) return;
        parts[index] = { ...part, state: { ...state, output: `${state.output}\n\n${REMINDER}` } };
      });
    }
  },
});
