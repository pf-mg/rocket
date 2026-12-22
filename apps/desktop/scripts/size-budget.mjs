import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../", import.meta.url));
export const sizeBudgetPath = path.join(desktop, "size-budget.json");

const mib = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

// `platform` é a chave de `installerMaxBytes` em size-budget.json ("win" ou "mac").
export function loadInstallerLimit(platform, file = sizeBudgetPath) {
  const budget = JSON.parse(readFileSync(file, "utf8"));
  const limit = budget.installerMaxBytes?.[platform];
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error(`size-budget.json sem installerMaxBytes.${platform} válido.`);
  }
  return limit;
}

export function assertWithinBudget(label, size, limit) {
  if (size > limit) {
    throw new Error(
      `${label} tem ${size} bytes (${mib(size)}), acima do limite de ${limit} bytes (${mib(limit)}) em size-budget.json.`,
    );
  }
  console.log(`${label}: ${mib(size)} (limite ${mib(limit)})`);
}

export function assertFileWithinBudget(file, platform, budgetFile) {
  assertWithinBudget(path.basename(file), statSync(file).size, loadInstallerLimit(platform, budgetFile));
}
