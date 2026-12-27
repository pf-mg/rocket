/**
 * Self-contained schedule calculation. The desktop server imports the compiled
 * bundle with plain Node, so this entry inlines the schemas it needs instead of
 * depending on the source-only `@openwork/types` package at runtime.
 */
export { automationScheduleSchema, type AutomationSchedule } from "@openwork/types/automations"
export * from "./schedule.js"
