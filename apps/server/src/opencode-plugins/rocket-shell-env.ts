/**
 * Rocket Shell Env Plugin
 *
 * O motor roda com um ambiente isolado (XDG_*, OPENCODE_*). Os comandos que o
 * agente executa devem ver o ambiente original do usuário. O Rocket grava o
 * original em ROCKET_ORIGINAL_ENV como {"version":1,"vars":{K: valor|null}}.
 * Este gancho `shell.env` restaura cada valor e remove as chaves com `null`
 * (as OPENCODE_* adicionadas pelo Rocket). Sem um ROCKET_ORIGINAL_ENV válido,
 * nada é alterado e um aviso é registrado.
 */

// Single export: the OpenCode plugin loader treats every export as a plugin.
export const RocketShellEnv = async () => ({
  "shell.env": async (_input: unknown, output: { env?: Record<string, string | undefined> }) => {
    const raw = process.env.ROCKET_ORIGINAL_ENV;
    let vars: Record<string, unknown> | null = null;
    try {
      const parsed = raw ? JSON.parse(raw) : null;
      if (
        parsed && typeof parsed === "object" && parsed.version === 1
        && parsed.vars && typeof parsed.vars === "object" && !Array.isArray(parsed.vars)
        && Object.values(parsed.vars).every((v) => v === null || typeof v === "string")
      ) {
        vars = parsed.vars;
      }
    } catch {
      vars = null;
    }
    if (!vars) {
      console.warn("[rocket-shell-env] ROCKET_ORIGINAL_ENV ausente ou inválido; ambiente do shell mantido.");
      return;
    }
    const env = output.env ?? (output.env = {});
    for (const [key, value] of Object.entries(vars)) {
      if (typeof value === "string") env[key] = value;
      else delete env[key];
    }
  },
});
