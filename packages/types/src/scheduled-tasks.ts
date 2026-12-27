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

/** Pacotes de permissão, por finalidade. */
export type ScheduledTaskPack = "consult" | "organize" | "convert" | "web" | "browser" | "scripts"

/** Uma ação negada e o que a liberaria. */
export type ScheduledTaskDenial = {
  operation: string
  /** O que o modelo quis fazer (`list`, `copy`, `run_script`…); vazio se não se sabe. */
  action: string
  target: string
  /** Pacotes que bastariam. Vazio quando nenhum libera. */
  packs: ScheduledTaskPack[]
  /** Por que nenhum pacote libera (`outside`, `protected`, `syntax`…). */
  fault: string
}

/** `test`: amostra de um lote, sem mover arquivos nem marcá-los como processados. */
export type ScheduledTaskRunTrigger = "scheduled" | "late" | "postponed" | "manual" | "test"

export type ScheduledTaskRunStatus =
  | "queued"
  | "running"
  /** Aguardando a pessoa responder a uma permissão ou pergunta. */
  | "waiting"
  /** Lote parado: os concluídos estão salvos e os restantes esperam a pessoa. */
  | "paused"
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

export type ScheduledTaskBatchSource =
  | { kind: "files"; paths: string[] }
  /** `extensions` em minúsculas e sem ponto; vazio aceita qualquer tipo. */
  | { kind: "folder"; path: string; extensions: string[]; recursive: boolean }

/** O que fica na pasta de resultados de cada arquivo. */
export type ScheduledTaskBatchOutput = "answer" | "files" | "both"

export type ScheduledTaskBatchInput = {
  source: ScheduledTaskBatchSource
  output?: ScheduledTaskBatchOutput
  /** Sem esta opção, qualquer escrita nos arquivos de entrada é bloqueada. */
  editOriginals?: boolean
  moveProcessed?: boolean
  /** Em repetições, processa só os arquivos novos ou alterados. */
  onlyChanged?: boolean
  /** Navegador, internet e conectores. Desligados quando não informado. */
  allowWeb?: boolean
  /** Conectores (MCP). Sem esta opção, acompanham `allowWeb`. */
  allowConnectors?: boolean
}

export type ScheduledTaskBatch = Required<Omit<ScheduledTaskBatchInput, "allowWeb" | "allowConnectors">> & {
  allowConnectors?: boolean
  /** Ausente em lotes criados antes da opção: continuam como a política permite. */
  allowWeb?: boolean
  baseDirectory: string
  outputDirectory: string
  processedDirectory: string
}

export type ScheduledTaskBatchCounts = {
  total: number
  done: number
  failed: number
  blocked: number
  running: number
  /** Ainda não começaram, sem contar os que estão em andamento. */
  remaining: number
}

/** Negativas iguais de vários arquivos, para um aviso só. */
export type ScheduledTaskDenialGroup = Pick<ScheduledTaskDenial, "action" | "packs" | "target"> & {
  /** Arquivos sem resultado, que podem ser refeitos. */
  files: number
  /** Arquivos concluídos mesmo assim. */
  done: number
}

export type ScheduledTaskBatchRun = ScheduledTaskBatchCounts & {
  /** Só o que um pacote liberaria. */
  denied?: ScheduledTaskDenialGroup[]
  test: boolean
  /** Arquivos encontrados na origem quando a execução começou. */
  found: number
  /** Pasta desta execução dentro da pasta de resultados. */
  outputDirectory: string
  csvPath: string | null
  /** Modelo que recebe os próximos arquivos. */
  model: ScheduledTaskModel
  /** Tempo médio por arquivo concluído, em milissegundos. */
  averageMs: number | null
  /** Tempo previsto: o restante do lote ou, em um teste, o lote inteiro. */
  estimateMs: number | null
  /** Motivo da parada quando não foi a pessoa que pausou. */
  pause: ScheduledTaskIssue | null
  moved: number
  returned: number
}

export type ScheduledTaskBatchItemStatus = "pending" | "running" | "waiting" | "done" | "failed" | "blocked"

export type ScheduledTaskBatchItem = {
  index: number
  /** Caminho relativo à origem, com `/`. */
  name: string
  status: ScheduledTaskBatchItemStatus
  attempts: number
  model: ScheduledTaskModel | null
  sessionId: string | null
  /** Começo da resposta, para a tabela. */
  preview: string | null
  files: ScheduledTaskFile[]
  warnings: string[]
  blockedOperations: string[]
  denials?: ScheduledTaskDenial[]
  error: ScheduledTaskIssue | null
  startedAt: number | null
  finishedAt: number | null
  /** Destino do original em "Processados"; `null` se está na entrada. */
  movedTo: string | null
}

/** Itens alterados depois de `since`; sem `since`, todos. */
export type ScheduledTaskBatchItems = {
  runId: string
  revision: number
  batch: ScheduledTaskBatchRun
  items: ScheduledTaskBatchItem[]
}

/** Resumo da origem mostrado antes de confirmar um lote. */
export type ScheduledTaskBatchPreview = {
  /** Pasta ou arquivo que ainda precisa ser autorizado; nada foi lido. */
  unauthorizedPath: string | null
  issue: ScheduledTaskIssue | null
  total: number
  bytes: number
  /** Quantidade por extensão, antes do filtro por tipo. */
  types: Record<string, number>
  sample: string[]
  outputDirectory: string | null
  processedDirectory: string | null
}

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
  denials?: ScheduledTaskDenial[]
  warnings: string[]
  error: ScheduledTaskIssue | null
  /** `false` até a pessoa abrir o resultado. */
  seen: boolean
  /** Preenchido quando a execução é um lote de arquivos. */
  batch: ScheduledTaskBatchRun | null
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
  /** Arquivos que recebem o prompt, um por conversa. `null` envia só o prompt. */
  batch: ScheduledTaskBatch | null
  schedule: ScheduledTaskSchedule
  model: ScheduledTaskModel
  fallbackModel: ScheduledTaskModel | null
  mode: ScheduledTaskMode
  policy: ScheduledTaskPolicy
  /**
   * O que a tarefa pode usar, escolhido nela. Ausente em tarefas criadas antes
   * dos pacotes, que seguem só a política do workspace.
   */
  packs?: ScheduledTaskPack[]
  /** Pacotes que a pessoa decidiu manter bloqueados: não se pergunta de novo. */
  keptBlocked?: ScheduledTaskPack[]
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

export type ScheduledTaskPolicyDelta = Pick<
  ScheduledTaskPolicy,
  "operations" | "allowedDirectories" | "artifactTypes" | "allowedCommands"
>

/** Diferença entre o que a pessoa aprovou na tarefa e o workspace de hoje. */
export type ScheduledTaskPolicyChange = {
  /** Política que passa a valer se a pessoa atualizar. */
  current: ScheduledTaskPolicy
  added: ScheduledTaskPolicyDelta
  /** Já não vale: a execução segue sempre a regra mais restrita. */
  removed: ScheduledTaskPolicyDelta
}

export type ScheduledTaskView = ScheduledTask & {
  policyChange: ScheduledTaskPolicyChange | null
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
  /** Padrão do workspace para tarefas novas. */
  packs?: ScheduledTaskPack[]
  /** Programas de cada pacote encontrados neste computador. */
  programs?: Partial<Record<ScheduledTaskPack, string[]>>
  externalAllowed: boolean
  model: { origin: ScheduledTaskOrigin; available: boolean } | null
  fallbackModel: { origin: ScheduledTaskOrigin; available: boolean } | null
  /** Confirmações específicas exigidas antes de salvar. */
  requiresModelConsent: boolean
  requiresFallbackConsent: boolean
  batch: ScheduledTaskBatchPreview | null
}

export type ScheduledTaskInput = {
  sessionId: string
  name?: string
  prompt: string
  batch?: ScheduledTaskBatchInput | null
  /** Começa ao salvar. Só para lotes; o agendamento vira uma vez, agora. */
  startNow?: boolean
  /** Salva sem ativar e processa só uma amostra de três arquivos. */
  testFirst?: boolean
  schedule: ScheduledTaskSchedule
  model: ScheduledTaskModel
  fallbackModel?: ScheduledTaskModel | null
  mode?: ScheduledTaskMode
  /** Política exibida no resumo; o servidor nunca a amplia. */
  policy?: ScheduledTaskPolicy
  packs?: ScheduledTaskPack[]
  /** Exigido para incluir o pacote de scripts. */
  confirmScripts?: boolean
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

/** Resposta da pessoa ao aviso de bloqueio. */
export type ScheduledTaskPackDecision = {
  /** `allow` libera na tarefa e repete o que foi bloqueado; `keep` não pergunta de novo. */
  action: "allow" | "keep"
  packs: ScheduledTaskPack[]
  runId?: string
  confirmScripts?: boolean
}
