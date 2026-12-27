import type { AutomationSchedule } from "./automations.js"

/**
 * Tarefas agendadas locais do Rocket: contrato entre o servidor do desktop e a
 * interface. Somente tipos: o servidor importa este módulo com `import type`.
 */
export type ScheduledTaskSchedule = AutomationSchedule

export type ScheduledTaskModel = {
  providerID: string
  modelID: string
  variant?: string | null
}

export type ScheduledTaskOrigin = "local" | "institutional" | "external"
export type ScheduledTaskMode = "semi" | "fully"
export type ScheduledTaskState = "active" | "paused" | "completed"
export type ScheduledTaskNotifications = "all" | "failures"

/** Política aprovada pela pessoa ao criar ou editar a tarefa. */
export type ScheduledTaskPolicy = {
  operations: string[]
  allowedDirectories: string[]
  artifactTypes: string[]
  allowedCommands: string[]
  allowQuestions: boolean
}

export type ScheduledTaskRunTrigger = "scheduled" | "late" | "postponed" | "manual"

export type ScheduledTaskRunStatus =
  | "queued"
  | "running"
  /** Aguardando a pessoa responder a uma permissão ou pergunta. */
  | "waiting"
  | "succeeded"
  /** Concluída, mas com operações bloqueadas ou avisos. */
  | "warnings"
  | "failed"
  /** Nada foi enviado: a política ou uma verificação impediu o início. */
  | "blocked"
  | "interrupted"
  | "cancelled"
  /** Horário pulado pela pessoa ou porque a execução anterior ainda rodava. */
  | "skipped"
  /** Horário perdido com o Rocket fechado ou o computador em repouso. */
  | "missed"

export type ScheduledTaskFallbackCode =
  | "server_unavailable"
  | "model_removed"
  | "quota_exhausted"
  | "credential_rejected"
  | "policy_blocked"

export type ScheduledTaskIssue = { code: string; message: string }

export type ScheduledTaskFile = { path: string; bytes: number }

export type ScheduledTaskRun = {
  id: string
  taskId: string
  trigger: ScheduledTaskRunTrigger
  scheduledFor: number | null
  status: ScheduledTaskRunStatus
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  /** Conversa filha com a execução completa. */
  sessionId: string | null
  executionId: string | null
  model: ScheduledTaskModel | null
  fallback: { code: ScheduledTaskFallbackCode; message: string; at: number } | null
  /** Tentativas feitas com cada modelo antes do resultado. */
  attempts: number
  summary: string | null
  files: ScheduledTaskFile[]
  blockedOperations: string[]
  warnings: string[]
  error: ScheduledTaskIssue | null
  /** `false` até a pessoa abrir o resultado. */
  seen: boolean
}

export type ScheduledTaskPending = {
  kind: "missed" | "interrupted"
  /** Horário mais recente que deixou de rodar. */
  scheduledFor: number
  /** Horários perdidos no mesmo intervalo, incluindo o mais recente. */
  missedCount: number
  runId: string | null
  /** Preenchido quando a pessoa escolheu adiar. */
  postponedUntil: number | null
  createdAt: number
}

/** Situação mostrada pelo ícone de relógio. `null` esconde o relógio. */
export type ScheduledTaskIndicator =
  | "scheduled"
  | "running"
  | "result"
  | "attention"
  | "failed"
  | "paused"
  | null

export type ScheduledTask = {
  id: string
  workspaceId: string
  sessionId: string
  name: string
  prompt: string
  schedule: ScheduledTaskSchedule
  model: ScheduledTaskModel
  fallbackModel: ScheduledTaskModel | null
  mode: ScheduledTaskMode
  policy: ScheduledTaskPolicy
  includeLastResult: boolean
  notifications: ScheduledTaskNotifications
  runLateWithoutAsking: boolean
  /** Tarefas que usam o navegador rodam uma por vez. */
  usesBrowser: boolean
  /** Modelos externos confirmados pela pessoa (`provedor/modelo`). */
  externalConsent: string[]
  state: ScheduledTaskState
  createdAt: number
  updatedAt: number
  pending: ScheduledTaskPending | null
  attention: (ScheduledTaskIssue & { at: number }) | null
}

export type ScheduledTaskView = ScheduledTask & {
  workspaceName: string
  nextRunAt: number | null
  indicator: ScheduledTaskIndicator
  activeRun: ScheduledTaskRun | null
  lastRun: ScheduledTaskRun | null
  /** Duração da última execução concluída, em milissegundos. */
  lastDurationMs: number | null
}

export type ScheduledTaskDetail = { task: ScheduledTaskView; runs: ScheduledTaskRun[] }

export type ScheduledTaskSettings = {
  /** `null` enquanto a interface não informou a política: nuvem externa fica bloqueada. */
  externalProviderPolicy: "follow" | "allow" | "block" | null
  /** Execuções simultâneas por provedor; sem entrada vale o padrão da origem. */
  providerConcurrency: Record<string, number>
  locale: string
  desktopNotifications: "off" | "important" | "all"
}

export type ScheduledTaskProviderUsage = {
  providerID: string
  origin: ScheduledTaskOrigin
  limit: number
  defaultLimit: number
}

export type ScheduledTaskList = {
  tasks: ScheduledTaskView[]
  settings: ScheduledTaskSettings
  providers: ScheduledTaskProviderUsage[]
}

export type ScheduledTaskPreview = {
  occurrences: number[]
  warnings: string[]
  policy: ScheduledTaskPolicy
  externalAllowed: boolean
  model: { origin: ScheduledTaskOrigin; available: boolean } | null
  fallbackModel: { origin: ScheduledTaskOrigin; available: boolean } | null
  /** Confirmações específicas exigidas antes de salvar. */
  requiresModelConsent: boolean
  requiresFallbackConsent: boolean
}

export type ScheduledTaskInput = {
  sessionId: string
  name?: string
  prompt: string
  schedule: ScheduledTaskSchedule
  model: ScheduledTaskModel
  fallbackModel?: ScheduledTaskModel | null
  mode?: ScheduledTaskMode
  /** Política exibida no resumo; o servidor nunca a amplia. */
  policy?: ScheduledTaskPolicy
  includeLastResult?: boolean
  notifications?: ScheduledTaskNotifications
  runLateWithoutAsking?: boolean
  usesBrowser?: boolean
  confirmExternalModel?: boolean
  confirmExternalFallback?: boolean
}

export type ScheduledTaskUpdate = Partial<Omit<ScheduledTaskInput, "sessionId">>

export type ScheduledTaskResolution =
  | { action: "run" }
  | { action: "postpone"; until: number }
  | { action: "skip" }
