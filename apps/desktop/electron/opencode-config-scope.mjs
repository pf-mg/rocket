// Destino da configuração do motor (spec rocket-independence, 4.7; requisitos 6.3 e 6.4).
// O Rocket nunca lê nem grava `opencode.json` dentro do workspace: ele pertence a outras
// ferramentas. O escopo `project`, que telas e chamadas antigas ainda enviam, resolve para a
// configuração global do Rocket (`paths.engine.config`). Não há configuração de motor por workspace.
import path from "node:path";

/** Candidatos de arquivo (em ordem de preferência) para o escopo pedido. */
export function resolveOpencodeConfigCandidates(scope, globalRoot) {
  if (scope !== "project" && scope !== "global") {
    throw new Error("scope must be 'project' or 'global'");
  }
  return [path.join(globalRoot, "opencode.jsonc"), path.join(globalRoot, "opencode.json")];
}
