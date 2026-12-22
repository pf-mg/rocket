import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

// Requisito 10.2: o RAG de workspace gera embeddings locais sem o onnxruntime-web.
// O hook abaixo faz qualquer resolução de `onnxruntime-web` falhar, como no pacote enxuto.
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier === "onnxruntime-web" || specifier.startsWith("onnxruntime-web/")) {
    throw new Error("onnxruntime-web indisponível (excluído do pacote)");
  }
  return next(specifier, context);
}
`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const MODEL = "Xenova/multilingual-e5-small";
const DIMENSIONS = 384;
const cacheDir = path.join(tmpdir(), "rocket-test-hf-cache");

function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i] * b[i];
  return sum;
}

describe("RAG local sem onnxruntime-web", () => {
  it("o módulo importado não depende do onnxruntime-web", async () => {
    await assert.rejects(() => import("onnxruntime-web"), /indisponível/);
    const transformers = await import("@huggingface/transformers");
    assert.equal(typeof transformers.pipeline, "function");
  });

  it("gera embeddings locais e confere o vetor resultante", async (t) => {
    const transformers = await import("@huggingface/transformers");
    transformers.env.cacheDir = cacheDir;
    await mkdir(cacheDir, { recursive: true });

    let extractor;
    try {
      extractor = await transformers.pipeline("feature-extraction", MODEL, { dtype: "q8" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/fetch|network|ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|Could not locate|offline/i.test(message)) {
        console.warn(
          `AVISO: modelo ${MODEL} fora do cache (${cacheDir}) e sem rede; teste de embeddings pulado: ${message}`,
        );
        t.skip(`modelo ${MODEL} indisponível sem rede`);
        return;
      }
      throw error;
    }

    const output = await extractor(
      ["query: gato", "passage: o gato dorme no sofá", "passage: declaração de imposto de renda"],
      { pooling: "mean", normalize: true },
    );
    const rows = output.tolist();
    assert.equal(rows.length, 3);
    for (const row of rows) {
      assert.equal(row.length, DIMENSIONS);
      assert.ok(row.every(Number.isFinite));
      assert.ok(Math.abs(Math.sqrt(dot(row, row)) - 1) < 1e-3, "vetor normalizado");
    }
    assert.ok(dot(rows[0], rows[1]) > dot(rows[0], rows[2]), "texto relacionado fica mais próximo");

    const again = (await extractor(["query: gato"], { pooling: "mean", normalize: true })).tolist();
    assert.ok(dot(rows[0], again[0]) > 0.98, "mesma entrada gera vetor equivalente, mesmo em lote diferente");
  });
});
