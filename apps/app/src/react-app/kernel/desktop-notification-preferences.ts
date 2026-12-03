export const DESKTOP_NOTIFICATION_PREFERENCE_VALUES = ["off", "important", "all"] as const;

export type DesktopNotificationPreference =
  (typeof DESKTOP_NOTIFICATION_PREFERENCE_VALUES)[number];

export const DEFAULT_DESKTOP_NOTIFICATION_PREFERENCE: DesktopNotificationPreference = "off";

export function isDesktopNotificationPreference(
  value: unknown,
): value is DesktopNotificationPreference {
  return value === "off" || value === "important" || value === "all";
}

export const DESKTOP_NOTIFICATION_KINDS = [
  "task.completed",
  "task.failed",
  "permission.asked",
  "question.asked",
] as const;

export type DesktopNotificationKind = (typeof DESKTOP_NOTIFICATION_KINDS)[number];

export type DesktopNotificationKindPreferences = Record<DesktopNotificationKind, boolean>;

export const DEFAULT_DESKTOP_NOTIFICATION_KINDS: DesktopNotificationKindPreferences = {
  "task.completed": true,
  "task.failed": true,
  "permission.asked": true,
  "question.asked": true,
};

export function normalizeDesktopNotificationKinds(
  value: unknown,
): DesktopNotificationKindPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_DESKTOP_NOTIFICATION_KINDS };
  }

  return Object.fromEntries(
    DESKTOP_NOTIFICATION_KINDS.map((kind) => {
      const configured = Reflect.get(value, kind);
      return [kind, typeof configured === "boolean" ? configured : true];
    }),
  ) as DesktopNotificationKindPreferences;
}
