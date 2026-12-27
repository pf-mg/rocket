import type { CommandPack } from "./command-packs.js";
import type { ArtifactExpectation, ArtifactValidation, ArtifactValidationStatus } from "./artifact-validation.js";
import type { AutonomyMode, AutonomyOperation, AutonomyArtifactType, UnauthorizedBehavior } from "./autonomy-policy.js";

export const EXECUTION_STATUSES = [
  "pending",
  "planning",
  "running",
  "paused",
  "completed",
  "completed_with_warnings",
  "failed",
  "cancelled",
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const EXECUTION_TASK_STATUSES = [
  "pending",
  "running",
  "completed",
  "completed_with_warnings",
  "failed",
  "blocked",
  "cancelled",
] as const;
export type ExecutionTaskStatus = (typeof EXECUTION_TASK_STATUSES)[number];

export interface ExecutionArtifact extends ArtifactValidation {
  taskId: string;
}

export interface ExecutionTaskRecord {
  id: string;
  title: string;
  prompt: string;
  dependsOn: string[];
  expectedArtifacts: ArtifactExpectation[];
  status: ExecutionTaskStatus;
  attempts: number;
  sessionId?: string;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  blockedReason?: string;
  warnings: string[];
  artifacts: ExecutionArtifact[];
  validationStatus?: ArtifactValidationStatus;
}

export interface ExecutionSkillRecord {
  name: string;
  path?: string;
  version?: string;
  /** Set when the task sessions actually loaded the skill. */
  used?: boolean;
}

export interface ExecutionRecord {
  version: 1;
  id: string;
  workspaceId: string;
  name: string;
  prompt: string;
  mode: AutonomyMode;
  status: ExecutionStatus;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  finishedAt?: number;
  model?: { providerID: string; modelID: string; variant?: string | null };
  destination?: string;
  operations: AutonomyOperation[];
  allowedDirectories: string[];
  artifactTypes: AutonomyArtifactType[];
  onUnauthorized: UnauthorizedBehavior;
  allowQuestions: boolean;
  allowedCommands: string[];
  packs?: CommandPack[];
  maxAttempts: number;
  maxConcurrency: number;
  skills: ExecutionSkillRecord[];
  tasks: ExecutionTaskRecord[];
  warnings: string[];
  error?: string;
  cancelledAt?: number;
  resumedAt?: number;
  /** True when a previous process left the execution running. */
  interrupted?: boolean;
}

export interface PlannedTask {
  id?: string;
  title: string;
  prompt: string;
  dependsOn?: string[];
  expectedArtifacts?: ArtifactExpectation[];
}

export interface TaskExecutionResult {
  sessionId?: string;
  artifacts?: Array<{ path: string; expectation?: ArtifactExpectation }>;
  warnings?: string[];
  output?: string;
  retryable?: boolean;
  blocked?: boolean;
  /** A task without files is a normal success (a prompt that only answers). */
  artifactsOptional?: boolean;
}

export interface ExecutionCreateInput {
  workspaceId: string;
  name?: string;
  prompt: string;
  mode: AutonomyMode;
  model?: { providerID: string; modelID: string; variant?: string | null };
  destination?: string;
  operations?: AutonomyOperation[];
  allowedDirectories?: string[];
  artifactTypes?: AutonomyArtifactType[];
  onUnauthorized?: UnauthorizedBehavior;
  allowQuestions?: boolean;
  allowedCommands?: string[];
  packs?: CommandPack[];
  maxAttempts?: number;
  maxConcurrency?: number;
}

export interface ExecutionRunnerContext {
  execution: ExecutionRecord;
  signal: AbortSignal;
  journal: import("./execution-journal.js").ExecutionJournal;
}

export interface ExecutionPlanner {
  plan(input: ExecutionRunnerContext): Promise<PlannedTask[]>;
}

export interface ExecutionTaskExecutor {
  execute(input: ExecutionRunnerContext & { task: ExecutionTaskRecord }): Promise<TaskExecutionResult>;
}

export class AutonomyTaskBlockedError extends Error {
  readonly retryable = false;
  constructor(message: string) {
    super(message);
    this.name = "AutonomyTaskBlockedError";
  }
}
