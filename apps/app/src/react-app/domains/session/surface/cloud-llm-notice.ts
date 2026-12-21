/**
 * One-time acknowledgment for the first prompt submitted with an external
 * cloud model. Stored per installation profile so the notice is shown before
 * data leaves the computer for the first time, then never interrupts sends
 * again.
 */
export const CLOUD_LLM_NOTICE_STORAGE_KEY = "rocket.cloudLlmNotice.v1";

let acknowledgedInMemory = false;

export function hasAcknowledgedCloudLlmNotice(): boolean {
  if (acknowledgedInMemory) return true;
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(CLOUD_LLM_NOTICE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markCloudLlmNoticeAcknowledged(): void {
  acknowledgedInMemory = true;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CLOUD_LLM_NOTICE_STORAGE_KEY, "1");
  } catch {
    // The notice is a one-time courtesy; ignore unavailable storage.
  }
}

export function resetCloudLlmNoticeAcknowledged(): void {
  acknowledgedInMemory = false;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CLOUD_LLM_NOTICE_STORAGE_KEY);
  } catch {
    // ignore
  }
}
