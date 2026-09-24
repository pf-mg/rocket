import { describe, expect, test } from "bun:test";

import {
  attachmentIsAudio,
  checkSttModelBlock,
  draftHasAudioAttachment,
  isRegisteredSttProvider,
  isSttCatalogModel,
  registerSttProviderId,
} from "../src/react-app/domains/session/surface/stt-guard";

describe("isSttCatalogModel", () => {
  test("normalized audio-only capabilities block", () => {
    expect(isSttCatalogModel({ capabilities: { input: { text: false, audio: true } } })).toBe(true);
  });

  test("multimodal text+audio does not block", () => {
    expect(isSttCatalogModel({ capabilities: { input: { text: true, audio: true } } })).toBe(false);
  });

  test("raw modalities audio-only block, text models pass", () => {
    expect(isSttCatalogModel({ modalities: { input: ["audio"], output: ["text"] } })).toBe(true);
    expect(isSttCatalogModel({ modalities: { input: ["text"], output: ["text"] } })).toBe(false);
  });

  test("unknown shapes never block", () => {
    expect(isSttCatalogModel(null)).toBe(false);
    expect(isSttCatalogModel({})).toBe(false);
    expect(isSttCatalogModel({ capabilities: {} })).toBe(false);
  });
});

describe("audio attachments", () => {
  test("mime or extension detects audio", () => {
    expect(attachmentIsAudio({ mimeType: "audio/mpeg", name: "x.bin" })).toBe(true);
    expect(attachmentIsAudio({ mimeType: "application/octet-stream", name: "voz.mp3" })).toBe(true);
    expect(attachmentIsAudio({ mimeType: "image/png", name: "foto.png" })).toBe(false);
    expect(attachmentIsAudio({ mimeType: "application/pdf", name: "doc.pdf" })).toBe(false);
  });

  test("draft with audio passes the draft check", () => {
    expect(draftHasAudioAttachment({ attachments: [{ mimeType: "audio/wav", name: "a.wav" }] })).toBe(true);
    expect(draftHasAudioAttachment({ attachments: [{ mimeType: "image/png", name: "a.png" }] })).toBe(false);
  });
});

describe("checkSttModelBlock", () => {
  const model = { providerID: "vllm-stt", modelID: "stt" };

  test("STT catalog model with text-only prompt blocks with guidance", () => {
    const message = checkSttModelBlock({
      model,
      catalogModel: { modalities: { input: ["audio"], output: ["text"] } },
      draft: { attachments: [], text: "Favor transcrever" },
    });
    expect(typeof message).toBe("string");
    expect(message as string).toContain("vllm-stt/stt");
  });

  test("audio attachment does not release the block (no transcribe path yet)", () => {
    const message = checkSttModelBlock({
      model,
      catalogModel: { modalities: { input: ["audio"], output: ["text"] } },
      draft: { attachments: [{ mimeType: "audio/mpeg", name: "voz.mp3" }], text: "Favor transcrever" },
    });
    expect(typeof message).toBe("string");
    expect(message as string).toContain("vllm-stt/stt");
  });

  test("chat models and missing models never block", () => {
    expect(checkSttModelBlock({
      model: { providerID: "vllm", modelID: "qwen" },
      catalogModel: { modalities: { input: ["text"], output: ["text"] } },
      draft: { attachments: [], text: "oi" },
    })).toBeNull();
    expect(checkSttModelBlock({
      model: null,
      draft: { attachments: [], text: "oi" },
    })).toBeNull();
  });

  test("registry helpers never throw outside the browser", () => {
    registerSttProviderId("vllm-stt");
    expect(isRegisteredSttProvider("vllm-stt")).toBe(false);
  });
});
