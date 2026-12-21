import { afterAll, expect, test } from "bun:test";

const values = new Map<string, string>();
const previousWindow = (globalThis as { window?: unknown }).window;
(globalThis as { window?: unknown }).window = {
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  },
};

afterAll(() => {
  (globalThis as { window?: unknown }).window = previousWindow;
});

test("tracks the one-time external cloud prompt notice per installation", async () => {
  const notice = await import(
    "../src/react-app/domains/session/surface/cloud-llm-notice"
  );

  values.clear();
  expect(notice.hasAcknowledgedCloudLlmNotice()).toBe(false);

  notice.markCloudLlmNoticeAcknowledged();
  expect(values.get(notice.CLOUD_LLM_NOTICE_STORAGE_KEY)).toBe("1");
  expect(notice.hasAcknowledgedCloudLlmNotice()).toBe(true);

  notice.resetCloudLlmNoticeAcknowledged();
  expect(notice.hasAcknowledgedCloudLlmNotice()).toBe(false);

  // Even if persistence is unavailable, the in-memory latch avoids prompting
  // again in the same app session.
  const originalSetItem = window.localStorage.setItem;
  window.localStorage.setItem = () => {
    throw new Error("storage unavailable");
  };
  try {
    notice.markCloudLlmNoticeAcknowledged();
    expect(notice.hasAcknowledgedCloudLlmNotice()).toBe(true);
  } finally {
    window.localStorage.setItem = originalSetItem;
    notice.resetCloudLlmNoticeAcknowledged();
  }
});
