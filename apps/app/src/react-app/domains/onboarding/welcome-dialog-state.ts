export const WELCOME_DIALOG_STORAGE_KEY = "rocket.welcome.dialog.v1";

export function hasSeenWelcomeDialog(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(WELCOME_DIALOG_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markWelcomeDialogSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WELCOME_DIALOG_STORAGE_KEY, "1");
  } catch {
    // The welcome dialog is a one-time courtesy; ignore unavailable storage.
  }
}

export function resetWelcomeDialogSeen(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(WELCOME_DIALOG_STORAGE_KEY);
  } catch {
    // ignore
  }
}
