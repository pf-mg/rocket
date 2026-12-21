import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ url: "http://localhost/" });

const {
  hasSeenWelcomeDialog,
  markWelcomeDialogSeen,
  resetWelcomeDialogSeen,
  WELCOME_DIALOG_STORAGE_KEY,
} = await import("../src/react-app/domains/onboarding/welcome-dialog-state");

beforeEach(() => {
  window.localStorage.clear();
  resetWelcomeDialogSeen();
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

describe("welcome dialog state", () => {
  test("starts unseen and persists after being shown", () => {
    expect(hasSeenWelcomeDialog()).toBe(false);
    markWelcomeDialogSeen();
    expect(window.localStorage.getItem(WELCOME_DIALOG_STORAGE_KEY)).toBe("1");
    expect(hasSeenWelcomeDialog()).toBe(true);
  });

  test("can be reset for onboarding reset", () => {
    markWelcomeDialogSeen();
    resetWelcomeDialogSeen();
    expect(hasSeenWelcomeDialog()).toBe(false);
  });
});
