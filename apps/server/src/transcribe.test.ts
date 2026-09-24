import { describe, expect, test } from "bun:test";

import { selectSttProvider } from "./routes/transcribe.js";

function chatProvider() {
  return {
    npm: "@ai-sdk/openai-compatible",
    name: "Chat",
    options: { baseURL: "http://chat.internal/v1" },
    models: {
      qwen: { name: "qwen", modalities: { input: ["text"], output: ["text"] } },
    },
  };
}

function sttProvider() {
  return {
    npm: "@ai-sdk/openai-compatible",
    name: "STT",
    options: { baseURL: "http://stt.internal" },
    env: ["VLLM_STT_API_KEY"],
    models: {
      whisper: { name: "whisper", attachment: false, modalities: { input: ["audio"], output: ["text"] } },
    },
  };
}

describe("selectSttProvider", () => {
  test("auto-selects the STT provider and its audio model", () => {
    const selection = selectSttProvider({ chat: chatProvider(), stt: sttProvider() });
    expect(selection).toMatchObject({ providerId: "stt", modelId: "whisper", baseURL: "http://stt.internal" });
    expect(selection?.envNames).toEqual(["VLLM_STT_API_KEY"]);
  });

  test("skips chat-only providers and returns null when no STT exists", () => {
    expect(selectSttProvider({ chat: chatProvider() })).toBeNull();
    expect(selectSttProvider({})).toBeNull();
  });

  test("skips providers without a base URL", () => {
    const broken = sttProvider() as Record<string, unknown>;
    broken["options"] = {};
    expect(selectSttProvider({ broken: broken as never })).toBeNull();
  });

  test("explicit providerId wins; unknown or non-audio explicit fails", () => {
    const providers = { chat: chatProvider(), stt: sttProvider() };
    expect(selectSttProvider(providers, { providerId: "stt" })?.modelId).toBe("whisper");
    expect(selectSttProvider(providers, { providerId: "chat" })).toBeNull();
    expect(selectSttProvider(providers, { providerId: "missing" })).toBeNull();
    expect(selectSttProvider(providers, { providerId: "stt", model: "qwen" })).toBeNull();
  });

  test("multimodal text+audio models are not STT", () => {
    const providers = {
      omni: {
        options: { baseURL: "http://omni.internal/v1" },
        models: {
          omni: { modalities: { input: ["text", "audio"], output: ["text"] } },
        },
      },
    };
    expect(selectSttProvider(providers)).toBeNull();
  });
});
