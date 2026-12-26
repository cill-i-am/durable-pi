import type { Credential } from "@earendil-works/pi-ai"
import { openaiProvider } from "@earendil-works/pi-ai/providers/openai"
import {
  createRegistry,
  defineTool,
  Harness,
  type Storage,
  type Tx,
  type ToolExecutionApi,
  type ToolRegistration,
} from "@earendil-works/pi-durable"
import { getAgentByName } from "agents"
import { PiHarness, openPiSessionStore } from "agents/harness/pi"
import {
  Lifecycle,
  LifecycleCapability,
  type LifecycleJobOutcome,
} from "agents/lifecycle"
import { MCPClientManager } from "agents/mcp/client"
import { DurableObject } from "cloudflare:workers"
import {
  Scheduler,
  Cause,
  Clock,
  Exit,
  Layer,
  ManagedRuntime,
  Redacted,
  Semaphore,
  Scope,
} from "effect"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

import type { AgentEnv } from "../../stacks/resources/agent"
import {
  connectionRequest,
  connectionResponse,
  connectionJson,
  connectionDecode,
} from "../access/adapters/connection-http"
import {
  ConnectionStore,
  sqliteRemoteSelection,
} from "../access/adapters/connections"
import "../observability/lifecycle"
import { accessRequest } from "../access/adapters/http"
import { mcpConnectionClient } from "../access/adapters/mcp"
import { ConnectionOAuthProvider } from "../access/adapters/oauth"
import { guardedTools } from "../access/adapters/pi"
import { piRemoteResult } from "../access/adapters/receipt"
import { remoteToolResolution } from "../access/adapters/resolution"
import {
  ConnectionRequest,
  ConnectionResult,
  ConnectionOutcome,
  connectionNative,
  connectionRpc,
} from "../access/adapters/rpc"
import { AccessStore } from "../access/adapters/sqlite"
import {
  RemoteConnections,
  connectionApplication,
} from "../access/connection-service"
import {
  SelectRemoteTools,
  ConnectionError,
  RemoteToolArguments,
  type RemoteTool,
} from "../access/connections"
import { builtInTools, AccessStorageError } from "../access/contracts"
import { connectedTools, connectedToolPolicies } from "../access/executor"
import { AccessGate, type AccessError } from "../access/gate"
import { selectRemoteTools } from "../access/remote-selection"
import {
  ActivityRequest,
  ActivityResult,
  ActivityOutcome,
} from "../activity/adapters/rpc"
import { SqliteActivityRecords } from "../activity/adapters/sqlite"
import type {
  ActivityAgent,
  ActivityQuery,
  ActivitySnapshot,
  ActivityConversation,
} from "../activity/contracts"
import type { RunCursor } from "../activity/run"
import {
  Activity,
  activityApplication,
  activitySource,
  type ActivitySources,
} from "../activity/service"
import { AgentCatalog, AgentId, agentObjectName, homeAgentId } from "../agents"
import { BotConfigurationStore } from "../agents/adapters/configuration"
import { agentCatalogRequest } from "../agents/adapters/http"
import { AgentCatalogHttp, agentCatalogHttp } from "../agents/adapters/http-api"
import {
  AgentRequest,
  AgentResult,
  AgentOutcome,
  type AgentFailure,
  agentRpc,
  agentRpcNative,
  observeAgentRpc,
} from "../agents/adapters/rpc"
import { sqliteAgentCatalog } from "../agents/adapters/sqlite"
import {
  agentNativeOperation,
  TerminalAuthoritySync,
  terminalAuthoritySyncLayer,
  type synchronizeTerminalAuthority,
  configurationInput,
} from "../agents/adapters/synchronization"
import {
  configureAgent,
  archiveAgent,
  type AgentConfigurationHost,
} from "../agents/application"
import {
  BotConfiguration,
  configurationApplication,
} from "../agents/configuration"
import { type AgentProfile } from "../agents/contracts"
import {
  AgentConflict,
  type AgentStorageError,
  AgentSynchronizationError,
  AgentRuntimeUnavailable,
} from "../agents/domain"
import type { FamilyState, FamilyAdmissionError } from "../agents/family"
import {
  FamilyAdmission,
  type FamilyAdmissionReceipt,
  familyAdmissionApplication,
} from "../agents/family-admission"
import { webExecutor } from "../apps/adapters/code"
import {
  appConfiguration,
  invalidateArchivedApps,
} from "../apps/adapters/configuration"
import { appsRequest } from "../apps/adapters/http"
import { AppEventRunner } from "../apps/adapters/lifecycle"
import { appTools } from "../apps/adapters/pi"
import { AppStore } from "../apps/adapters/sqlite"
import { AppStorageError } from "../apps/contracts"
import { appEventPump } from "../apps/pump"
import { Apps, appApplication } from "../apps/service"
import { WebApps } from "../apps/web"
import { CloudflareBrowser } from "../browser/adapters/cloudflare"
import { browserRequest } from "../browser/adapters/http"
import { browserWake } from "../browser/adapters/interop"
import { sqliteBrowserLayer } from "../browser/adapters/sqlite"
import { browserTools } from "../browser/adapters/tools"
import { Browser } from "../browser/browser"
import { BrowserStorageError } from "../browser/repository"
import { communicationRequest } from "../communication/adapters/http"
import { CommunicationRunner } from "../communication/adapters/lifecycle"
import { personalCommunication } from "../communication/adapters/personal-agent"
import { isMailboxRequest } from "../communication/adapters/rpc"
import {
  communicationTools,
  communicationInstructions,
} from "../communication/adapters/tools"
import { Communication } from "../communication/communication"
import type { CommunicationError } from "../communication/contracts"
import { webCryptoRecoveryLayer } from "../conversations/adapters/crypto"
import {
  ConversationCheckpoint,
  conversationEvents,
} from "../conversations/adapters/events"
import { admissionResponse } from "../conversations/adapters/http-admission"
import {
  ConversationRunner,
  observeConversationSchedule,
} from "../conversations/adapters/lifecycle"
import {
  piConversationLayer,
  conversationNativeOperation,
} from "../conversations/adapters/pi-execution"
import { runRecoveryHook } from "../conversations/adapters/pi-recovery"
import {
  sqliteConversationJournal,
  conversationTransactions,
} from "../conversations/adapters/sqlite-journal"
import { RunRecoveryStore } from "../conversations/adapters/sqlite-recovery"
import { ConversationStore } from "../conversations/adapters/sqlite-turns"
import {
  guardedMessageAdmission,
  messageAdmission,
} from "../conversations/admission"
import { resumeAttachments } from "../conversations/attachments"
import {
  checkConversationReply,
  retryConversationStop,
  retryMessage,
  stopConversation,
} from "../conversations/commands"
import {
  CancelInput,
  RecoveryInput,
  SendInput,
  type ChatState,
} from "../conversations/contracts"
import {
  ConversationExecution,
  ConversationExecutionError,
} from "../conversations/execution"
import {
  ConversationJournal,
  type ConversationMemoryDiscovery,
} from "../conversations/journal"
import {
  conversationPump,
  type ConversationControlAttempt,
} from "../conversations/pump"
import {
  RunRecovery,
  recoveryApplication,
} from "../conversations/recovery-service"
import type { ConversationError } from "../conversations/service"
import {
  Conversations,
  conversationApplication,
} from "../conversations/service"
import { conversationSnapshot } from "../conversations/snapshot"
import {
  runtimeStatusEffect,
  type RuntimeStatus,
} from "../conversations/status"
import {
  ConversationStorageError,
  conversationUnconfirmed,
  ModelSettings,
  type Submission,
  type Turn,
} from "../conversations/turns"
import {
  CoordinationRunner,
  observeCoordinationSchedule,
} from "../coordination/adapters/lifecycle"
import type { CoordinationFailure } from "../coordination/contracts"
import { personalCoordination } from "../coordination/personal-agent"
import {
  coordinationTools,
  coordinationInstructions,
  coordinationHook,
  coordinationToolNames,
} from "../coordination/tools"
import { backgroundRequest } from "../delegation/adapters/background-http"
import { BackgroundRunner } from "../delegation/adapters/background-lifecycle"
import { SqliteBackgroundMailbox } from "../delegation/adapters/background-mailbox"
import {
  BackgroundParentRequest,
  BackgroundParentResult,
  BackgroundParentOutcome,
} from "../delegation/adapters/background-parent"
import { backgroundRemote } from "../delegation/adapters/background-rpc"
import { delegationsRequest } from "../delegation/adapters/http"
import { piDelegationLedger } from "../delegation/adapters/pi"
import {
  delegationTool,
  backgroundTool,
  delegationInstructions,
  childSteeringHook,
} from "../delegation/adapters/tools"
import type { BackgroundHandoff } from "../delegation/background"
import { backgroundObjectName } from "../delegation/background"
import { backgroundCredential } from "../delegation/background-credential"
import { BackgroundMailbox } from "../delegation/background-mailbox"
import {
  BackgroundDelegation,
  backgroundApplication,
} from "../delegation/background-service"
import type { Group } from "../delegation/contracts"
import { DelegationFailure, ReadTool } from "../delegation/contracts"
import type { DelegationSource } from "../delegation/delegation"
import { sharedReference } from "../delegation/delegation"
import { Delegation, delegationApplication } from "../delegation/service"
import { buildRevision } from "../deployment/revision"
import {
  emailAddress,
  emailAgent,
  emailConfigured,
  sameAddress,
} from "../email/adapters/address"
import { emailApprovalProofs } from "../email/adapters/approval-proof"
import { emailAttachments } from "../email/adapters/attachments"
import { emailRequest } from "../email/adapters/http"
import { sendEmailReply } from "../email/adapters/sending"
import { EmailStore } from "../email/adapters/sqlite"
import { emailApprovals } from "../email/approval-flow"
import {
  EmailRejected,
  EmailUnavailable,
  EmailStorageError,
  type IncomingEmail,
  type ConfigureEmail,
} from "../email/contracts"
import { emailPump, EmailSendFailed } from "../email/pump"
import {
  attributedText,
  identityInstructions,
  type Actor,
  type MessageProvenance,
} from "../messages/identity"
import { ReplyRunner } from "../replies/adapters/lifecycle"
import { admitReply } from "../replies/admission"
import { replyDeliveryProgress } from "../replies/progress"
import { jsonRequest } from "../shared/http"
import { nativeOperation, nativeResponse } from "../shared/interop"
import { localTaskControls } from "../tasks/adapters/personal-agent"
import { readTaskResponse } from "../tasks/adapters/response"
import { taskTools, taskInstructions } from "../tasks/adapters/tools"
import { taskCommand, type TaskCommand } from "../tasks/commands"
import { TaskControlError, TaskReference } from "../tasks/contracts"
import { taskDirectory } from "../tasks/directory"
import { whatsappConfigured } from "../whatsapp/adapters/chat"
import { whatsappRequest } from "../whatsapp/adapters/http"
import { exportWhatsAppMedia } from "../whatsapp/adapters/media"
import {
  WhatsAppOutcome,
  WhatsAppRequest,
  whatsappNative,
  whatsappRemote,
  whatsappRpc,
} from "../whatsapp/adapters/rpc"
import { WhatsAppStore } from "../whatsapp/adapters/sqlite"
import {
  WhatsAppStorageError,
  WhatsAppRejected,
  WhatsAppUnavailable,
  WhatsAppWebhook,
  type WhatsAppRecord,
  type WhatsAppMedia,
  type WhatsAppMediaExport,
  type WhatsAppFailure,
} from "../whatsapp/contracts"
import { importWhatsAppMedia } from "../whatsapp/media"
import { WhatsAppSendFailed } from "../whatsapp/pump"
import { whatsappApplication } from "../whatsapp/service"
import type { AgentGatewayBindings } from "./adapters/gateway"
export { WhatsAppBridge, ChatSdkStateAgent } from "../whatsapp/bridge"
import { passkeyAgentAction } from "../auth/adapters/passkey-actions"
import { passkeyTools } from "../auth/adapters/passkey-tools"
import { clocklessHandoff } from "../conversations/adapters/handoff"
import { handoffPaddingBytes } from "../conversations/handoff"
import { ConversationLatency } from "../conversations/latency"
import { executionRequest } from "../execution/adapters/http"
import { codeService } from "../execution/adapters/service"
import { ExecutionStore } from "../execution/adapters/sqlite"
import { executionTools } from "../execution/adapters/tools"
import { ExecutionStorageError } from "../execution/contracts"
import { Executions, executionApplication } from "../execution/service"
import { familyAgentAction } from "../family/adapters/agent-actions"
import { familyModelAccess } from "../family/adapters/model-access"
import { familyTools } from "../family/adapters/tools"
import {
  AccountRequest,
  AccountResult,
  AccountOutcome,
  AccountConnectionOutcome,
  accountConnectionRpc,
  accountRpc,
  accountNative,
  accountToken,
  nativeAccountToken,
} from "../inference/adapters/account-rpc"
import { catalogStorage } from "../inference/adapters/catalog-storage"
import {
  ChatGPTSignIn,
  chatGPTSignInRequest,
} from "../inference/adapters/chatgpt-sign-in"
import { SqliteCredentials } from "../inference/adapters/credential-sqlite"
import {
  accountCredentials,
  toNativeCredential,
} from "../inference/adapters/credentials-pi"
import { createAgentModels } from "../inference/adapters/models-pi"
import { refreshOAuth } from "../inference/adapters/oauth"
import { openaiCatalogSource } from "../inference/adapters/openai-catalog"
import { ownerCatalogSource } from "../inference/adapters/owner-catalog"
import {
  PiModelStreams,
  piModelStreamsLayer,
  modelCallback,
} from "../inference/adapters/streams-pi"
import { observedUpstreamFetch } from "../inference/adapters/upstream-worker"
import { piUsage } from "../inference/adapters/usage-pi"
import { SqliteUsage } from "../inference/adapters/usage-sqlite"
import { ModelCatalogReader, catalogApplication } from "../inference/catalog"
import {
  ModelCredentials,
  CredentialUnavailable,
  credentialApplication,
  type CredentialRefresh,
} from "../inference/credentials"
import type { ModelCatalog } from "../inference/policy"
import {
  ModelUnavailable,
  JobType,
  jobTypes,
  resolveRoute,
  validateRoute,
} from "../inference/policy"
import { InferenceUsage, usageApplication } from "../inference/usage"
import {
  BackupRunner,
  BackupRecoveryChanged,
} from "../memory/adapters/backup-lifecycle"
import { SqliteBackupStatus } from "../memory/adapters/backup-status"
import { bucketLayer } from "../memory/adapters/bucket"
import { webCryptoLayer } from "../memory/adapters/crypto"
import { memoryWake, memoryImportAuthority } from "../memory/adapters/host"
import {
  exportResponse,
  memoryReadRequest,
  memoryImportResponse,
} from "../memory/adapters/http"
import { SummaryRoutes } from "../memory/adapters/model-routes"
import { piModelSummaryProvider } from "../memory/adapters/pi-model"
import { summaryRetryAuthority } from "../memory/adapters/retry-authority"
import { sqliteMemoryLayer } from "../memory/adapters/sqlite"
import { summaryInput } from "../memory/adapters/summary-input"
import {
  SummaryRunner,
  SummaryRecoveryChanged,
} from "../memory/adapters/summary-lifecycle"
import { memoryTools } from "../memory/adapters/tools"
import {
  memoryMaintenance,
  memoryImport,
  runMemoryBackup,
  restoreMemoryBackup,
  exhaustMemoryBackup,
  retryMemoryBackup,
  memoryReport,
  type MemorySchedulingError,
  type MemoryHost,
} from "../memory/application"
import {
  MemoryBackupStatus,
  backupStatusApplication,
} from "../memory/backup-status"
import { BackupRetry } from "../memory/backup.machine"
import { Part, type MemoryError } from "../memory/domain"
import { ImportInput } from "../memory/import"
import { MemoryTransaction } from "../memory/ledger"
import { MemoryRepository } from "../memory/repository"
import { memorySummaryRetry } from "../memory/retry"
import { SummaryRouting, summaryRoutingApplication } from "../memory/routing"
import {
  summaryApplication,
  type SummaryProvider,
  type SummaryInputs,
} from "../memory/summary-execution"
import { SummaryModel } from "../memory/summary-model"
import { objectsRequest } from "../objects/adapters/http"
import {
  piObjectLedger,
  objectDigest,
  checklistInTransaction,
} from "../objects/adapters/pi"
import {
  objectTools,
  objectContextHook,
  recoverableObjectTools,
} from "../objects/adapters/tools"
import type { ChangeSource } from "../objects/contracts"
import { ObjectFailure } from "../objects/contracts"
import { Objects, objectApplication } from "../objects/service"
import {
  reportInference,
  reportHarness,
  reportRecovery,
} from "../observability/events"
import { WorkerTelemetry } from "../observability/worker"
import { plansRequest } from "../planning/adapters/http"
import {
  piPlanLedger,
  planDigest,
  planBlockerStatus,
} from "../planning/adapters/pi"
import {
  planTools,
  planContextHook,
  planningInstructions,
  recoverablePlanTools,
} from "../planning/adapters/tools"
import { PlanFailure } from "../planning/contracts"
import { planningInputSource } from "../planning/domain"
import { planEvidence } from "../planning/evidence"
import type { PlanSource, PlanControl, PlanEvidence } from "../planning/plans"
import { Planning, planningApplication } from "../planning/service"
import { richResultTools } from "../rich-results/adapters/tools"
import { routinesRequest } from "../routines/adapters/http"
import { RoutineRunner } from "../routines/adapters/lifecycle"
import { routineTools } from "../routines/adapters/pi"
import { sqliteRoutinePersistence } from "../routines/adapters/sqlite"
import { RoutineId } from "../routines/contracts"
import { RoutineStorageError } from "../routines/persistence"
import { routinePump } from "../routines/pump"
import {
  Routines,
  RoutineAuthority,
  type RoutineError,
  routineApplication,
} from "../routines/service"
import { preserveFatal, fatalCause } from "../shared/effect"
import { importSkillsRequest } from "../skills/adapters/hosted"
import {
  readSkillJson,
  skillResponse,
  skillsRequest,
} from "../skills/adapters/http"
import { skillResolution } from "../skills/adapters/resolution"
import {
  SkillReferences,
  ResolvedSkills,
  SkillOutcome,
  skillNative,
  skillRpc,
} from "../skills/adapters/rpc"
import { SkillStore } from "../skills/adapters/sqlite"
import { SelectSkills, SkillConflict } from "../skills/contracts"
import { selectBotSkills } from "../skills/selection"
import { Skills, skillApplication } from "../skills/service"
import { makeDurableObjectSqlite } from "../storage/durable-object"
import { migrateSqlite } from "../storage/migrations"
import { importWorkspaceFile } from "../terminal/adapters/file-import"
import { terminalImports } from "../terminal/adapters/import-service"
import { runCommand } from "../terminal/adapters/service"
import { terminalTools } from "../terminal/adapters/tools"
import { TerminalRuntimeError } from "../terminal/runtime"
import { workspaceFileImport } from "../terminal/workspace-import"
import {
  WebhookAuthorizationRequest,
  WebhookAuthorizationOutcome,
} from "../webhooks/adapters/authorization-rpc"
import { digest } from "../webhooks/adapters/crypto"
import {
  webhookIncoming,
  webhookOwnerRequest,
  webhookNative,
} from "../webhooks/adapters/http"
import { sqliteWebhookPersistence } from "../webhooks/adapters/sqlite"
import { WebhookKey } from "../webhooks/contracts"
import { WebhookStorageError } from "../webhooks/persistence"
import { Webhooks, webhookApplication } from "../webhooks/service"
import { transcribeAudio } from "../workspace/adapters/audio"
import { documentService } from "../workspace/adapters/document-service"
import { filesRequest } from "../workspace/adapters/http"
import { prepareImage } from "../workspace/adapters/images"
import {
  WorkspaceRunner,
  observeWorkspaceSchedule,
} from "../workspace/adapters/lifecycle"
import { workspaceLayer } from "../workspace/adapters/storage"
import { workspaceTools } from "../workspace/adapters/tools"
import { videoService } from "../workspace/adapters/video-service"
import { WorkspaceAdmission } from "../workspace/admission"
import { workspaceExtractionCycle } from "../workspace/application"
import {
  WorkspaceUnavailable,
  WorkspaceReadOnly,
  messageArchiveText,
  type FileError,
} from "../workspace/files"
import { Workspace } from "../workspace/workspace"
import { agentGateway } from "./adapters/gateway"
import { agentJson, agentNative, agentResponse } from "./adapters/http"
import { proxyTerminalRequest } from "./adapters/terminal"
import { makeUpstreamObserver } from "./adapters/upstream"
import { agentSettings, contextProjectionBytes } from "./compaction"
import { SYSTEM_PROMPT } from "./prompts"

export { BackgroundGroup } from "../delegation/worker"
export { UpstreamRelay } from "../inference/adapters/upstream-worker"

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import("./worker")
    }
  }
}

abstract class TurnRunner extends LifecycleCapability {
  constructor(
    readonly owner: PersonalAgent,
    readonly capability: string
  ) {
    super(capability)
  }
  async wake() {
    await this.lifecycle.jobs.push({
      id: `${this.capability}:pump`,
      fn: "pump",
      time: Date.now(),
      singleflight: true,
      hungTimeoutSeconds: 600,
      recoveryLoop: true,
    })
  }
  abstract onJob(): Promise<LifecycleJobOutcome>
}

class ActorServices extends LifecycleCapability {
  constructor(readonly owner: PersonalAgent) {
    super("effect-services")
  }
  async dispose() {
    const maintenance = await Promise.allSettled([
      this.owner.compactor.dispose(),
      this.owner.backups.dispose(),
    ])
    // Stop provider admission, account refreshes and accepted runner work together.
    // Accepted callbacks retain their runtime and SQL until native work settles;
    // their provider waiters also need provider/credential shutdown to progress.
    await Effect.runPromise(
      Effect.all(
        [
          this.owner.actorRuntime
            .runSync(PiModelStreams)
            .shutdown()
            .pipe(Effect.exit),
          this.owner.credentialService.shutdown().pipe(Effect.exit),
          this.owner.shutdownUpstream.pipe(Effect.exit),
          nativeOperation(
            () => this.owner.coordinationRunner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.appEvents.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.runner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.routineRunner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.communicationRunner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.extraction.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.backgroundRunner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.emailRunner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
          nativeOperation(
            () => this.owner.whatsappRunner.dispose(),
            (cause) => cause
          ).pipe(Effect.exit),
        ],
        { concurrency: "unbounded" }
      ).pipe(
        Effect.flatMap((outcomes) => {
          const cause = outcomes.reduce(
            (combined, outcome) =>
              Exit.isFailure(outcome)
                ? Cause.combine(combined, outcome.cause)
                : combined,
            Cause.empty as Cause.Cause<unknown>
          )
          return cause.reasons.length === 0
            ? Effect.void
            : Effect.failCause(cause)
        }),
        Effect.ensuring(this.owner.communication.runtime.disposeEffect),
        Effect.ensuring(this.owner.actorRuntime.disposeEffect),
        Effect.ensuring(Scope.close(this.owner.storageScope, Exit.void)),
        Effect.ensuring(
          Effect.suspend(() => {
            const failures = maintenance.flatMap((result) =>
              result.status === "rejected"
                ? (Cause.isCause(result.reason)
                    ? result.reason
                    : Cause.die(result.reason)
                  ).reasons
                : []
            )
            return failures.length
              ? Effect.failCause(fatalCause(Cause.fromReasons(failures)))
              : Effect.void
          })
        )
      )
    )
  }
}

class BrowserRunner extends TurnRunner {
  constructor(owner: PersonalAgent) {
    super(owner, "browser-cleanup")
  }
  onJob(): Promise<LifecycleJobOutcome> {
    return this.owner.actorRuntime.runPromise(
      this.owner.browser
        .cleanup()
        .pipe(
          Effect.map((deadline) =>
            deadline === undefined ? undefined : { rescheduleAt: deadline }
          )
        )
        .pipe(Effect.provide(WorkerTelemetry))
    )
  }
}

export class PersonalAgent extends DurableObject<AgentEnv> {
  deploymentRevision() {
    return buildRevision
  }
  async deploymentStatus(owner: string) {
    if (!this.ctx.id.equals(this.env.AGENT.idFromName(owner)))
      throw new Error("Deployment catalogue is only available from its root.")
    const profiles = await this.agentProfiles()
    // Read each existing active actor, including the original personal agent.
    // Do not configure profiles, start lifecycle work, or invoke a model.
    return Promise.all(
      profiles
        .filter((p) => p.status === "active")
        .map((p) =>
          p.id === homeAgentId
            ? Promise.resolve(buildRevision)
            : this.env.AGENT.getByName(
                agentObjectName(owner, p.id)
              ).deploymentRevision()
        )
    )
  }

  private run<TValue, TError>(
    program: Effect.Effect<TValue, TError>,
    options?: { signal?: AbortSignal }
  ): Promise<TValue> {
    return this.actorRuntime.runPromise(
      program.pipe(Effect.provide(WorkerTelemetry)),
      options
    )
  }
  get backupBucket() {
    return this.env.MEMORY_BACKUPS
  }
  readonly storageScope = Effect.runSync(Scope.make())
  readonly db = Effect.runSync(
    Effect.gen({ self: this }, function* () {
      const db = yield* makeDurableObjectSqlite(this.ctx.storage)
      yield* migrateSqlite(db)
      return db
    }).pipe(
      Effect.provideService(Scope.Scope, this.storageScope),
      Effect.provideService(Scheduler.PreventSchedulerYield, true)
    )
  )
  private foregroundSizing: Turn | undefined
  private writable<TError>(failure: (cause: unknown) => TError) {
    return this.botConfiguration.read().pipe(
      Effect.map((configuration) => configuration?.status !== "archived"),
      Effect.mapError(failure)
    )
  }
  readonly conversations = new ConversationStore(this.db, {
    model: this.env.MODEL_ID,
    thinking: "medium",
  })
  readonly recovery = new RunRecoveryStore(this.db)
  readonly credentialLedger = new SqliteCredentials(
    this.db,
    Redacted.make(this.env.OPENAI_CREDENTIAL)
  )
  readonly credentials = accountCredentials(async (provider, signal) => {
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        this.modelCredentialProgram(provider).pipe(
          Effect.map((value) => (value ? nativeAccountToken(value) : undefined))
        ),
        { signal }
      )
    )
  })
  readonly connectionStore = new ConnectionStore(this.db)
  readonly mcp = new MCPClientManager("durable-pi", "1.0.0", {
    createAuthProvider: (callbackUrl) =>
      new ConnectionOAuthProvider(
        this.ctx.storage,
        this.connectionStore,
        callbackUrl
      ),
  })
  readonly connectionClient = mcpConnectionClient(this.mcp)
  readonly remoteSelection = sqliteRemoteSelection(this.connectionStore)
  private executorDefaults: RemoteTool[] = []
  readonly accessStore = new AccessStore(this.db, () =>
    this.connectionStore.selection().pipe(
      Effect.map((selection) => [
        ...builtInTools,
        ...connectedToolPolicies(selection.tools, this.executorDefaults),
      ]),
      Effect.mapError(
        (cause) =>
          new AccessStorageError({ operation: "read tool catalog", cause })
      )
    )
  )
  readonly access = new AccessGate(
    this.accessStore,
    (turnId, tool) =>
      Effect.gen({ self: this }, function* () {
        const turn = yield* this.conversations.get(turnId)
        return (
          !!turn &&
          (["queued", "preparing", "running"].includes(turn.status) ||
            (turn.status === "done" &&
              (yield* this.coordination.rootLive(turnId)) &&
              (coordinationToolNames.has(tool) ||
                Schema.is(ReadTool)(tool)))) &&
          (yield* this.recovery.get(turnId))?.view?.phase !== "blocked" &&
          (yield* this.routineAuthority.canRun(turnId)) &&
          (yield* this.botConfiguration.read())?.status !== "archived"
        )
      }).pipe(
        Effect.mapError(
          (cause) =>
            new AccessStorageError({ operation: "read tool authority", cause })
        )
      ),
    () => this.notifyConversation(),
    () => this.ctx.id.toString()
  )
  readonly protectTool = guardedTools(
    this.access,
    (api) =>
      this.delegations.root(Number(api.conversationId)).pipe(
        Effect.flatMap((root) =>
          Effect.gen({ self: this }, function* () {
            if (root) return root
            const turn = yield* this.active()
            return turn?.session_id === String(api.conversationId)
              ? turn.id
              : undefined
          })
        )
      ),
    new Set([
      ...recoverableObjectTools,
      ...recoverablePlanTools,
      "share_image",
      "share_file",
      "delegate_tasks",
      "spawn_agents",
      "background_tasks",
      "delegate_bot",
    ]),
    (program, options) =>
      this.actorRuntime.runPromiseExit(
        this.familyModelOwnerProgram().pipe(
          Effect.andThen(program),
          Effect.provide(WorkerTelemetry)
        ),
        options
      )
  )
  readonly skills = new SkillStore(this.db)
  readonly botConfiguration = new BotConfigurationStore(this.db)
  readonly delegationLedger = piDelegationLedger(
    () => this.harness.pi(),
    () => this.registry.snapshot().extension("delegated-reader")!,
    () => this.registry.snapshot().extension("delegated-reader")?.tools ?? [],
    (child) =>
      this.coordination.store.childRequests(child).pipe(
        Effect.mapError(
          () =>
            new DelegationFailure({
              code: "unavailable",
              message: "Could not read child messages.",
            })
        )
      )
  )
  readonly coordination = personalCoordination(this)
  readonly protectCoordinationTool: (
    tool: ToolRegistration
  ) => ToolRegistration = guardedTools(
    this.access,
    (api) =>
      this.coordination.service
        .source(Number(api.conversationId))
        .pipe(Effect.map((agent) => agent.address.sessionId)),
    new Set(["send_message"]),
    (program, options) =>
      this.actorRuntime.runPromiseExit(
        this.familyModelOwnerProgram().pipe(
          Effect.andThen(program),
          Effect.provide(WorkerTelemetry)
        ),
        options
      )
  )
  readonly coordinationTools: ToolRegistration[] = coordinationTools(
    this.coordination.service,
    (work, signal) => this.run(work, { signal })
  ).map(this.protectCoordinationTool)
  readonly apps = new AppStore(this.db, () =>
    this.writable(
      (cause) => new AppStorageError({ operation: "read app authority", cause })
    )
  )
  readonly summaryRoutes = new SummaryRoutes(this.db)
  readonly summaryRoutingLayer = summaryRoutingApplication(this.summaryRoutes)
  readonly summaryInputs: SummaryInputs = {
    settings: () => summaryInput(this.conversationService.jobSetting("memory")),
    catalog: () => summaryInput(this.catalogProgram()),
  }
  readonly backupStatusLedger = new SqliteBackupStatus(this.db)
  private readonly catalogLayer = sqliteAgentCatalog(this.db)
  readonly actorRuntime = ManagedRuntime.make(
    Layer.mergeAll(
      this.familyAdmissionLayer(),
      terminalAuthoritySyncLayer(
        this.env.TERMINAL_SERVICE,
        this.ctx.id.toString()
      ),
      usageApplication(new SqliteUsage(this.db), () => crypto.randomUUID()),
      piModelStreamsLayer,
      activityApplication(
        new SqliteActivityRecords(this.db),
        {
          profiles: (): ReturnType<ActivitySources["profiles"]> =>
            activitySource(this.catalog.list()),
          pausedSummaries: (): ReturnType<ActivitySources["pausedSummaries"]> =>
            activitySource(
              this.memory
                .issues()
                .pipe(
                  Effect.map(
                    (issues) =>
                      issues.filter((issue) => issue.retryAt === null).length
                  )
                )
            ),
          backupError: (): ReturnType<ActivitySources["backupError"]> =>
            activitySource(
              this.backupStatus
                .read()
                .pipe(Effect.map((status) => status?.error ?? null))
            ),
          totals: (id): ReturnType<ActivitySources["totals"]> =>
            activitySource(this.inferenceUsage.totals(id)),
        },
        this.ctx.id.toString()
      ),
      backgroundApplication(
        new SqliteBackgroundMailbox(this.db),
        (id) =>
          Effect.gen({ self: this }, function* () {
            const turn = yield* this.conversations.get(id)
            if (
              !turn ||
              (yield* this.botConfiguration.read())?.status === "archived" ||
              ["failed", "cancelled", "stopping"].includes(turn.status) ||
              !(yield* this.routineAuthority.canRun(id))
            )
              return "cancelled" as const
            return turn.status === "done"
              ? ("done" as const)
              : ("active" as const)
          }).pipe(
            Effect.mapError(
              (cause) =>
                new ConversationStorageError({
                  operation: "read background authority",
                  cause,
                })
            )
          ),
        this.ctx.id.toString(),
        () => crypto.randomUUID(),
        backgroundRemote(this.ctx.id.toString(), (id) =>
          this.env.BACKGROUND.getByName(
            backgroundObjectName(this.ctx.id.toString(), id)
          )
        ),
        {
          active: () => this.active().pipe(Effect.map((turn) => !!turn)),
          backgroundActive: () =>
            this.active().pipe(Effect.map((turn) => !!turn?.origin)),
          prearm: () =>
            observeConversationSchedule("arm conversation discovery", () =>
              this.runner.armDiscovery()
            ).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Conversation recovery could not be scheduled.",
                  })
              )
            ),
          wakeConversation: () =>
            observeConversationSchedule("wake conversation", () =>
              this.runner.wake()
            ).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Conversation recovery could not be scheduled.",
                  })
              )
            ),
          armBackground: (deadline) =>
            observeConversationSchedule("arm background discovery", () =>
              this.backgroundRunner.armBackground(deadline)
            ).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Background recovery could not be scheduled.",
                  })
              )
            ),
          wakeBackground: () =>
            observeConversationSchedule("wake background work", () =>
              this.backgroundRunner.wake()
            ).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Background recovery could not be scheduled.",
                  })
              )
            ),
          notify: () => Effect.sync(() => this.notifyConversation()),
          admission: {
            transactionGroup: this.db,
            admit: (handoff, report, discoveryDeadline) =>
              this.conversations
                .admit(
                  {
                    operationId: handoff.reportId,
                    text: report,
                    provenance: this.messageProvenance(
                      { kind: "service", id: "background-delegation" },
                      handoff.turnId
                    ),
                    origin: {
                      kind: "background",
                      groupId: handoff.id,
                      turnId: handoff.turnId,
                    },
                  },
                  undefined,
                  [],
                  handoff.route,
                  { discoveryDeadline }
                )
                .pipe(Effect.map((admission) => admission.turn.id)),
            stop: (reportId, options) =>
              this.conversations
                .requestStop(reportId, options)
                .pipe(Effect.asVoid),
          },
        }
      ),
      delegationApplication(
        this.delegationLedger,
        {
          current: (id, conversationId) =>
            Effect.gen({ self: this }, function* () {
              const turn = yield* this.conversations.get(id)
              return (
                turn?.status === "running" &&
                turn.session_id === String(conversationId) &&
                (yield* this.routineAuthority.canRun(id)) &&
                (yield* this.botConfiguration.read())?.status !== "archived"
              )
            }).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Could not confirm the parent request.",
                  })
              )
            ),
          cancelled: (id) =>
            Effect.gen({ self: this }, function* () {
              return (
                ["stopping", "cancelled", "failed"].includes(
                  (yield* this.conversations.get(id))?.status ?? "cancelled"
                ) ||
                (yield* this.botConfiguration.read())?.status === "archived" ||
                (yield* this.coordination.store.closed(id)) ||
                !(yield* this.routineAuthority.canRun(id))
              )
            }).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Could not confirm the parent request.",
                  })
              )
            ),
        },
        {
          arm: () =>
            observeCoordinationSchedule("arm coordination discovery", () =>
              this.coordinationRunner.armDiscovery()
            ).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message:
                      "Could not retain recovery for the delegated task.",
                  })
              )
            ),
          wake: () =>
            observeCoordinationSchedule("wake coordination", () =>
              this.coordinationRunner.wake()
            ).pipe(
              Effect.mapError(
                () =>
                  new DelegationFailure({
                    code: "unavailable",
                    message: "Could not wake the delegated task.",
                  })
              )
            ),
        }
      ),
      credentialApplication(
        this.credentialLedger,
        this.createCredentialRefresher(),
        (work) => this.ctx.waitUntil(this.run(work))
      ),
      catalogApplication(
        ownerCatalogSource(
          () => this.familyModelOwnerProgram(),
          (owner) => accountRpc(this.env.AGENT.getByName(owner)).catalog(),
          openaiCatalogSource(
            () =>
              this.credentialService.resolve("openai").pipe(
                preserveFatal,
                Effect.mapError(
                  () =>
                    new ModelUnavailable({
                      message:
                        "Reconnect ChatGPT to verify model availability.",
                    })
                ),
                Effect.map((value) =>
                  value ? toNativeCredential(value) : undefined
                )
              ),
            () => openaiProvider().getModels(),
            undefined,
            () =>
              this.credentialService.connection().pipe(
                preserveFatal,
                Effect.mapError(
                  () =>
                    new ModelUnavailable({
                      message:
                        "Reconnect ChatGPT to verify model availability.",
                      reason: "denied",
                    })
                )
              )
          ),
          (owner) => this.ctx.id.equals(this.env.AGENT.idFromName(owner))
        ),
        {
          storage: catalogStorage(this.ctx.storage),
          retain: (work) => this.ctx.waitUntil(this.run(work)),
        }
      ),
      executionApplication(
        new ExecutionStore(this.db),
        codeService(this.env.EXECUTION_SERVICE),
        () => this.writable(() => new ExecutionStorageError())
      ),
      sqliteBrowserLayer(
        this.db,
        new CloudflareBrowser(this.env.BROWSER),
        () => this.writable(() => new BrowserStorageError()),
        browserWake(() => this.browserCleanup.wake())
      ),
      backupStatusApplication(this.backupStatusLedger),
      this.catalogLayer,
      agentCatalogHttp.pipe(Layer.provide(this.catalogLayer)),
      configurationApplication(
        appConfiguration(this.db, this.botConfiguration, this.apps)
      ),
      recoveryApplication(this.recovery).pipe(
        Layer.provide(webCryptoRecoveryLayer)
      ),
      workspaceLayer(
        this.db,
        this.env.WORKSPACE_ASSETS,
        `files/${this.ctx.id.toString()}`,
        () => this.writable(() => new WorkspaceUnavailable()),
        {
          document: documentService(this.env.DOCUMENT_SERVICE),
          video: videoService(
            this.env.TERMINAL_SERVICE,
            this.ctx.id.toString()
          ),
          image: prepareImage(this.env.IMAGES),
          audio: transcribeAudio(this.env.AI),
          arm: (): Effect.Effect<number, WorkspaceUnavailable> =>
            observeWorkspaceSchedule("arm file preparation discovery", () =>
              this.extraction.armDiscovery()
            ),
        }
      ),
      Layer.unwrap(
        Effect.map(MemoryTransaction, (memory) =>
          sqliteConversationJournal(this.db, this.conversations, memory, {
            arm: () => this.memoryDiscoveryProgram(),
          })
        )
      ).pipe(Layer.provideMerge(sqliteMemoryLayer(this.db))),
      webCryptoLayer,
      bucketLayer(this.backupBucket),
      summaryApplication(this.summaryInputs, this.createSummaryProvider()).pipe(
        Layer.provideMerge(this.summaryRoutingLayer)
      ),
      conversationApplication(this.conversations),
      piConversationLayer(
        () => this.harness,
        () => this.env.MODEL_ID,
        () => this.coordinationTools
      ),
      connectionApplication(this.connectionStore, this.connectionClient, () =>
        connectionNative(() => this.connectionAuthority())
      ),
      appApplication(this.apps),
      skillApplication(this.skills),
      planningApplication(
        piPlanLedger(
          () => this.harness.pi(),
          (tx) => this.transactionPlanEvidence(tx)
        ),
        this.createPlanAuthority(),
        planDigest
      ),
      objectApplication(
        piObjectLedger(() => this.harness.pi()),
        (source) => this.canChangeObject(source),
        objectDigest
      ),
      webhookApplication(() =>
        this.writable(
          (cause) =>
            new WebhookStorageError({
              operation: "read webhook authority",
              cause,
            })
        )
      ).pipe(
        Layer.provide(sqliteWebhookPersistence(this.db)),
        Layer.provideMerge(
          routineApplication(
            () =>
              this.writable(
                (cause) =>
                  new RoutineStorageError({
                    operation: "read routine authority",
                    cause,
                  })
              ),
            () => crypto.randomUUID()
          ).pipe(Layer.provide(sqliteRoutinePersistence(this.db)))
        )
      )
    )
  )
  readonly credentialService: typeof ModelCredentials.Service =
    this.actorRuntime.runSync(ModelCredentials)
  readonly chatGPTSignIn = new ChatGPTSignIn(
    this.ctx.storage,
    this.credentialLedger,
    this.credentialService,
    () => this.modelAdminProgram()
  )
  readonly workspaceService: typeof Workspace.Service =
    this.actorRuntime.runSync(Workspace)
  readonly configurationService: typeof BotConfiguration.Service =
    this.actorRuntime.runSync(BotConfiguration)
  readonly recoveryService: typeof RunRecovery.Service =
    this.actorRuntime.runSync(RunRecovery)
  readonly memory: typeof MemoryRepository.Service =
    this.actorRuntime.runSync(MemoryRepository)
  readonly backupStatus: typeof MemoryBackupStatus.Service =
    this.actorRuntime.runSync(MemoryBackupStatus)
  readonly memoryHost: MemoryHost<
    | MemorySchedulingError
    | Effect.Error<ReturnType<typeof this.conversationService.active>>
  > = {
    active: () =>
      this.conversationService.active().pipe(Effect.map((turn) => !!turn)),
    notify: () => Effect.sync(() => this.notifyConversation()),
    armCompactor: () =>
      memoryWake("arm compactor", () => this.compactor.armDiscovery()).pipe(
        Effect.map((deadline) => ({
          deadline,
          current: () => this.compactor.discoveryCurrent(deadline),
        }))
      ),
    armBackup: () =>
      memoryWake("arm backup", () => this.backups.armDiscovery()),
    wakeCompactor: () =>
      memoryWake("wake compactor", () => this.compactor.wake()),
    wakeBackup: () => memoryWake("wake backup", () => this.backups.wake()),
    wakeConversation: () =>
      memoryWake("wake conversation", () => this.runner.wake()),
  }
  readonly memoryMaintenance = memoryMaintenance(this.memoryHost)
  readonly importMemory = memoryImport(
    this.actorRuntime.runSync(MemoryTransaction),
    memoryImportAuthority(this.db, () =>
      this.conversations.active().pipe(Effect.map((turn) => !!turn))
    ),
    this.memoryHost
  )
  readonly memoryTools = memoryTools(this.memory, (program, signal) =>
    this.run(program, { signal })
  )
  readonly summaryRouting: typeof SummaryRouting.Service =
    this.actorRuntime.runSync(SummaryRouting)
  readonly summaryModel: typeof SummaryModel.Service =
    this.actorRuntime.runSync(SummaryModel)
  readonly skillService: typeof Skills.Service =
    this.actorRuntime.runSync(Skills)
  readonly conversationService: typeof Conversations.Service =
    this.actorRuntime.runSync(Conversations)
  readonly conversationExecution = this.actorRuntime.runSync(
    ConversationExecution
  )
  readonly conversationJournal: typeof ConversationJournal.Service =
    this.actorRuntime.runSync(ConversationJournal)
  readonly connections: typeof RemoteConnections.Service =
    this.actorRuntime.runSync(RemoteConnections)
  readonly appService: typeof Apps.Service = this.actorRuntime.runSync(Apps)
  readonly appPump = appEventPump<
    | Effect.Error<ReturnType<PersonalAgent["modelConnectedProgram"]>>
    | AgentConflict
    | AgentStorageError
    | AgentSynchronizationError,
    never
  >(this.appService, {
    active: () =>
      this.configurationService
        .read()
        .pipe(
          Effect.map((configuration) => configuration?.status !== "archived")
        ),
    modelConnected: () => this.modelConnectedProgram(),
    prearm: () =>
      observeConversationSchedule("arm conversation discovery", () =>
        this.runner.armDiscovery()
      ).pipe(
        Effect.mapError(
          () =>
            new AgentSynchronizationError({
              operation: "arm conversation discovery",
            })
        )
      ),
    wakeConversation: () =>
      agentNativeOperation("wake conversation", () => this.runner.wake()),
    admission: {
      transactionGroup: this.db,
      admit: (event, discoveryDeadline) =>
        Effect.gen({ self: this }, function* () {
          return (yield* this.conversations.admit(
            {
              operationId: event.turnId,
              provenance: this.messageProvenance({
                kind: "service",
                id: "app-event",
              }),
              text: event.text,
            },
            undefined,
            (yield* this.skills.selection().pipe(
              Effect.mapError(
                (cause) =>
                  new ConversationStorageError({
                    operation: "read admission skills",
                    cause,
                  })
              )
            )).skills,
            undefined,
            { discoveryDeadline }
          )).turn.id
        }),
    },
    notify: () => Effect.sync(() => this.notifyConversation()),
  })
  readonly catalog: typeof AgentCatalog.Service =
    this.actorRuntime.runSync(AgentCatalog)
  readonly catalogHttp: typeof AgentCatalogHttp.Service =
    this.actorRuntime.runSync(AgentCatalogHttp)
  readonly terminalAuthoritySync = this.actorRuntime.runSync(
    TerminalAuthoritySync
  )
  readonly configurationHost: AgentConfigurationHost<
    | AgentStorageError
    | Effect.Error<ReturnType<typeof synchronizeTerminalAuthority>>
    | Effect.Error<ReturnType<Workspace["Service"]["extractionPending"]>>
    | Effect.Error<ReturnType<Apps["Service"]["pending"]>>
    | Effect.Error<ReturnType<Routines["Service"]["nextWake"]>>
  > = {
    invalidateApps: () =>
      invalidateArchivedApps(this.db, this.botConfiguration, () =>
        this.webApps.invalidate()
      ),
    syncTerminal: (projection) => this.terminalAuthoritySync.sync(projection),
    wakeBrowser: () =>
      agentNativeOperation("wake browser cleanup", () =>
        this.browserCleanup.wake()
      ),
    extractionPending: () => this.workspaceService.extractionPending(),
    wakeExtraction: () =>
      agentNativeOperation("wake extraction", () => this.extraction.wake()),
    appsPending: () =>
      this.appService.pending().pipe(Effect.map((events) => events.length > 0)),
    wakeApps: () =>
      agentNativeOperation("wake app events", () => this.appEvents.wake()),
    routinesPending: () =>
      this.routines.nextWake().pipe(Effect.map((next) => next !== undefined)),
    wakeRoutines: () =>
      agentNativeOperation("wake routines", () => this.routineRunner.wake()),
  }
  readonly synchronizeConfiguration = configureAgent(
    this.configurationService,
    this.configurationHost
  )
  readonly archiveProfile = archiveAgent(this.catalog, (owner, profile) =>
    agentRpcNative(() =>
      agentRpc(
        this.env.AGENT.getByName(agentObjectName(owner, profile.id))
      ).configure(profile.id === homeAgentId ? "" : owner, profile)
    ).pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.failCause(
          Cause.map(cause, (error) =>
            error._tag === "AgentRuntimeUnavailable"
              ? new AgentSynchronizationError({
                  operation: "project bot profile",
                })
              : error
          )
        )
      )
    )
  )
  readonly routines: typeof Routines.Service =
    this.actorRuntime.runSync(Routines)
  readonly routineAuthority: typeof RoutineAuthority.Service =
    this.actorRuntime.runSync(RoutineAuthority)
  readonly webhooks: typeof Webhooks.Service =
    this.actorRuntime.runSync(Webhooks)
  readonly messageCommit = guardedMessageAdmission(
    this.conversations,
    this.botConfiguration,
    this.actorRuntime.runSync(WorkspaceAdmission),
    this.skills,
    conversationTransactions(this.db)
  )
  readonly resumeAttachments = resumeAttachments(
    this.conversations,
    this.workspaceService,
    this.botConfiguration,
    this.actorRuntime.runSync(WorkspaceAdmission),
    conversationTransactions(this.db)
  )
  readonly messageAdmission = messageAdmission<
    ConversationExecutionError | AgentConflict | AgentStorageError,
    never
  >(this.conversationService, this.workspaceService, this.messageCommit, {
    connected: () => this.conversationConnected(),
    archived: () =>
      this.configurationService
        .read()
        .pipe(
          Effect.map((configuration) => configuration?.status === "archived")
        ),
    catalog: () => this.catalogProgram(),
    prearm: () =>
      observeConversationSchedule("arm conversation discovery", () =>
        this.runner.armDiscovery()
      ),
    wake: () =>
      Effect.gen({ self: this }, function* () {
        yield* conversationNativeOperation("wake conversation", () =>
          this.runner.wake()
        )
        if (
          yield* this.workspaceService.extractionPending().pipe(
            Effect.mapError(
              (cause) =>
                new ConversationExecutionError({
                  operation: "check attachment preparation",
                  cause,
                })
            )
          )
        )
          yield* conversationNativeOperation(
            "wake attachment preparation",
            () => this.extraction.wake()
          )
      }),
    notify: () => Effect.sync(() => this.notifyConversation()),
  })
  private channelAdmission(input: Submission) {
    return Effect.gen({ self: this }, function* () {
      const access = yield* this.familyStateProgram()
      if (!access)
        return yield* new CredentialUnavailable({
          message: "Your family access has ended.",
        })
      return yield* this.messageAdmission({
        ...input,
        provenance: this.messageProvenance({ kind: "human", id: access.owner }),
      })
    })
  }
  readonly retryMessage = retryMessage(
    this.conversationService,
    this.messageAdmission
  )
  private readonly conversationStopHost = {
    prearm: () =>
      observeConversationSchedule("arm conversation discovery", () =>
        this.runner.armDiscovery()
      ),
    wake: () =>
      observeConversationSchedule("wake conversation", () =>
        this.runner.wake()
      ),
    wakeBackground: () =>
      observeConversationSchedule("wake background work", async () => {
        await this.backgroundRunner.wake()
        await this.coordinationRunner.wake()
      }),
    notify: () =>
      Effect.sync(() => {
        this.access.notify()
        this.notifyConversation()
      }),
  }
  readonly stopConversation = stopConversation(
    {
      requestStop: (id, options) =>
        conversationTransactions(this.db).atomic(() =>
          Effect.gen({ self: this }, function* () {
            yield* this.coordination.stop(id).pipe(
              Effect.mapError(
                (cause) =>
                  new ConversationStorageError({
                    operation: "stop agent session",
                    cause,
                  })
              )
            )
            const root = yield* this.conversations.requestStop(id, options)
            if (root)
              yield* this.accessStore.cancel(root).pipe(
                Effect.mapError(
                  (cause) =>
                    new ConversationStorageError({
                      operation: "revoke conversation access",
                      cause,
                    })
                )
              )
            return root
          })
        ),
    },
    this.conversationStopHost
  )
  private readonly stopRoutine = stopConversation(
    {
      requestStop: (id, options) =>
        conversationTransactions(this.db).atomic(() =>
          Effect.gen({ self: this }, function* () {
            const run = yield* this.routines.requestStopRun(id)
            if (!run || (run.status !== "queued" && run.status !== "stopping"))
              return undefined
            const root = yield* this.conversations.requestStop(
              run.turnId,
              options
            )
            yield* this.accessStore.cancel(run.turnId).pipe(
              Effect.mapError(
                (cause) =>
                  new ConversationStorageError({
                    operation: "revoke routine access",
                    cause,
                  })
              )
            )
            return root
          })
        ),
    },
    {
      ...this.conversationStopHost,
      wakeBackground: () =>
        this.conversationStopHost
          .wakeBackground()
          .pipe(
            Effect.andThen(
              observeConversationSchedule("wake routines", () =>
                this.routineRunner.wake()
              )
            )
          ),
    }
  )
  readonly retryConversationStop = retryConversationStop(
    this.conversationService,
    this.conversationStopHost
  )
  readonly checkConversationReply = checkConversationReply({
    inspect: (id, revision) =>
      this.conversationPump.run("inspect", { id, revision }).pipe(
        Effect.mapError((cause) => {
          switch (cause._tag) {
            case "PlanFailure":
            case "RoutineConflict":
            case "RoutineStorageError":
              return new ConversationExecutionError({
                operation: "check conversation",
                cause,
              })
            default:
              return cause
          }
        })
      ),
    notify: () => Effect.sync(() => this.notifyConversation()),
  })
  readonly emailStore = new EmailStore(this.db)
  readonly whatsappStore = new WhatsAppStore(this.db)
  private wakeWhatsApp() {
    return agentNative("wake WhatsApp", () => this.whatsappRunner.wake()).pipe(
      Effect.mapError(() => new WhatsAppUnavailable())
    )
  }
  private whatsappTurn(id: string) {
    return Effect.gen({ self: this }, function* () {
      const turn = yield* this.conversations.get(id)
      if (!turn || turn.origin?.kind !== "whatsapp") return undefined
      const access = yield* this.access.state()
      return {
        status: turn.status,
        error: turn.error,
        preparingFiles: turn.files_pending ?? false,
        answer: turn.answer,
        files: (yield* this.workspaceService.replyFiles(id)).map(
          (file) => file.id
        ),
        needsApproval: access.approvals.some(
          (approval) => approval.turnId === id && approval.status === "pending"
        ),
      }
    }).pipe(
      Effect.mapError(
        () => new WhatsAppStorageError({ operation: "read conversation" })
      )
    )
  }
  private importWhatsAppMedia(owner: string, id: string, media: WhatsAppMedia) {
    return importWhatsAppMedia(this.workspaceService, (source) =>
      Effect.gen({ self: this }, function* () {
        const result = yield* whatsappRemote(async () => {
          const bridge = await getAgentByName(this.env.WHATSAPP, owner)
          return bridge.downloadMedia(source)
        }).pipe(
          Effect.mapError((error) =>
            error._tag === "WhatsAppStorageError"
              ? new WhatsAppUnavailable()
              : error
          )
        )
        if (!result.ok)
          return yield* result.retryable
            ? new WhatsAppUnavailable()
            : new WhatsAppRejected({
                message:
                  "This attachment is unavailable, invalid or too large. Send a supported image or audio file up to 8 MB.",
              })
        return result.bytes
      })
    )(id, media)
  }
  private whatsapp(owner: string): ReturnType<typeof whatsappApplication> {
    const profiles = () =>
      this.catalog
        .list()
        .pipe(
          Effect.mapError(
            () => new WhatsAppStorageError({ operation: "read agents" })
          )
        )
    const profile = (id: AgentId) =>
      profiles().pipe(
        Effect.map((agents) => agents.find((agent) => agent.id === id))
      )
    const active = (id: AgentId) =>
      profile(id).pipe(
        Effect.map(
          (agent) => whatsappConfigured(this.env) && agent?.status === "active"
        )
      )
    const connected = (id: AgentId) =>
      Effect.gen({ self: this }, function* () {
        const agent = yield* profile(id)
        if (agent?.status !== "active") return yield* new WhatsAppUnavailable()
        const peer = this.env.AGENT.getByName(agentObjectName(owner, id))
        yield* observeAgentRpc(() =>
          agentRpc(peer).configure(owner, agent, owner)
        ).pipe(Effect.mapError(() => new WhatsAppUnavailable()))
        return peer
      })
    const exportMedia = (
      agentId: AgentId,
      id: string
    ): Effect.Effect<WhatsAppMediaExport, WhatsAppFailure> =>
      agentId === homeAgentId
        ? exportWhatsAppMedia(this.workspaceService, id)
        : whatsappRemote(() =>
            whatsappRpc(
              this.env.AGENT.getByName(agentObjectName(owner, agentId))
            ).exportMedia(owner, id)
          )
    return whatsappApplication(this.whatsappStore, {
      reconcile: () => whatsappNative(() => this.whatsappRunner.reconcile()),
      armReply: (deadline) =>
        whatsappNative(() => this.whatsappRunner.armReply(deadline)),
      control: (body, id) =>
        agentNative("control task from WhatsApp", (signal) =>
          this.taskAction(taskCommand(body)!, id, signal)
        ).pipe(Effect.mapError(() => new WhatsAppUnavailable())),
      profiles,
      active,
      configured: () => whatsappConfigured(this.env),
      contactUrl: () =>
        /^[1-9]\d{6,14}$/.test(this.env.WHATSAPP_BUSINESS_NUMBER)
          ? `https://wa.me/${this.env.WHATSAPP_BUSINESS_NUMBER}`
          : null,
      name: (id) => profile(id).pipe(Effect.map((agent) => agent?.name ?? id)),
      wake: () => this.wakeWhatsApp(),
      reviewUrl: (id) => `${this.env.EMAIL_REVIEW_URL}/agents/${id}`,
      media: (record) =>
        Effect.gen({ self: this }, function* () {
          if (!record.media) return yield* new WhatsAppUnavailable()
          if (record.agentId === homeAgentId)
            return yield* this.importWhatsAppMedia(
              owner,
              record.id,
              record.media
            )
          const peer = yield* connected(record.agentId)
          return yield* whatsappRemote(() =>
            whatsappRpc(peer).importMedia(owner, record.id, record.media!)
          )
        }),
      admit: (id, input) =>
        Effect.gen({ self: this }, function* () {
          if (id === homeAgentId)
            return yield* this.channelAdmission(input).pipe(
              Effect.mapError(() => new WhatsAppUnavailable())
            )
          const peer = yield* connected(id)
          if (input.origin?.kind !== "whatsapp")
            return yield* new WhatsAppUnavailable()
          const origin = input.origin
          return yield* whatsappRemote(() =>
            whatsappRpc(peer).submit(owner, {
              id: input.operationId,
              body: input.text,
              sender: origin.sender,
              messageId: origin.messageId,
              files: input.files,
            })
          )
        }),
      turn: (id, turnId) =>
        id === homeAgentId
          ? this.whatsappTurn(turnId)
          : whatsappRemote(() =>
              whatsappRpc(
                this.env.AGENT.getByName(agentObjectName(owner, id))
              ).turn(owner, turnId)
            ).pipe(Effect.map((turn) => turn ?? undefined)),
      send: (record: WhatsAppRecord, reply: string) =>
        Effect.gen({ self: this }, function* () {
          const image = record.outboundFileId
            ? yield* exportMedia(record.agentId, record.outboundFileId).pipe(
                Effect.mapError(
                  () => new WhatsAppSendFailed({ uncertain: false })
                )
              )
            : undefined
          return yield* Effect.tryPromise({
            try: async () => {
              const bridge = await getAgentByName(this.env.WHATSAPP, owner)
              const result = await bridge.send(record.threadId, reply, image)
              if (!result.ok)
                throw new WhatsAppSendFailed({ uncertain: result.uncertain })
              return result.id
            },
            catch: (error) =>
              error instanceof WhatsAppSendFailed
                ? error
                : new WhatsAppSendFailed({ uncertain: true }),
          })
        }),
    })
  }
  async stepWhatsApp(): Promise<LifecycleJobOutcome> {
    if (!(await this.familyAdmission())) return
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        Effect.gen({ self: this }, function* () {
          if (!(yield* this.whatsappStore.pending()).length) return undefined
          const identity = yield* this.communication.mailbox.identity()
          const next = yield* this.whatsapp(identity.owner).pump()
          return next === undefined ? undefined : { rescheduleAt: next }
        }).pipe(Effect.provide(WorkerTelemetry))
      )
    )
  }
  async whatsappV1(raw: unknown): Promise<Schema.Json> {
    const work = Effect.gen({ self: this }, function* () {
      const input = yield* Schema.decodeUnknownEffect(WhatsAppRequest)(raw)
      const config = yield* this.configurationService.read()
      if (input._tag === "Receive") {
        if (
          !this.ctx.id.equals(this.env.AGENT.idFromName(input.owner)) ||
          input.input.sender !== this.env.WHATSAPP_OWNER_ID
        )
          return yield* new WhatsAppUnavailable()
        yield* this.communicationIdentity(input.owner, homeAgentId)
        return yield* this.whatsapp(input.owner).receive(input.input)
      }
      const identity = yield* this.communication.mailbox.identity()
      if (
        identity.owner !== input.owner ||
        !this.ctx.id.equals(
          this.env.AGENT.idFromName(agentObjectName(input.owner, identity.bot))
        )
      )
        return yield* new WhatsAppUnavailable()
      if (input._tag === "Turn")
        return (yield* this.whatsappTurn(input.id)) ?? null
      if (input._tag === "ExportMedia")
        return yield* exportWhatsAppMedia(this.workspaceService, input.id)
      if (input._tag === "ImportMedia") {
        if (!whatsappConfigured(this.env))
          return yield* new WhatsAppUnavailable()
        return yield* this.importWhatsAppMedia(
          input.owner,
          input.id,
          input.media
        )
      }
      if (
        config?.status !== "active" ||
        input.input.sender !== this.env.WHATSAPP_OWNER_ID ||
        !whatsappConfigured(this.env)
      )
        return yield* new WhatsAppUnavailable()
      yield* this.channelAdmission({
        operationId: input.input.id,
        text: input.input.body,
        mode: "followUp",
        files: input.input.files,
        origin: {
          kind: "whatsapp",
          sender: input.input.sender,
          messageId: input.input.messageId,
        },
      })
      return true
    }).pipe(
      preserveFatal,
      Effect.mapError((error) =>
        Schema.is(WhatsAppRejected)(error) ||
        Schema.is(WhatsAppStorageError)(error)
          ? error
          : new WhatsAppUnavailable()
      )
    )
    return WhatsAppOutcome.encode(await this.actorRuntime.runPromiseExit(work))
  }
  readonly emailPump = emailPump(this.emailStore, {
    armReply: (deadline) =>
      agentNative("arm email reply recovery", () =>
        this.emailRunner.armReply(deadline)
      ).pipe(Effect.mapError(() => new EmailUnavailable())),
    control: (record) =>
      agentNative("control task from email", (signal) =>
        this.taskAction(taskCommand(record.body)!, undefined, signal)
      ).pipe(Effect.mapError(() => new EmailUnavailable())),
    active: () =>
      this.configurationService.read().pipe(
        Effect.map(
          (configuration) =>
            this.emailReady() && configuration?.status === "active"
        ),
        Effect.mapError(
          () => new EmailStorageError({ operation: "read agent" })
        )
      ),
    admit: (input) =>
      this.channelAdmission(input).pipe(
        Effect.mapError(() => new EmailUnavailable())
      ),
    turn: (id) =>
      this.conversations
        .get(id)
        .pipe(
          Effect.mapError(
            () => new EmailStorageError({ operation: "read conversation" })
          )
        ),
    send: (record, reply, ids = []) =>
      emailAttachments(this.workspaceService, ids).pipe(
        Effect.mapError(() => new EmailSendFailed({ uncertain: false })),
        Effect.flatMap((attachments) =>
          sendEmailReply(this.env.AGENT_EMAIL, record, reply, attachments)
        )
      ),
    files: (record) =>
      this.workspaceService
        .replyFiles(record.id)
        .pipe(Effect.mapError(() => new EmailUnavailable())),
    ...emailApprovals(this.emailStore, this.access, {
      proofs: emailApprovalProofs(this.env.EMAIL_ADDRESS_SECRET),
      wakeConversation: () =>
        agentNative("wake conversation", () => this.runner.wake()).pipe(
          Effect.mapError(() => new EmailUnavailable())
        ),
      active: () =>
        this.configurationService.read().pipe(
          Effect.map(
            (configuration) =>
              this.emailReady() && configuration?.status === "active"
          ),
          Effect.mapError(() => new EmailUnavailable())
        ),
      members: (id) =>
        this.conversations
          .members(id)
          .pipe(Effect.mapError(() => new EmailUnavailable())),
    }),
    reviewUrl: (record) =>
      Effect.gen({ self: this }, function* () {
        const configuration = yield* this.configurationService.read()
        const id = emailAgent(record.recipient, this.env.AGENT_EMAIL_DOMAIN)
        if (!configuration || !id) return yield* new EmailUnavailable()
        const profile =
          id === homeAgentId
            ? yield* this.catalog.requireActive(id)
            : yield* observeAgentRpc(() =>
                agentRpc(this.env.AGENT.getByName(configuration.owner)).profile(
                  id
                )
              )
        if (!profile) return yield* new EmailUnavailable()
        return `${this.env.EMAIL_REVIEW_URL}/agents/${profile.slug}`
      }).pipe(Effect.mapError(() => new EmailUnavailable())),
  })
  private emailReady() {
    return emailConfigured(
      this.env.AGENT_EMAIL_DOMAIN,
      this.env.EMAIL_ADDRESS_SECRET
    )
  }
  private emailView(owner: string, id: AgentId) {
    return Effect.gen({ self: this }, function* () {
      yield* agentNative("reconcile email", () =>
        this.emailRunner.reconcile()
      ).pipe(
        Effect.mapError(
          () => new EmailStorageError({ operation: "reconcile email" })
        )
      )
      const settings = yield* this.emailStore.settings()
      const configured = this.emailReady()
      const address =
        configured && settings.enabled
          ? yield* Effect.promise(() =>
              emailAddress(
                this.env.EMAIL_ADDRESS_SECRET,
                this.env.AGENT_EMAIL_DOMAIN,
                owner,
                id,
                settings.generation
              )
            )
          : null
      const messages = yield* Effect.forEach(
        yield* this.emailStore.list(),
        (record) =>
          Effect.gen({ self: this }, function* () {
            const { id, subject, state, error, createdAt, delivery } = record
            const turn =
              state === "waiting"
                ? yield* this.conversations
                    .get(id)
                    .pipe(Effect.mapError(() => new EmailUnavailable()))
                : undefined
            return {
              id,
              subject,
              state,
              error,
              createdAt,
              preparingFiles: turn?.files_pending ?? false,
              ...(delivery
                ? { progress: replyDeliveryProgress(delivery) }
                : {}),
            }
          })
      )
      return {
        configured,
        enabled: configured && settings.enabled,
        revision: settings.revision,
        address,
        messages,
      }
    })
  }
  private configureEmail(input: ConfigureEmail) {
    return Effect.gen({ self: this }, function* () {
      if (input.enabled && !this.emailReady())
        return yield* new EmailUnavailable()
      if (
        input.enabled &&
        (yield* this.configurationService.read())?.status !== "active"
      )
        return yield* new EmailRejected({
          message: "Restore this agent before enabling email.",
        })
      yield* this.emailStore.configure(input)
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "AgentStorageError" || error._tag === "AgentConflict"
          ? new EmailStorageError({ operation: "read agent" })
          : error
      )
    )
  }
  private receiveEmail(
    owner: string,
    id: AgentId,
    email: IncomingEmail,
    attachments: readonly import("../workspace/files").Upload[]
  ) {
    return Effect.gen({ self: this }, function* () {
      if (
        !this.emailReady() ||
        !this.ctx.id.equals(
          this.env.AGENT.idFromName(agentObjectName(owner, id))
        )
      )
        return yield* new EmailRejected({
          message: "Unknown agent email address.",
        })
      if (
        email.sender.toLowerCase() !== this.env.OWNER_EMAIL.toLowerCase() ||
        (yield* this.configurationService.read())?.status !== "active"
      )
        return yield* new EmailRejected({
          message: "This agent cannot accept email.",
        })
      const settings = yield* this.emailStore.settings()
      const expected = yield* Effect.promise(() =>
        emailAddress(
          this.env.EMAIL_ADDRESS_SECRET,
          this.env.AGENT_EMAIL_DOMAIN,
          owner,
          id,
          settings.generation
        )
      )
      if (!sameAddress(email.recipient, expected))
        return yield* new EmailRejected({
          message: "Unknown or revoked agent email address.",
        })
      const previous = yield* this.emailStore.get(email.id)
      if (previous && previous.fingerprint !== email.fingerprint)
        return yield* new EmailRejected({
          message: "This Message-ID was already used for different content.",
        })
      if (!previous) {
        for (const attachment of attachments) {
          yield* this.workspaceService
            .upload(attachment)
            .pipe(
              Effect.mapError((error) =>
                error._tag === "FileRejected"
                  ? new EmailRejected({ message: error.message })
                  : new EmailUnavailable()
              )
            )
        }
      }
      return yield* admitReply({
        arm: (deadline) =>
          agentNative("arm email acceptance", () =>
            this.emailRunner.armReply(deadline)
          ).pipe(Effect.mapError(() => new EmailUnavailable())),
        accept: (deadline) =>
          this.emailStore.receive(email, settings.generation, deadline),
        wake: agentNative("wake email", () => this.emailRunner.wake()).pipe(
          Effect.mapError(() => new EmailUnavailable())
        ),
      })
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "AgentStorageError" || error._tag === "AgentConflict"
          ? new EmailStorageError({ operation: "read agent" })
          : error
      )
    )
  }
  async stepEmail(): Promise<LifecycleJobOutcome> {
    if (!(await this.familyAdmission())) return
    const next = await modelCallback(
      this.actorRuntime.runPromiseExit(
        this.emailPump().pipe(Effect.provide(WorkerTelemetry))
      )
    )
    return next === undefined ? undefined : { rescheduleAt: next }
  }
  readonly retrySummary = memorySummaryRetry(
    this.actorRuntime.runSync(MemoryTransaction),
    summaryRetryAuthority(this.botConfiguration),
    this.summaryRoutes,
    this.conversationService,
    {
      catalog: () => this.catalogProgram(),
      arm: () =>
        conversationNativeOperation("arm memory compaction", () =>
          this.compactor.armDiscovery()
        ),
      wake: () =>
        conversationNativeOperation("wake memory compaction", () =>
          this.compactor.wake()
        ),
      notify: () => Effect.sync(() => this.notifyConversation()),
    }
  )
  private webhookAuthorizationProgram(id: string, key: string) {
    if (!Schema.is(RoutineId)(id) || !Schema.is(WebhookKey)(key))
      return Effect.succeed(false)
    return Effect.gen({ self: this }, function* () {
      const hash = yield* Effect.promise(() => digest(key))
      return yield* this.webhooks.authorized(id, hash)
    })
  }
  async webhookAuthorized(id: string, key: string): Promise<boolean> {
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        this.webhookAuthorizationProgram(id, key)
      )
    )
  }
  async webhookAuthorizationV1(raw: unknown): Promise<Schema.Json> {
    const work = this.actorRuntime.runPromiseExit(
      Effect.gen({ self: this }, function* () {
        yield* Effect.yieldNow
        const request = Schema.decodeUnknownSync(WebhookAuthorizationRequest)(
          raw
        )
        return yield* this.webhookAuthorizationProgram(request.id, request.key)
      }).pipe(Effect.provide(WorkerTelemetry))
    )
    this.ctx.waitUntil(work)
    const exit = await work
    if (Exit.isFailure(exit) && WebhookAuthorizationOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return WebhookAuthorizationOutcome.encode(exit)
  }
  readonly routinePump = routinePump<
    | Effect.Error<ReturnType<PersonalAgent["modelConnectedProgram"]>>
    | FamilyAdmissionError
    | AgentSynchronizationError
    | ConversationError
    | AccessError
  >(this.routines, {
    getTurn: (id) => this.conversations.get(id),
    modelConnected: () => this.modelConnectedProgram(),
    canAdmit: () =>
      this.actorRuntime
        .runSync(FamilyAdmission)
        .admit.pipe(Effect.map(Boolean)),
    prearm: () =>
      observeConversationSchedule("arm conversation discovery", () =>
        this.runner.armDiscovery()
      ).pipe(
        Effect.mapError(
          () =>
            new AgentSynchronizationError({
              operation: "arm conversation discovery",
            })
        )
      ),
    wakeConversation: () =>
      agentNativeOperation("wake conversation", () => this.runner.wake()),
    admission: {
      transactionGroup: this.db,
      admit: (run, discoveryDeadline) =>
        Effect.gen({ self: this }, function* () {
          return (yield* this.conversations.admit(
            {
              operationId: run.turnId,
              provenance: this.messageProvenance({
                kind: "service",
                id: "routine",
              }),
              text: `Routine: ${run.title}\n${run.trigger === "manual" ? "Requested now" : run.trigger === "webhook" ? "Triggered by an external event" : "Scheduled for " + new Date(run.scheduledAt).toISOString()}\n\n${run.prompt}\n\nThis run has a ten-minute budget. Follow the bot's current tool permissions; wait for any required approval. Report the useful result or a concrete failure in this conversation.`,
            },
            undefined,
            (yield* this.skills.selection().pipe(
              Effect.mapError(
                (cause) =>
                  new ConversationStorageError({
                    operation: "read admission skills",
                    cause,
                  })
              )
            )).skills,
            undefined,
            { discoveryDeadline }
          )).turn.id
        }),
    },
    stop: (id, discoveryDeadline) =>
      conversationTransactions(this.db)
        .atomic(() =>
          Effect.gen({ self: this }, function* () {
            yield* this.conversations.requestStop(id, { discoveryDeadline })
            yield* this.accessStore.cancel(id)
          })
        )
        .pipe(Effect.tap(() => Effect.sync(() => this.access.notify()))),
    notify: () => Effect.sync(() => this.notifyConversation()),
  })
  readonly objects: typeof Objects.Service = this.actorRuntime.runSync(Objects)
  canChangeObject(source: ChangeSource) {
    return Effect.gen({ self: this }, function* () {
      if ((yield* this.botConfiguration.read())?.status === "archived")
        return false
      if (source.actor === "user") return true
      const turn = source.turnId
        ? yield* this.conversations.get(source.turnId)
        : undefined
      return (
        !!turn &&
        (yield* this.active())?.id === turn.id &&
        ["preparing", "running"].includes(turn.status) &&
        (yield* this.routineAuthority.canRun(turn.id))
      )
    }).pipe(
      Effect.mapError(
        () =>
          new ObjectFailure({
            code: "unavailable",
            message: "Could not confirm the current request.",
          })
      )
    )
  }
  planSource(
    turnId: string
  ): Effect.Effect<PlanSource | undefined, PlanFailure> {
    return Effect.gen({ self: this }, function* () {
      const turn = yield* this.conversations.get(turnId)
      if (
        !turn ||
        turn.parent_id ||
        (yield* this.active())?.id !== turn.id ||
        !["preparing", "running"].includes(turn.status) ||
        (yield* this.botConfiguration.read())?.status === "archived" ||
        !(yield* this.routineAuthority.canRun(turn.id))
      )
        return
      const members = yield* this.conversations.members(turnId, false)
      return planningInputSource(
        turnId,
        turn.revision,
        members.map((member) => ({
          id: member.id,
          steering: !!member.parent_id,
          text: member.text,
          hasAttachments: member.attachments.length > 0,
          delivery: member.delivery,
        }))
      )
    }).pipe(
      Effect.mapError(
        () =>
          new PlanFailure({
            code: "unavailable",
            message: "Could not confirm the current request.",
          })
      )
    )
  }
  planningSource(conversationId: string) {
    return this.active().pipe(
      Effect.mapError(
        () =>
          new PlanFailure({
            code: "unavailable",
            message: "Could not confirm the current request.",
          })
      ),
      Effect.flatMap((turn) =>
        turn?.session_id === conversationId
          ? this.planSource(turn.id)
          : Effect.succeed(undefined)
      )
    )
  }
  readonly executions: typeof Executions.Service =
    this.actorRuntime.runSync(Executions)
  readonly plans: typeof Planning.Service = this.actorRuntime.runSync(Planning)
  createPlanAuthority(): PlanControl {
    return {
      current: (id) => this.planSource(id),
      cancelled: (id) =>
        this.conversations.get(id).pipe(
          Effect.map((turn) =>
            ["stopping", "cancelled"].includes(turn?.status ?? "")
          ),
          Effect.mapError(
            () =>
              new PlanFailure({
                code: "unavailable",
                message: "Could not confirm the current request.",
              })
          )
        ),
      receipts: (roots) =>
        this.accessStore.receipts(roots).pipe(
          Effect.map((refs) =>
            refs.map((ref) => ({ ...ref, kind: "receipt" as const }))
          ),
          Effect.mapError(
            () =>
              new PlanFailure({
                code: "unavailable",
                message: "Could not read execution receipts.",
              })
          )
        ),
    }
  }
  transactionPlanEvidence(tx: Tx): PlanEvidence {
    return planEvidence({
      receipt: (query) => this.access.receipt(query),
      execution: (id) => this.executions.get(id),
      app: (id) => this.appService.get(id),
      object: (id) => checklistInTransaction(tx, id),
      files: () => this.workspaceService.list(),
    })
  }
  delegationSource(
    api: ToolExecutionApi
  ): Effect.Effect<DelegationSource, DelegationFailure> {
    return Effect.gen({ self: this }, function* () {
      const receipt = yield* this.accessStore.get(String(api.taskId)),
        turn = receipt
          ? yield* this.conversations.get(receipt.turnId)
          : undefined
      if (
        !turn?.routing ||
        (turn.origin && !["email", "whatsapp"].includes(turn.origin.kind)) ||
        turn.session_id !== String(api.conversationId)
      )
        return yield* new DelegationFailure({
          code: "cancelled",
          message:
            "Delegation must belong to an original active request, not a background report.",
        })
      return {
        botId: this.ctx.id.toString(),
        turnId: turn.id,
        conversationId: Number(api.conversationId),
        taskId: Number(api.taskId),
        route: turn.routing,
        memory:
          sharedReference(turn.prompt ?? "") +
          "\n" +
          messageArchiveText("", turn.attachments),
      }
    }).pipe(
      Effect.mapError((cause) =>
        cause instanceof DelegationFailure
          ? cause
          : new DelegationFailure({
              code: "unavailable",
              message: "Could not confirm the current request.",
            })
      )
    )
  }
  readonly communication = personalCommunication(this, this.env.AGENT)
  readonly backgroundMailbox: typeof BackgroundMailbox.Service =
    this.actorRuntime.runSync(BackgroundMailbox)
  readonly background: typeof BackgroundDelegation.Service =
    this.actorRuntime.runSync(BackgroundDelegation)
  backgroundAuthorized(id: number): Promise<boolean> {
    return this.run(this.background.authorized(id))
  }
  backgroundHandoff(id: number): Promise<BackgroundHandoff> {
    return this.run(this.background.handoff(id))
  }
  async backgroundCredential(
    id: number,
    provider: string
  ): Promise<Credential | undefined> {
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        this.backgroundCredentialProgram(id, provider).pipe(
          Effect.map((value) => (value ? nativeAccountToken(value) : undefined))
        )
      )
    )
  }
  private backgroundCredentialProgram(id: number, provider: string) {
    return backgroundCredential(
      (group) => this.background.authorized(group),
      (selected) => this.modelCredentialProgram(selected)
    )(id, provider)
  }
  async backgroundParentV1(raw: unknown): Promise<Schema.Json> {
    const exit = await this.actorRuntime.runPromiseExit(
      Effect.suspend<typeof BackgroundParentResult.Type, unknown, never>(() => {
        const request = Schema.decodeUnknownSync(BackgroundParentRequest)(raw)
        switch (request._tag) {
          case "Authorized":
            return this.background.authorized(request.id)
          case "Handoff":
            return this.background.handoff(request.id)
          case "Credential":
            return this.backgroundCredentialProgram(
              request.id,
              request.provider
            )
        }
      }).pipe(
        Effect.map(
          Schema.decodeUnknownSync(Schema.toType(BackgroundParentResult))
        )
      )
    )
    if (Exit.isFailure(exit) && BackgroundParentOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return BackgroundParentOutcome.encode(exit)
  }
  async backgroundView(id: number): Promise<Group> {
    return this.run(this.background.read(id))
  }
  async stepBackground() {
    const authorized = !!(await this.familyAdmission())
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        this.background.step(authorized).pipe(Effect.provide(WorkerTelemetry))
      )
    )
  }
  readonly delegations: typeof Delegation.Service =
    this.actorRuntime.runSync(Delegation)

  readonly browser: typeof Browser.Service = this.actorRuntime.runSync(Browser)
  readonly copyWorkspaceFile = workspaceFileImport(
    this.workspaceService,
    terminalImports(this.env.TERMINAL_SERVICE, this.ctx.id.toString()),
    () =>
      this.configurationService.read().pipe(
        preserveFatal,
        Effect.mapError(
          (cause) =>
            new TerminalRuntimeError({
              operation: "read import authority",
              cause,
            })
        ),
        Effect.map((configuration) => configuration?.status !== "archived")
      )
  )
  readonly uploadLock = Semaphore.makeUnsafe(1)
  readonly downloadLock = Semaphore.makeUnsafe(4)
  readonly inferenceUsage: typeof InferenceUsage.Service =
    this.actorRuntime.runSync(InferenceUsage)
  readonly observeInference = piUsage(
    this.inferenceUsage,
    (work) => modelCallback(this.actorRuntime.runPromiseExit(work)),
    (attempt) => reportInference(attempt, this.ctx.id.toString())
  )
  readonly catalogService: typeof ModelCatalogReader.Service =
    this.actorRuntime.runSync(ModelCatalogReader)
  protected catalogProgram() {
    return this.catalogService.read()
  }
  protected familyStateProgram(): Effect.Effect<
    {
      owner: string
      modelOwner: string | undefined
      joinedAt: number
      membershipId: string
    } | null,
    CredentialUnavailable
  > {
    return Effect.gen({ self: this }, function* () {
      const configuration = yield* this.configurationService.read()
      const identity = yield* this.communication.mailbox.identity()
      if (!this.env.AUTH_DB)
        return yield* new CredentialUnavailable({
          message: "Family directory is unavailable",
        })
      const owner = configuration?.owner || identity?.owner || undefined
      const access = yield* familyModelAccess(
        this.env.AUTH_DB,
        this.env.OWNER_EMAIL,
        owner
      )
      if (
        !access ||
        (!owner &&
          !this.ctx.id.equals(this.env.AGENT.idFromName(access.modelOwner)))
      )
        return null
      return access
    }).pipe(
      Effect.mapError(
        () =>
          new CredentialUnavailable({
            message: "Could not confirm family model access. Please try again.",
          })
      )
    )
  }
  protected familyAdmissionLayer(): ReturnType<
    typeof familyAdmissionApplication
  > {
    return familyAdmissionApplication({
      read: () => this.familyStateProgram(),
      generation: () =>
        Effect.promise(() =>
          this.ctx.storage.get("family-membership-generation")
        ),
      write: (record) =>
        Effect.promise(() =>
          this.ctx.storage.put("family-membership-generation", record)
        ),
      fence: () => this.fenceFamilyGeneration(),
    })
  }
  private fenceFamilyGeneration(): Effect.Effect<void, FamilyAdmissionError> {
    return Effect.gen({ self: this }, function* () {
      // Discovery is useful for cleanup but can never be a prerequisite for
      // revoking authority. Every original root retains its native identity.
      const discovery = yield* Effect.exit(
        observeConversationSchedule("arm revoked conversation cleanup", () =>
          this.runner.armDiscovery()
        )
      )
      const stopOptions = Exit.isSuccess(discovery)
        ? { discoveryDeadline: discovery.value }
        : {
            unconfirmedError:
              "Access ended and Stop was saved, but cleanup could not be scheduled. Check the reply or try Stop again.",
          }
      for (const routine of yield* this.routines.list()) {
        if (routine.status !== "active") continue
        yield* this.routines.setStatus({
          id: routine.id,
          expectedRevision: routine.revision,
          operationId: crypto.randomUUID(),
          status: "paused",
        })
      }
      const pendingRoutine = yield* this.routines.inFlight()
      if (pendingRoutine?.status === "pending")
        yield* this.routines.cancelPendingRun(pendingRoutine.id)
      for (const turn of yield* this.conversations.unfinished()) {
        yield* conversationTransactions(this.db).atomic(() =>
          Effect.gen({ self: this }, function* () {
            yield* this.conversations.requestStop(turn.id, stopOptions)
            yield* this.accessStore.cancel(turn.id)
          })
        )
      }
      yield* this.coordination.store.closeAll()
      for (const id of yield* this.delegationLedger.catalog()) {
        const group = yield* this.delegationLedger.group(id)
        yield* this.delegations.revoke(group.turnId)
        yield* this.coordination.store.close(group.turnId)
        this.ctx.waitUntil(
          this.run(
            this.delegations.reconcile(group.turnId, { allowDispatch: false })
          )
        )
      }
      let offset = 0
      while (true) {
        const groups = yield* this.backgroundMailbox.list(offset)
        if (!groups.length) break
        for (const group of groups) {
          if (["done", "failed", "cancelled"].includes(group.status)) continue
          yield* this.background.requestStop(group.id)
          this.ctx.waitUntil(this.run(this.background.stop(group.id)))
        }
        offset += groups.length
      }
      this.access.notify()
      // The owned pump performs native Stop after generation fencing finishes.
      // An unowned delayed abort could otherwise reach a later continuation.
      this.ctx.waitUntil(this.runner.wake())
      if (Exit.isFailure(discovery))
        yield* Effect.logError(
          "Revoked conversation cleanup is unconfirmed",
          discovery.cause
        )
    })
  }
  /** Every boundary gets a fresh lookup. Generation changes are owned by the
   * host scope and survive an individual caller leaving. */
  familyAdmission(signal?: AbortSignal): Promise<FamilyState | null> {
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        FamilyAdmission.use((service) => service.admit).pipe(
          Effect.provide(WorkerTelemetry)
        ),
        { signal }
      )
    )
  }
  private connectionAuthority(): Promise<FamilyAdmissionReceipt | null> {
    return this.actorRuntime
      .runPromiseExit(FamilyAdmission.use((service) => service.receipt))
      .then((exit) => {
        if (Exit.isFailure(exit)) throw exit.cause
        return exit.value
      })
  }
  protected familyModelOwnerProgram() {
    return accountNative(async () => {
      const access = await this.familyAdmission()
      if (!access)
        throw new CredentialUnavailable({
          message: "Your family access has ended.",
        })
      return access.modelOwner
    })
  }
  protected modelAdminProgram() {
    return this.familyStateProgram().pipe(
      Effect.flatMap((access) =>
        access &&
        access.owner === access.modelOwner &&
        this.ctx.id.equals(this.env.AGENT.idFromName(access.owner))
          ? Effect.succeed({
              owner: access.owner,
              membershipId: access.membershipId,
            })
          : Effect.fail(
              new CredentialUnavailable({
                message: "Only the family admin can reconnect ChatGPT.",
              })
            )
      )
    )
  }
  async accountModelCatalog(): Promise<ModelCatalog> {
    return this.run(this.catalogProgram())
  }
  private modelCredentialProgram(provider: string) {
    return Effect.gen({ self: this }, function* () {
      const owner = yield* this.familyModelOwnerProgram()
      if (owner && !this.ctx.id.equals(this.env.AGENT.idFromName(owner))) {
        const token = yield* accountNative(() =>
          accountRpc(this.env.AGENT.getByName(owner)).credential(provider)
        )
        if ((yield* this.familyModelOwnerProgram()) !== owner)
          return yield* new CredentialUnavailable({
            message: "Family model access changed. Try again.",
          })
        return token
      }
      return yield* this.accountCredentialProgram(provider)
    })
  }
  private accountCredentialProgram(provider: string) {
    // This endpoint is the account authority. It must resolve locally even when
    // that account's bot configuration names the same owner/object.
    return this.familyModelOwnerProgram().pipe(
      Effect.flatMap((owner) => {
        if (owner && !this.ctx.id.equals(this.env.AGENT.idFromName(owner)))
          return Effect.fail(
            new CredentialUnavailable({
              message: "Only the family model owner can refresh ChatGPT.",
            })
          )
        return this.credentialService
          .resolve(provider)
          .pipe(
            Effect.map((value) =>
              value?.type === "oauth" ? accountToken(value) : null
            )
          )
      })
    )
  }
  async accountV1(raw: unknown): Promise<Schema.Json> {
    const exit = await this.actorRuntime.runPromiseExit(
      Effect.suspend<typeof AccountResult.Type, unknown, never>(() => {
        const request = Schema.decodeUnknownSync(AccountRequest)(raw)
        switch (request._tag) {
          case "Credential":
            return this.accountCredentialProgram(request.provider)
          case "Catalog":
            return this.catalogProgram()
        }
      }).pipe(
        Effect.map(Schema.decodeUnknownSync(Schema.toType(AccountResult)))
      )
    )
    if (Exit.isFailure(exit) && AccountOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return AccountOutcome.encode(exit)
  }

  communicationFloor() {
    const pins = this.communication.pi.pins()
    if (!pins.length) return undefined
    const windows = pins
      .map((pin) => pin.route.contextWindow)
      .filter((window): window is number => window !== undefined)
    const foreground = this.foregroundSizing?.routing?.contextWindow
    if (foreground !== undefined) windows.push(foreground)
    return windows.length ? Math.min(...windows) : undefined
  }
  contextProjectionBytes() {
    const turn = this.foregroundSizing
    const model = this.models.getModel(
      "openai",
      turn?.model ?? this.env.MODEL_ID
    )
    if (!model) throw new Error("The selected model is unavailable")
    return contextProjectionBytes(
      Math.min(
        model.contextWindow,
        turn?.routing?.contextWindow ?? model.contextWindow,
        this.communicationFloor() ?? model.contextWindow
      )
    )
  }
  private readonly conversationLatency = new ConversationLatency()
  private readonly upstreamObservation = this.actorRuntime.runPromise(
    makeUpstreamObserver.pipe(
      Effect.provideService(Scope.Scope, this.storageScope)
    )
  )
  readonly shutdownUpstream = Effect.promise(
    () => this.upstreamObservation
  ).pipe(Effect.flatMap((observer) => observer.shutdown))
  async observeUpstream(id: string, sink: WritableStream<Uint8Array>) {
    const observer = await this.upstreamObservation
    const admitted = await this.actorRuntime.runPromise(
      observer.observe(id, sink)
    )
    if (admitted)
      this.ctx.waitUntil(this.actorRuntime.runPromiseExit(observer.settled(id)))
    return admitted
  }
  async releaseUpstream(id: string) {
    const observer = await this.upstreamObservation
    await this.actorRuntime.runPromise(observer.release(id))
  }
  readonly models = createAgentModels(this.credentials, {
    fetch: async (fallback, input, init, correlation) => {
      if (!correlation) return fallback(input, init)
      const observer = await this.upstreamObservation
      const sink = await this.actorRuntime.runPromise(observer.consume)
      if (!sink) return fallback(input, init)
      return observedUpstreamFetch(
        this.ctx.exports.UpstreamRelay,
        new Request(input, init),
        sink,
        correlation
      )
    },
    onFirstText: (turnId, attemptId, sessionId) =>
      this.actorRuntime.runSync(
        this.conversationLatency.provider(turnId, attemptId, sessionId)
      ),
    start: (request) =>
      this.actorRuntime.runSync(
        Effect.flatMap(PiModelStreams, (streams) => streams.start(request))
      ),
    botId: () => this.ctx.id.toString(),
    waitUntil: (work) => this.ctx.waitUntil(work),
    beforeRequest: (id, signal) =>
      modelCallback(
        this.actorRuntime.runPromiseExit(
          Effect.gen({ self: this }, function* () {
            yield* this.familyModelOwnerProgram()
            if (!(yield* this.communication.pi.request(id)))
              yield* this.delegations.request(id)
          }),
          { signal }
        )
      ),
    catalog: (signal) =>
      modelCallback(
        this.actorRuntime.runPromiseExit(this.catalogProgram(), { signal })
      ),
    workingContextFloor: () => this.communicationFloor(),
    contextWindow: (model) => {
      const turn = this.foregroundSizing
      return turn?.model === model ? turn.routing?.contextWindow : undefined
    },
    onAttempt: async (model, thinking, purpose, provider) => {
      const pin = this.communication.pi.pin(provider)
      if (pin)
        return this.observeInference(
          { ...pin.route, model, thinking },
          null,
          `bot task ${pin.taskId} (${purpose})`
        )
      const turn =
        purpose === "memory" ? undefined : await this.run(this.active())
      const route =
        turn?.routing ??
        resolveRoute(purpose === "memory" ? "memory" : "conversation", {
          model,
          thinking,
        })
      const observation = await this.observeInference(
        { ...route, model, thinking },
        turn?.id ?? null,
        purpose
      )
      return { ...observation, sessionId: turn?.session_id ?? undefined }
    },
    cacheKey: `pi-${this.ctx.id.toString()}`,
  })
  protected createCredentialRefresher(): CredentialRefresh {
    return refreshOAuth
  }
  protected createSummaryProvider(): SummaryProvider {
    return piModelSummaryProvider(
      {
        credentials: () => this.credentials,
        options: (route, job) => ({
          start: (request) =>
            this.actorRuntime.runSync(
              Effect.flatMap(PiModelStreams, (streams) =>
                streams.start(request)
              )
            ),
          botId: () => this.ctx.id.toString(),
          waitUntil: (work) => this.ctx.waitUntil(work),
          contextWindow: () => route.contextWindow,
          cacheKey: `pi-${this.ctx.id.toString()}`,
          onAttempt: () =>
            this.observeInference(
              route,
              null,
              `memory ${job.start}+${job.count}`
            ),
        }),
        systemPrompt: SYSTEM_PROMPT,
      },
      this.summaryInputs.catalog
    )
  }
  readonly registry = createRegistry()
  private piStorage?: Storage
  readonly harness: PiHarness = new PiHarness({
    coordinateStorage: this.db.coordinatePi,
    harness: async ({ storage, context, onWake }) => {
      this.piStorage = storage
      await this.run(this.active())
      this.installRemoteTools(
        connectedTools(
          (await this.run(this.connectionStore.selection())).tools,
          this.executorDefaults
        )
      )
      this.registry.install({
        name: "personal",
        hooks: [
          coordinationHook((nativeId, signal) =>
            this.run(this.coordination.beforeRequest(nativeId), { signal })
          ),
          runRecoveryHook({
            storage,
            store: this.recovery,
            application: this.recoveryService,
            run: (program, options) => this.run(program, options),
            access: this.accessStore,
            source: (api) =>
              Effect.gen({ self: this }, function* () {
                const turn = yield* this.active()
                if (
                  !turn ||
                  turn.session_id !== String(api.conversationId) ||
                  !(yield* this.planSource(turn.id))
                )
                  return
                const input = (yield* this.conversations.members(
                  turn.id,
                  false
                )).at(-1)!
                return {
                  turnId: turn.id,
                  steeringKey: JSON.stringify({
                    text: input.text.trim().replace(/\s+/g, " "),
                    files: input.attachments.map((file) => file.id),
                  }),
                }
              }).pipe(
                Effect.mapError(
                  (cause) =>
                    new ConversationStorageError({
                      operation: "read recovery authority",
                      cause,
                    })
                )
              ),
            stop: async (api, callContext) => {
              const pi = await this.harness.pi()
              const conversation = await pi.conversation(
                api.conversationId,
                callContext
              )
              await conversation?.abort(callContext)
            },
            observed: (runId, view) =>
              reportRecovery(runId, view, this.ctx.id.toString()),
            changed: () => this.notifyConversation(),
          }),
          objectContextHook(
            this.objects,
            () => this.contextProjectionBytes(),
            (operation, signal) => this.run(operation, { signal })
          ),
          planContextHook(
            this.plans,
            (api) => this.planningSource(String(api.conversationId)),
            () => Effect.sync(() => this.contextProjectionBytes()),
            (operation, signal) => this.run(operation, { signal })
          ),
        ],
        sections: [
          { key: "authorship", render: () => identityInstructions, tag: false },
          {
            key: "coordination",
            render: () => coordinationInstructions,
            tag: false,
          },
          { key: "preamble", render: () => SYSTEM_PROMPT, tag: false },
          {
            key: "communication",
            render: () => communicationInstructions,
            tag: false,
          },
          { key: "tasks", render: () => taskInstructions, tag: false },
          { key: "planning", render: () => planningInstructions, tag: false },
          {
            key: "delegation",
            render: () => delegationInstructions,
            tag: false,
          },
        ],
        tools: [
          ...this.coordinationTools,
          ...[
            ...taskTools((command, signal) =>
              this.taskAction(command, undefined, signal)
            ),
            ...passkeyTools((input, signal) =>
              this.passkeyAction(input, signal)
            ),
            ...familyTools(
              (input, signal) => this.familyAction(input, signal),
              (input, signal) => this.modelSettingsAction(input, signal),
              (signal) => this.reconnectChatGPTAction(signal)
            ),
            ...richResultTools(),
            ...communicationTools(
              this.communication.runtime.runSync(Communication),
              (api) => {
                return this.delegationSource(api).pipe(
                  Effect.map((source) => ({
                    turnId: source.turnId,
                    toolId: String(api.taskId),
                  }))
                )
              },
              (operation, signal) =>
                this.communication.runtime.runPromise(operation, { signal })
            ),
            backgroundTool(
              (input, api) =>
                this.delegationSource(api).pipe(
                  Effect.flatMap((source) =>
                    this.background.create(input, source)
                  )
                ),
              (work, signal) => this.run(work, { signal })
            ),
            delegationTool(
              this.delegations,
              (api) => this.delegationSource(api),
              (work, signal) => this.run(work, { signal })
            ),
            delegationTool(
              this.delegations,
              (api) => this.delegationSource(api),
              (work, signal) => this.run(work, { signal }),
              { wake: () => this.coordinationRunner.wake() }
            ),
            ...planTools(
              this.plans,
              (api) =>
                Effect.gen({ self: this }, function* () {
                  const receipt = yield* this.accessStore.get(
                      String(api.taskId)
                    ),
                    source = receipt
                      ? yield* this.planSource(receipt.turnId)
                      : undefined
                  if (
                    !source ||
                    (yield* this.conversations.get(source.turnId))
                      ?.session_id !== String(api.conversationId)
                  )
                    return yield* new PlanFailure({
                      code: "cancelled",
                      message: "This tool no longer belongs to an active run.",
                    })
                  return source
                }).pipe(
                  Effect.mapError((cause) =>
                    cause instanceof PlanFailure
                      ? cause
                      : new PlanFailure({
                          code: "unavailable",
                          message: "Could not confirm the current request.",
                        })
                  )
                ),
              (operation, signal) => this.run(operation, { signal })
            ),
            ...objectTools(
              this.objects,
              (api) =>
                Effect.gen({ self: this }, function* () {
                  const receipt = yield* this.accessStore.get(
                      String(api.taskId)
                    ),
                    turn = receipt
                      ? yield* this.conversations.get(receipt.turnId)
                      : undefined
                  if (!turn || turn.session_id !== String(api.conversationId))
                    return yield* new ObjectFailure({
                      code: "read_only",
                      message:
                        "This tool no longer belongs to the active conversation.",
                    })
                  return {
                    actor: "agent" as const,
                    surface: "tool" as const,
                    turnId: turn.id,
                    toolCallId: api.callId,
                  }
                }).pipe(
                  Effect.mapError((cause) =>
                    cause instanceof ObjectFailure
                      ? cause
                      : new ObjectFailure({
                          code: "unavailable",
                          message: "Could not confirm the current request.",
                        })
                  )
                ),
              (operation, signal) => this.run(operation, { signal })
            ),
            ...appTools(this.appService, (operation, signal) =>
              this.run(operation, { signal })
            ),
            ...routineTools(
              this.routines,
              () => this.routineRunner.armDiscovery(),
              (operation, signal) => this.run(operation, { signal })
            ),
            ...workspaceTools(
              this.workspaceService,
              (program, signal) => this.run(program, { signal }),
              (api) =>
                Effect.gen({ self: this }, function* () {
                  const receipt = yield* this.accessStore.get(
                    String(api.taskId)
                  )
                  const turn = receipt
                    ? yield* this.conversations.get(receipt.turnId)
                    : undefined
                  if (
                    !turn ||
                    turn.session_id !== String(api.conversationId) ||
                    !["running", "preparing"].includes(turn.status)
                  )
                    return yield* new WorkspaceReadOnly()
                  return turn.id
                }).pipe(Effect.mapError(() => new WorkspaceUnavailable()))
            ),
            ...this.memoryTools.read,
            ...terminalTools(
              (input) =>
                runCommand(
                  this.env.TERMINAL_SERVICE,
                  this.ctx.id.toString(),
                  input
                ),
              (program, options) => this.run(program, options)
            ),
            ...executionTools(this.executions, (program, options) =>
              this.run(program, options)
            ),
            ...browserTools(this.browser, (program, options) =>
              this.run(program, options)
            ),
            this.memoryTools.write,
          ].map(this.protectTool),
        ],
      })
      this.registry.install({
        name: "delegated-reader",
        hooks: [
          childSteeringHook(
            this.delegations,
            (id) =>
              this.conversations.members(id).pipe(
                Effect.map((members) =>
                  members
                    .filter(
                      (member) =>
                        member.parent_id &&
                        (!member.provenance ||
                          member.provenance.author.kind === "human")
                    )
                    .map((member) => ({
                      id: member.id,
                      text: attributedText(
                        member.text ||
                          "New attachments were supplied to the parent. Do not infer their contents; the parent must reconcile them.",
                        member.provenance
                      ),
                    }))
                ),
                Effect.mapError(
                  () =>
                    new DelegationFailure({
                      code: "unavailable",
                      message: "Could not read parent steering.",
                    })
                )
              ),
            (work, signal) => this.run(work, { signal })
          ),
        ],
        tools: [
          ...this.coordinationTools,
          ...[
            ...this.memoryTools.read,
            ...workspaceTools(this.workspaceService, (work, signal) =>
              this.run(work, { signal })
            ),
          ]
            .filter((tool) => Schema.is(ReadTool)(tool.name))
            .map(this.protectTool),
        ],
      })
      const harness = await Harness.open(
        storage,
        {
          models: this.models,
          registry: this.registry,
          settings: agentSettings(() => {
            const turn = this.foregroundSizing
            const model = this.models.getModel(
              "openai",
              turn?.model ?? this.env.MODEL_ID
            )
            return model
              ? {
                  ...model,
                  maxTokens: Math.max(
                    model.maxTokens,
                    ...this.communication.pi
                      .pins()
                      .map(
                        (pin) =>
                          this.models.getModel("openai", pin.route.model)
                            ?.maxTokens ?? 0
                      )
                  ),
                  contextWindow: Math.min(
                    model.contextWindow,
                    turn?.routing?.contextWindow ?? model.contextWindow
                  ),
                }
              : undefined
          }),
          onWake,
          onReport: ({ error }) => reportHarness(error, "personal"),
        },
        context
      )
      await this.run(this.communication.pi.restore(harness))
      return harness
    },
    defaults: {
      model: { provider: "openai", id: this.env.MODEL_ID },
      thinkingLevel: "medium",
    },
  })
  readonly communicationRunner: CommunicationRunner<CommunicationError> =
    new CommunicationRunner<CommunicationError>({
      run: (work) => this.actorRuntime.runPromise(work),
      step: (onAttempt) =>
        modelCallback(
          this.communication.runtime.runPromiseExit(
            Effect.flatMap(Communication, (app) => app.pump(onAttempt))
          )
        ),
      exhaust: (attempt, _error, eligible) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          this.communication.mailbox.exhaustControl(attempt, now, eligible)
        ),
      restore: () =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          this.communication.mailbox.restoreControl(now)
        ),
      nextWake: () => this.communication.mailbox.nextWake(),
      notify: () => this.notifyConversation(),
    })
  readonly conversationPump = conversationPump<
    | ConversationExecutionError
    | PlanFailure
    | DelegationFailure
    | AccessError
    | RoutineError
    | ConversationStorageError
    | AgentConflict
    | AgentStorageError,
    never
  >(
    this.conversationService,
    this.memory,
    this.conversationJournal,
    this.conversationExecution,
    {
      prepareRuntime: (turn) =>
        Effect.gen({ self: this }, function* () {
          this.foregroundSizing = turn
          this.installRemoteTools(
            yield* this.refreshRemoteTools().pipe(
              Effect.mapError(
                (cause) =>
                  new ConversationExecutionError({
                    operation: "prepare conversation tools",
                    cause,
                  })
              )
            )
          )
        }),
      prepareFiles: (turn, owner) =>
        this.resumeAttachments(turn, owner).pipe(
          Effect.mapError(
            (cause) =>
              new ConversationExecutionError({
                operation: "prepare attachments",
                cause,
              })
          )
        ),
      canRun: (id) =>
        Effect.gen({ self: this }, function* () {
          const family = yield* conversationNativeOperation(
            "verify conversation family access",
            (signal) => this.familyAdmission(signal)
          )
          if (
            !family ||
            (yield* this.configurationService.read())?.status === "archived"
          )
            return false
          const allowed = yield* this.routines.canRun(id)
          const origin = (yield* this.conversations.get(id))?.origin
          return (
            allowed &&
            (origin?.kind !== "coordination" ||
              (yield* this.coordination.rootLive(origin.turnId)))
          )
        }).pipe(
          Effect.mapError(
            (cause) =>
              new ConversationStorageError({
                operation: "read session authority",
                cause,
              })
          )
        ),
      instructions: () =>
        this.configurationService
          .read()
          .pipe(
            Effect.map((configuration) => configuration?.instructions ?? "")
          ),
      recovery: (id) =>
        this.recoveryService
          .get(id)
          .pipe(Effect.map((state) => state?.view ?? undefined)),
      cancelAccess: (id) =>
        Effect.gen({ self: this }, function* () {
          const groupId = yield* this.delegationLedger.parent(id)
          if (groupId && (yield* this.coordination.rootLive(id))) {
            const group = yield* this.delegationLedger.group(groupId)
            if (group.detached && !group.closed) return
          }
          yield* this.access.cancel(id)
        }).pipe(
          Effect.mapError(
            (cause) =>
              new AccessStorageError({
                operation: "close request access",
                cause,
              })
          )
        ),
      awaitingAccess: () =>
        this.access.pending().pipe(Effect.map((pending) => pending.length > 0)),
      cancelPlan: (id) => this.plans.cancel(id),
      reconcileDelegation: (id) => this.delegations.reconcile(id),
      wakeCompaction: () =>
        conversationNativeOperation("wake compaction", () =>
          this.compactor.wake()
        ),
      wakeBackup: () =>
        conversationNativeOperation("wake backup", () => this.backups.wake()),
      wakeBackground: () =>
        conversationNativeOperation("wake background", () =>
          this.backgroundRunner.wake()
        ),
      completed: (turn, failed, recovery) =>
        this.inferenceUsage.totals(turn.id).pipe(
          Effect.flatMap((totals) =>
            (failed && turn.status !== "stopping"
              ? Effect.logError("Conversation.runFailed")
              : Effect.logInfo("Conversation.runFinished")
            ).pipe(
              Effect.annotateLogs({
                event: "conversation.finished",
                botId: this.ctx.id.toString(),
                sessionId: turn.session_id,
                runId: turn.id,
                ...totals,
                outcome:
                  turn.status === "stopping"
                    ? "cancelled"
                    : failed
                      ? "failed"
                      : "completed",
                recovery: recovery?.phase ?? "none",
              })
            )
          ),
          preserveFatal,
          Effect.catchTag("UsageStorageError", () =>
            Effect.logWarning("Conversation.completionUsageUnavailable")
          )
        ),
    }
  )
  readonly backgroundRunner: BackgroundRunner<unknown> =
    new BackgroundRunner<unknown>({
      run: (work) => this.actorRuntime.runPromise(work),
      step: () => this.stepBackground(),
      exhaust: (current) => this.background.exhaustRecovery(current),
      nextWake: () => this.background.nextWake(),
    })
  readonly runtimeStatusProgram = runtimeStatusEffect<
    AgentConflict | AgentStorageError | AccessError,
    never
  >(this.conversationService, {
    archived: () =>
      this.configurationService
        .read()
        .pipe(
          Effect.map((configuration) => configuration?.status === "archived")
        ),
    awaitingApproval: (id) => this.access.awaitingApproval(id),
    planBlocked: (id) =>
      planBlockerStatus(
        () => this.piStorage,
        async () =>
          this.db.coordinatePi(
            await this.run(
              this.db.use(() =>
                Effect.promise(() => openPiSessionStore(this.ctx.storage))
              )
            )
          ),
        id
      ).pipe(
        preserveFatal,
        Effect.match({
          onSuccess: (blocked) => blocked,
          onFailure: () => undefined,
        })
      ),
  })
  private readonly readConversationSnapshot = conversationSnapshot(
    this.conversationService,
    this.conversationExecution,
    this.conversationJournal,
    () => this.snapshotMetadata(),
    (ids) => this.workspaceService.replyFilesForTurns(ids)
  )
  readonly snapshotProgram = () =>
    this.conversationPump
      .reconcile()
      .pipe(Effect.andThen(this.readConversationSnapshot()))
  readonly coordinationRunner: CoordinationRunner<CoordinationFailure> =
    new CoordinationRunner<CoordinationFailure>({
      run: (work) => this.actorRuntime.runPromise(work),
      step: async () => {
        let allowDispatch = false
        try {
          allowDispatch = !!(await this.familyAdmission())
        } catch (cause) {
          if (
            Cause.isCause(cause) &&
            (Cause.hasDies(cause) || Cause.hasInterrupts(cause))
          )
            throw cause
          await this.actorRuntime.runPromise(
            Effect.logError(
              "Coordination authority refresh failed; continuing cleanup only",
              cause
            ).pipe(Effect.provide(WorkerTelemetry))
          )
        }
        return modelCallback(
          this.actorRuntime.runPromiseExit(
            this.coordination
              .pump({ allowDispatch })
              .pipe(Effect.provide(WorkerTelemetry))
          )
        )
      },
      restore: () => this.coordination.restore(),
      exhaust: (current) => this.coordination.exhaust(current),
      nextWake: () => this.coordination.nextWake(),
      notify: () => this.notifyConversation(),
    })
  readonly runner: ConversationRunner<unknown> =
    new ConversationRunner<unknown>({
      run: (work) => this.actorRuntime.runPromise(work),
      step: async (onAttempt) => {
        const outcome = await this.step(onAttempt)
        return outcome && outcome !== "yield" ? outcome.rescheduleAt : undefined
      },
      exhaust: (attempt, _error, eligible) =>
        this.conversations.exhaustControl(
          attempt.rootId,
          attempt.revision,
          attempt.phase,
          attempt.phase === "stop"
            ? "Stop could not be confirmed. Check the reply or try Stop again."
            : "This reply could not be confirmed. Check the reply before continuing.",
          eligible
        ),
      restore: () =>
        Effect.gen({ self: this }, function* () {
          yield* this.conversations.restoreControl()
          const active = yield* this.conversations.active()
          if (!active?.control?.unconfirmed || !active.session_id) return
          const checked = yield* Effect.exit(
            this.conversationPump.run("inspect", {
              id: active.id,
              revision: active.revision,
            })
          )
          if (Exit.isFailure(checked))
            yield* Effect.logError(
              "Conversation cold recovery remains unconfirmed",
              checked.cause
            )
        }),
      nextWake: () =>
        this.conversations
          .active()
          .pipe(
            Effect.map((turn) =>
              turn && !conversationUnconfirmed(turn) ? Date.now() : undefined
            )
          ),
      notify: () => this.notifyConversation(),
    })
  readonly compactor: SummaryRunner<
    | MemoryError
    | MemorySchedulingError
    | ConversationError
    | FamilyAdmissionError,
    MemoryRepository | SummaryModel | FamilyAdmission
  > = new SummaryRunner({
    run: (work, options) =>
      this.actorRuntime.runPromise(
        work.pipe(Effect.provide(WorkerTelemetry)),
        options
      ),
    step: () =>
      FamilyAdmission.use((service) => service.admit).pipe(
        Effect.flatMap((active) =>
          active ? this.memoryMaintenance.compact() : Effect.succeed(undefined)
        )
      ),
    settle: () => this.memoryMaintenance.reconcile(),
    nextWake: () => this.memoryMaintenance.nextWake(),
    restore: () => this.memory.restoreSummaryClaims(),
    notify: () => this.notifyConversation(),
    retain: (work) => this.ctx.waitUntil(work),
  })
  readonly backups: BackupRunner<
    Effect.Error<ReturnType<typeof runMemoryBackup>>,
    Effect.Services<ReturnType<typeof runMemoryBackup>>
  > = new BackupRunner<
    Effect.Error<ReturnType<typeof runMemoryBackup>>,
    Effect.Services<ReturnType<typeof runMemoryBackup>>
  >({
    run: (work, options) =>
      this.actorRuntime.runPromise(
        work.pipe(Effect.provide(WorkerTelemetry)),
        options
      ),
    step: (onClaim) => runMemoryBackup(this.backupPrefix(), onClaim),
    restore: () => restoreMemoryBackup(),
    notify: () => this.notifyConversation(),
    exhaust: (claim, current) => exhaustMemoryBackup(claim, current),
    retain: (work) => this.ctx.waitUntil(work),
  })
  readonly extraction: WorkspaceRunner<FileError> =
    new WorkspaceRunner<FileError>({
      run: (work) => this.actorRuntime.runPromise(work),
      step: (onClaim) =>
        modelCallback(
          this.actorRuntime.runPromiseExit(workspaceExtractionCycle(onClaim))
        ),
      restore: () => this.workspaceService.restorePreparation(),
      nextWake: () => this.workspaceService.nextPreparationWake(),
      exhaust: (claim, current) =>
        this.workspaceService.exhaustPreparation(claim, current),
      notify: () => this.notifyConversation(),
    })
  readonly browserCleanup = new BrowserRunner(this)
  readonly webApps = new WebApps(
    this.appService,
    webExecutor(this.env.EXECUTION_SERVICE)
  )
  readonly appEvents = new AppEventRunner<
    Effect.Error<ReturnType<PersonalAgent["appPump"]["run"]>>
  >({
    run: (work) => this.actorRuntime.runPromise(work),
    pump: async () => {
      if (!(await this.familyAdmission())) return undefined
      return modelCallback(
        this.actorRuntime.runPromiseExit(
          this.appPump.run().pipe(Effect.provide(WorkerTelemetry))
        )
      )
    },
    next: () => this.appService.nextDelivery(),
    exhaust: (current, expiredOnly) =>
      this.appService.exhaustDelivery(current, expiredOnly),
  })
  readonly routineRunner = new RoutineRunner<
    Effect.Error<ReturnType<PersonalAgent["routinePump"]["run"]>>
  >({
    owner: this.db,
    run: (work) => this.actorRuntime.runPromise(work),
    step: async (onAttempt) => {
      const allowDispatch = await this.familyAdmission()
        .then(Boolean)
        .catch(async (error) => {
          if (
            Cause.isCause(error) &&
            (Cause.hasDies(error) || Cause.hasInterrupts(error))
          )
            throw error
          await this.actorRuntime.runPromise(
            Effect.logError(
              "Routine authority refresh failed; retaining cleanup",
              error
            )
          )
          return false
        })
      return modelCallback(
        this.actorRuntime.runPromiseExit(
          this.routinePump
            .run(onAttempt, { allowDispatch })
            .pipe(Effect.provide(WorkerTelemetry))
        )
      )
    },
    nextWake: () => this.routines.nextWake(),
    exhaust: (attempt, current) => this.routines.exhaust(attempt, current),
    notify: () => this.notifyConversation(),
  })
  readonly emailRunner = new ReplyRunner("email", {
    run: (work) => this.actorRuntime.runPromise(work),
    pump: () => this.stepEmail(),
    recover: () => this.emailStore.recover(false),
    exhaust: (eligible, expiredOnly) =>
      this.emailStore.exhaustRecovery(eligible, expiredOnly),
    pending: () => this.emailStore.pending(),
    nextRecovery: () => this.emailStore.nextRecovery(),
  })
  readonly whatsappRunner = new ReplyRunner("whatsapp", {
    run: (work) => this.actorRuntime.runPromise(work),
    pump: () => this.stepWhatsApp(),
    recover: () => this.whatsappStore.recover(false),
    exhaust: (eligible, expiredOnly) =>
      this.whatsappStore.exhaustRecovery(eligible, expiredOnly),
    pending: () => this.whatsappStore.pending(),
    nextRecovery: () => this.whatsappStore.nextRecovery(),
  })
  readonly actorServices = new ActorServices(this)
  readonly lifecycle = Lifecycle.install(this)
    .use(this.mcp)
    .use(this.harness)
    .use(this.runner)
    .use(this.coordinationRunner)
    .use(this.backgroundRunner)
    .use(this.communicationRunner)
    .use(this.compactor)
    .use(this.backups)
    .use(this.extraction)
    .use(this.browserCleanup)
    .use(this.appEvents)
    .use(this.routineRunner)
    .use(this.emailRunner)
    .use(this.whatsappRunner)
    .use(this.actorServices)

  private readonly conversationCheckpoint = new ConversationCheckpoint()
  private readonly conversationListeners = new Set<() => void>()
  notifyConversation() {
    for (const listener of this.conversationListeners) listener()
  }

  async onStart() {
    await this.runner.reconcile()
    await this.communicationRunner.reconcile()
    await this.coordinationRunner.reconcile()
    await this.run(this.whatsappStore.recover())
    await this.whatsappRunner.reconcile()
    if ((await this.run(this.whatsappStore.pending())).length)
      await this.whatsappRunner.wake()
    await this.run(this.emailStore.recover())
    await this.emailRunner.reconcile()
    if ((await this.run(this.emailStore.pending())).length)
      await this.emailRunner.wake()
    await this.backgroundRunner.wake()
    await this.routineRunner.reconcile()
    await this.appEvents.reconcile()
    await this.run(this.executions.recover())
    await this.run(this.browser.recover())
    if (await this.run(this.browser.maintenancePending()))
      await this.browserCleanup.wake()
    await this.extraction.reconcile()
    await this.compactor.restore()
    await this.backups.reconcile()
    await this.actorRuntime.runPromise(
      this.memoryMaintenance.recover().pipe(Effect.provide(WorkerTelemetry))
    )
  }
  backupPrefix() {
    return `memory/${this.ctx.id.toString()}`
  }
  active() {
    return this.conversations.active().pipe(
      Effect.tap((turn) =>
        Effect.sync(() => {
          this.foregroundSizing = turn
        })
      )
    )
  }
  private refreshRemoteTools() {
    return Effect.gen({ self: this }, function* () {
      const owner = (yield* this.configurationService.read())?.owner
      const defaults = yield* remoteToolResolution(
        owner
          ? connectionNative(() =>
              connectionRpc(this.env.AGENT.getByName(owner)).defaults()
            )
          : this.connections.defaults()
      )
      this.executorDefaults = defaults.tools
      const selected = yield* this.remoteSelection.selection()
      return connectedTools(selected.tools, this.executorDefaults)
    })
  }
  installRemoteTools(tools: readonly RemoteTool[]) {
    this.registry.install({
      name: "connections",
      tools: tools.map((tool) =>
        this.protectTool(
          defineTool({
            name: tool.name,
            description: `${tool.connectionName} / ${tool.remoteName}: ${tool.description}`,
            parameters: tool.parameters,
            replay: "unsafe",
            execute: (args, _api, context) =>
              modelCallback(
                this.actorRuntime.runPromiseExit(
                  Effect.gen({ self: this }, function* () {
                    yield* Effect.yieldNow
                    if (
                      !connectedTools(
                        (yield* this.remoteSelection.selection()).tools,
                        this.executorDefaults
                      ).some((value) => value.name === tool.name)
                    )
                      return yield* new ConnectionError({
                        message:
                          "This tool was removed from the bot. Do not retry it.",
                      })
                    const owner = (yield* this.configurationService.read())
                      ?.owner
                    const input = yield* Schema.decodeUnknownEffect(
                      RemoteToolArguments
                    )(args).pipe(
                      Effect.mapError(
                        () =>
                          new ConnectionError({
                            message:
                              "Use a JSON object for the connected tool's arguments.",
                          })
                      )
                    )
                    const result = owner
                      ? yield* connectionNative(() =>
                          connectionRpc(this.env.AGENT.getByName(owner)).call(
                            tool.name,
                            JSON.stringify(input)
                          )
                        )
                      : yield* this.connections.call(tool.name, input)
                    return piRemoteResult(result)
                  }).pipe(Effect.provide(WorkerTelemetry)),
                  { signal: context.abortSignal }
                )
              ),
          })
        )
      ),
    })
  }
  async connectionsV1(raw: unknown): Promise<Schema.Json> {
    const work = this.actorRuntime.runPromiseExit(
      Effect.gen({ self: this }, function* () {
        yield* Effect.yieldNow
        const request = Schema.decodeUnknownSync(ConnectionRequest)(raw)
        yield* connectionNative(() => this.lifecycle.start())
        switch (request._tag) {
          case "Resolve":
            return yield* request.executorDefaults
              ? this.connections.defaults()
              : this.connections.resolve(request.names)
          case "Call": {
            const input = yield* Schema.decodeUnknownEffect(
              Schema.fromJsonString(RemoteToolArguments)
            )(request.argumentsJson).pipe(
              Effect.mapError(
                () =>
                  new ConnectionError({
                    message:
                      "Use a JSON object for the connected tool's arguments.",
                  })
              )
            )
            return yield* this.connections.call(request.name, input)
          }
        }
      }).pipe(
        Effect.map(Schema.decodeUnknownSync(ConnectionResult)),
        Effect.provide(WorkerTelemetry)
      )
    )
    this.ctx.waitUntil(work)
    const exit = await work
    if (Exit.isFailure(exit) && ConnectionOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return ConnectionOutcome.encode(exit)
  }
  async skillVersionsV1(raw: unknown): Promise<Schema.Json> {
    const work = this.actorRuntime.runPromiseExit(
      Effect.gen({ self: this }, function* () {
        yield* Effect.yieldNow
        const references = Schema.decodeUnknownSync(SkillReferences)(raw)
        yield* skillNative(() => this.lifecycle.start())
        return yield* this.skillService.resolve(references)
      }).pipe(
        Effect.map(Schema.decodeUnknownSync(ResolvedSkills)),
        Effect.provide(WorkerTelemetry)
      )
    )
    this.ctx.waitUntil(work)
    const exit = await work
    if (Exit.isFailure(exit) && SkillOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return SkillOutcome.encode(exit)
  }
  messageProvenance(author: Actor, causedBy?: string): MessageProvenance {
    const conversationId = this.ctx.id.toString()
    return {
      author,
      conversationId,
      recipients: [{ kind: "agent", id: conversationId }],
      ...(causedBy ? { causedBy } : {}),
    }
  }
  current(id: string) {
    return this.conversations.get(id)
  }

  async acceptMessage(input: Submission) {
    return this.run(admissionResponse(this.messageAdmission(input)))
  }

  resolveModelCredential(provider: string) {
    const refreshed = modelCallback(
      this.actorRuntime.runPromiseExit(
        this.modelCredentialProgram(provider).pipe(
          Effect.map((value) => (value ? nativeAccountToken(value) : undefined))
        )
      )
    )
    this.ctx.waitUntil(
      refreshed.then(
        () => undefined,
        () => undefined
      )
    )
    return refreshed
  }
  readonly activity: typeof Activity.Service =
    this.actorRuntime.runSync(Activity)
  async activityV1(raw: unknown): Promise<Schema.Json> {
    const work = this.actorRuntime.runPromiseExit(
      Effect.gen({ self: this }, function* () {
        yield* Effect.yieldNow
        const request = Schema.decodeUnknownSync(ActivityRequest)(raw)
        return request._tag === "Snapshot"
          ? yield* this.activity.snapshot(request.agent, request.query)
          : yield* this.activity.conversation(request.id, request.cursor)
      }).pipe(
        Effect.map(Schema.decodeUnknownSync(ActivityResult)),
        Effect.provide(WorkerTelemetry)
      )
    )
    this.ctx.waitUntil(work)
    const exit = await work
    if (Exit.isFailure(exit) && ActivityOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return ActivityOutcome.encode(exit)
  }
  async activityConversation(
    id: string,
    cursor: RunCursor | null = null
  ): Promise<ActivityConversation | null> {
    return this.run(this.activity.conversation(id, cursor))
  }
  async activityAgents(): Promise<ActivityAgent[]> {
    return this.run(this.activity.agents())
  }
  agentProfiles(): Promise<readonly AgentProfile[]> {
    return this.actorRuntime.runPromise(
      Effect.flatMap(AgentCatalog, (catalog) => catalog.list())
    )
  }
  async readActivity(
    agent: ActivityAgent,
    query: ActivityQuery
  ): Promise<ActivitySnapshot> {
    return this.run(this.activity.snapshot(agent, query))
  }
  async agentProfile(id: string): Promise<AgentProfile | null> {
    const agentId = Schema.decodeUnknownSync(AgentId)(id)
    return this.actorRuntime.runPromise(
      Effect.flatMap(AgentCatalog, (c) => c.requireActive(agentId)).pipe(
        preserveFatal,
        Effect.catchTag("AgentNotFound", () => Effect.succeed(null))
      )
    )
  }
  protected accountConnectedProgram() {
    return this.credentialService
      .list()
      .pipe(
        Effect.map((items) =>
          items.some(
            (item) => item.providerId === "openai" && item.type === "oauth"
          )
        )
      )
  }
  protected modelConnectedProgram() {
    return Effect.gen({ self: this }, function* () {
      const owner = yield* this.familyModelOwnerProgram()
      return owner && !this.ctx.id.equals(this.env.AGENT.idFromName(owner))
        ? yield* accountNative(() =>
            accountConnectionRpc(this.env.AGENT.getByName(owner)).connected()
          )
        : yield* this.accountConnectedProgram()
    })
  }
  private conversationConnected() {
    return this.modelConnectedProgram().pipe(
      Effect.catchCause((cause) =>
        Effect.failCause(
          Cause.map(
            cause,
            (error) =>
              new ConversationExecutionError({
                operation: "read model connection",
                cause: error,
              })
          )
        )
      )
    )
  }
  async modelConnectionV1(): Promise<Schema.Json> {
    const work = this.actorRuntime.runPromiseExit(
      Effect.yieldNow.pipe(
        Effect.andThen(this.familyModelOwnerProgram()),
        Effect.flatMap((owner) =>
          owner && !this.ctx.id.equals(this.env.AGENT.idFromName(owner))
            ? Effect.fail(
                new CredentialUnavailable({
                  message:
                    "Only the family model owner can report this account connection.",
                })
              )
            : this.accountConnectedProgram()
        ),
        Effect.provide(WorkerTelemetry)
      )
    )
    this.ctx.waitUntil(work)
    const exit = await work
    if (Exit.isFailure(exit) && AccountConnectionOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return AccountConnectionOutcome.encode(exit)
  }
  async modelConnected(): Promise<boolean> {
    return modelCallback(
      this.actorRuntime.runPromiseExit(this.modelConnectedProgram())
    )
  }
  private communicationIdentity(
    owner: string,
    id: AgentId
  ): Effect.Effect<void, AgentConflict | AgentSynchronizationError> {
    return Effect.gen({ self: this }, function* () {
      if (
        !this.ctx.id.equals(
          this.env.AGENT.idFromName(agentObjectName(owner, id))
        )
      )
        return yield* new AgentConflict({ message: "Incorrect bot identity." })
      yield* this.communication.repository
        .bindIdentity({ owner, bot: id })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.failCause(
              Cause.map(cause, (error) =>
                error.code === "forbidden" || error.code === "invalid"
                  ? new AgentConflict({
                      message: "Bot identity could not be confirmed.",
                    })
                  : new AgentSynchronizationError({
                      operation: "bind mailbox identity",
                    })
              )
            )
          )
        )
    })
  }
  private configureProgram(
    owner: string,
    profile: AgentProfile,
    communicationOwner?: string
  ): Effect.Effect<
    void,
    AgentConflict | AgentStorageError | AgentSynchronizationError
  > {
    return Effect.gen({ self: this }, function* () {
      if (communicationOwner)
        yield* this.communicationIdentity(communicationOwner, profile.id)
      yield* this.synchronizeConfiguration(owner, profile)
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.failCause(
          Cause.map(cause, (error) => {
            switch (error._tag) {
              case "AgentConflict":
              case "AgentStorageError":
              case "AgentSynchronizationError":
                return error
              default:
                return new AgentSynchronizationError({
                  operation: "apply bot profile",
                })
            }
          })
        )
      )
    )
  }
  private prepareCommunicationProgram(
    owner: string,
    id: AgentId
  ): Effect.Effect<void, typeof AgentFailure.Type> {
    return Effect.gen({ self: this }, function* () {
      if (
        !this.ctx.id.equals(
          this.env.AGENT.idFromName(agentObjectName(owner, id))
        )
      )
        return yield* new AgentConflict({ message: "Incorrect bot identity." })
      const profile = yield* agentRpcNative(() =>
        agentRpc(this.env.AGENT.getByName(owner)).profile(id)
      )
      if (!profile)
        return yield* new AgentConflict({ message: "Bot unavailable." })
      yield* this.configureProgram(id === homeAgentId ? "" : owner, profile)
      yield* this.communicationIdentity(owner, id)
    })
  }
  async prepareCommunication(owner: string, id: AgentId): Promise<void> {
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        this.prepareCommunicationProgram(owner, id)
      )
    )
  }
  async configureBot(
    owner: string,
    profile: AgentProfile,
    communicationOwner?: string
  ): Promise<void> {
    const input = configurationInput(owner, profile)
    return modelCallback(
      this.actorRuntime.runPromiseExit(
        this.configureProgram(input.owner, input.profile, communicationOwner)
      )
    )
  }
  async agentV1(raw: unknown): Promise<Schema.Json> {
    const work = this.actorRuntime.runPromiseExit(
      Effect.gen({ self: this }, function* () {
        yield* Effect.yieldNow
        const request = Schema.decodeUnknownSync(AgentRequest)(raw)
        switch (request._tag) {
          case "Profiles":
            return yield* this.catalog.list()
          case "Contacts":
            return (yield* this.catalog.list())
              .filter((profile) => profile.status === "active")
              .map(({ id, name }) => ({ id, name }))
          case "Profile":
            return yield* this.catalog.requireActive(request.id).pipe(
              preserveFatal,
              Effect.catchTag("AgentNotFound", () => Effect.succeed(null))
            )
          case "Status":
            return yield* this.runtimeStatusProgram().pipe(
              Effect.catchCause((cause) =>
                Effect.failCause(
                  Cause.map(cause, () => new AgentRuntimeUnavailable())
                )
              )
            )
          case "Configure":
            yield* this.configureProgram(
              request.owner,
              request.profile,
              request.communicationOwner
            )
            return true as const
          case "PrepareCommunication":
            yield* this.prepareCommunicationProgram(request.owner, request.id)
            return true as const
        }
      }).pipe(
        Effect.map(Schema.decodeUnknownSync(AgentResult)),
        Effect.provide(WorkerTelemetry)
      )
    )
    this.ctx.waitUntil(work)
    const exit = await work
    if (Exit.isFailure(exit) && AgentOutcome.isUnexpected(exit))
      reportHarness(exit.cause, "personal")
    return AgentOutcome.encode(exit)
  }

  private localTasks() {
    return localTaskControls(this)
  }
  async taskAction(
    command: TaskCommand,
    current?: AgentId,
    signal?: AbortSignal
  ) {
    const access = await this.familyAdmission(signal)
    if (!access) return "Your account access has ended."
    const identity = await this.communication.runtime.runPromise(
      this.communication.mailbox.identity(),
      { signal }
    )
    const root = this.env.AGENT.getByName(access.owner)
    const call = async (
      agent: AgentProfile,
      task?: typeof TaskReference.Type
    ) => {
      const exit = await this.actorRuntime.runPromiseExit(
        Effect.scoped(
          Effect.gen({ self: this }, function* () {
            const response = yield* nativeResponse(
              (requestSignal) =>
                agentGateway(
                  new Request(
                    `https://agent.internal/api/agent/tasks${task ? "/stop" : ""}?agent=${agent.id}`,
                    {
                      method: task ? "POST" : "GET",
                      headers: {
                        "x-owner-id": access.owner,
                        "content-type": "application/json",
                      },
                      ...(task ? { body: JSON.stringify(task) } : {}),
                      signal: requestSignal,
                    }
                  ),
                  { AGENT: this.env.AGENT },
                  this.ctx
                ),
              (cause) => {
                throw cause
              }
            )
            return yield* readTaskResponse(response)
          })
        ),
        { signal }
      )
      if (Exit.isSuccess(exit)) return exit.value
      const [reason] = exit.cause.reasons
      if (
        exit.cause.reasons.length === 1 &&
        reason?._tag === "Fail" &&
        Schema.is(TaskControlError)(reason.error)
      )
        throw reason.error
      throw exit.cause
    }
    try {
      return await taskDirectory({
        profiles: () =>
          this.actorRuntime.runPromise(
            observeAgentRpc(() => agentRpc(root).profiles()),
            { signal }
          ),
        list: (agent) => call(agent),
        stop: call,
      })(command, current ?? identity.bot)
    } catch (error) {
      if (Schema.is(TaskControlError)(error)) return error.message
      throw error
    }
  }
  private httpProgram(request: Request) {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.yieldNow
      const url = new URL(request.url)
      const path = url.pathname.replace("/api/agent/", "")
      const base = path.split("/")[0]
      if (base === "tasks") {
        const tasks = this.localTasks()
        const operation = Effect.gen(function* () {
          if (path === "tasks" && request.method === "GET")
            return Response.json(yield* tasks.list())
          if (path === "tasks/stop" && request.method === "POST")
            return Response.json(
              yield* tasks.stop(yield* agentJson(request, TaskReference, 2048))
            )
          return new Response("Not found", { status: 404 })
        })
        return yield* operation.pipe(
          preserveFatal,
          Effect.catchTag("TaskControlError", (error) =>
            Effect.succeed(
              Response.json(
                { error: error.message },
                {
                  status:
                    error.code === "not_found"
                      ? 404
                      : error.code === "unavailable"
                        ? 503
                        : 400,
                }
              )
            )
          )
        )
      }
      if (path === "model-account") {
        const principal = request.headers.get("x-owner-id")
        if (
          !principal ||
          !this.ctx.id.equals(this.env.AGENT.idFromName(principal))
        )
          return new Response("Forbidden", { status: 403 })
        return yield* chatGPTSignInRequest(this.chatGPTSignIn, request)
      }
      if (base === "whatsapp") {
        const owner = request.headers.get("x-owner-id") ?? ""
        const id = Schema.decodeUnknownSync(AgentId)(
          url.searchParams.get("agent") ?? homeAgentId
        )
        const bound = yield* this.communicationIdentity(
          owner,
          homeAgentId
        ).pipe(Effect.match({ onSuccess: () => true, onFailure: () => false }))
        if (!bound) return new Response("Unauthorized", { status: 401 })
        return yield* whatsappRequest(
          request,
          path,
          id,
          this.whatsapp(owner),
          () => this.wakeWhatsApp()
        )
      }
      if (base === "email") {
        const owner = request.headers.get("x-owner-id") ?? ""
        const id = Schema.decodeUnknownSync(AgentId)(
          url.searchParams.get("agent") ?? homeAgentId
        )
        return yield* emailRequest(request, path, {
          view: () => this.emailView(owner, id),
          receive: (input, attachments) =>
            this.receiveEmail(owner, id, input, attachments),
          configure: (input) => this.configureEmail(input),
          retry: (input) =>
            admitReply({
              arm: (deadline) =>
                agentNative("arm email retry", () =>
                  this.emailRunner.armReply(deadline)
                ).pipe(Effect.mapError(() => new EmailUnavailable())),
              accept: (deadline) =>
                this.emailStore.retry(
                  input.id,
                  input.acknowledgeDuplicateRisk,
                  input.operationId,
                  deadline
                ),
              wake: agentNative("wake email", () =>
                this.emailRunner.wake()
              ).pipe(Effect.mapError(() => new EmailUnavailable())),
            }),
        })
      }
      if (
        [
          "communication",
          "connections",
          "remote-tools",
          "access",
          "skills",
          "skill-selection",
          "bots",
        ].includes(base ?? "")
      )
        return yield* this.authorityHttpProgram(request, path)
      if (
        [
          "webhooks",
          "routines",
          "background",
          "delegations",
          "plans",
          "objects",
          "apps",
          "execution",
          "terminal",
          "browser",
          "files",
        ].includes(base ?? "")
      )
        return yield* this.workbenchHttpProgram(request, path)
      return yield* this.conversationHttpProgram(request, path)
    })
  }
  private authorityHttpProgram(request: Request, path: string) {
    return Effect.gen({ self: this }, function* () {
      const base = path.split("/")[0]
      if (base === "access")
        this.installRemoteTools(yield* this.refreshRemoteTools())

      if (base === "communication") {
        const context = yield* this.communication.runtime.contextEffect
        return yield* communicationRequest(request, path).pipe(
          Effect.provideContext(context)
        )
      }
      if (base === "connections")
        return yield* connectionRequest(
          this.connections,
          request,
          path,
          request.headers.get("x-app-origin")!
        )
      if (path === "remote-tools") {
        if (request.method === "GET")
          return Response.json(yield* this.remoteSelection.selection())
        if (request.method !== "POST")
          return new Response(null, { status: 405 })
        return yield* connectionResponse(
          Effect.gen({ self: this }, function* () {
            const input = yield* connectionDecode(
              SelectRemoteTools,
              yield* connectionJson(request)
            )
            const previous = yield* this.remoteSelection.selection()
            const owner = (yield* this.configurationService.read())?.owner
            const saved = yield* selectRemoteTools(
              this.remoteSelection,
              input,
              (names) =>
                owner
                  ? remoteToolResolution(
                      connectionNative(() =>
                        connectionRpc(this.env.AGENT.getByName(owner)).resolve(
                          names
                        )
                      )
                    )
                  : remoteToolResolution(this.connections.resolve(names)),
              () =>
                this.writable(
                  () =>
                    new ConnectionError({
                      message: "Could not confirm bot authority.",
                    })
                )
            )
            for (const tool of previous.tools)
              if (
                !connectedTools(saved.tools, this.executorDefaults).some(
                  (value) => value.name === tool.name
                )
              )
                yield* this.access.revoke(tool.name)
            this.installRemoteTools(
              connectedTools(saved.tools, this.executorDefaults)
            )
            this.access.notify()
            return saved
          }).pipe(
            preserveFatal,
            Effect.mapError((error) => {
              switch (error._tag) {
                case "AgentConflict":
                case "AgentStorageError":
                case "AccessDenied":
                case "AccessConflict":
                case "AccessStorageError":
                  return new ConnectionError({
                    message:
                      "Could not update these tools. Reload and retry the same selection.",
                  })
                default:
                  return error
              }
            })
          )
        )
      }
      if (base === "access") {
        const response = yield* accessRequest(this.access, request, path, () =>
          this.writable(
            (cause) =>
              new AccessStorageError({
                operation: "read access authority",
                cause,
              })
          )
        )
        if (response.ok && request.method !== "GET")
          yield* agentNative("wake conversation", () => this.runner.wake())
        return response
      }
      if (path.startsWith("skills/import/"))
        return yield* importSkillsRequest(this.connections, request, path)
      if (base === "skills")
        return yield* skillsRequest(this.skillService, request, path)
      if (path === "skill-selection") {
        if (request.method === "GET")
          return Response.json(yield* this.skillService.selection())
        return yield* skillResponse(
          Effect.gen({ self: this }, function* () {
            const input = yield* Schema.decodeUnknownEffect(SelectSkills)(
              yield* readSkillJson(request)
            )
            const owner = (yield* this.configurationService.read())?.owner
            return yield* selectBotSkills(
              this.skillService,
              input,
              (references) =>
                owner
                  ? skillResolution(
                      skillNative(() =>
                        skillRpc(this.env.AGENT.getByName(owner)).resolve(
                          references
                        )
                      )
                    )
                  : skillResolution(this.skillService.resolve(references)),
              () =>
                this.writable(
                  () =>
                    new SkillConflict({
                      message: "Could not confirm bot authority.",
                    })
                )
            )
          }).pipe(
            preserveFatal,
            Effect.mapError((error) => {
              switch (error._tag) {
                case "AgentConflict":
                case "AgentStorageError":
                  return new SkillConflict({
                    message:
                      "The skill request could not be completed. Reload and try again.",
                  })
                default:
                  return error
              }
            })
          )
        )
      }
      if (path === "bots" && request.method === "GET")
        return yield* this.catalogHttp.request(request)
      if (path.startsWith("bots/") && request.method === "POST")
        return yield* agentCatalogRequest(
          this.catalog,
          this.archiveProfile,
          path,
          request.headers.get("x-owner-id")!,
          yield* agentJson(request, Schema.Unknown)
        )

      return new Response("Not found", { status: 404 })
    })
  }
  private workbenchHttpProgram(request: Request, path: string) {
    return Effect.gen({ self: this }, function* () {
      const base = path.split("/")[0]

      if (path === "webhooks/incoming" && request.method === "POST")
        return yield* webhookIncoming(this.webhooks, request, () =>
          webhookNative(() => this.routineRunner.armDiscovery())
        )
      if (base === "webhooks")
        return yield* webhookOwnerRequest(this.webhooks, request, path)
      if (base === "routines")
        return yield* routinesRequest(
          this.routines,
          request,
          path,
          () =>
            agentNative("arm routine discovery", () =>
              this.routineRunner.armDiscovery()
            ).pipe(
              Effect.catchCause((cause) =>
                Effect.failCause(
                  Cause.map(
                    cause,
                    (error) =>
                      new RoutineStorageError({
                        operation: "wake routines",
                        cause: error,
                      })
                  )
                )
              )
            ),
          (id) =>
            this.stopRoutine(id).pipe(
              preserveFatal,
              Effect.mapError((cause) => {
                switch (cause._tag) {
                  case "RoutineConflict":
                  case "RoutineStorageError":
                    return cause
                  default:
                    return new RoutineStorageError({
                      operation: "stop routine",
                      cause,
                    })
                }
              })
            )
        )
      if (base === "background")
        return yield* backgroundRequest(this.background, request, path)
      if (base === "delegations")
        return yield* this.delegationHttpProgram(request, path)
      if (base === "plans")
        return yield* plansRequest(this.plans, request, path)
      if (base === "objects")
        return yield* objectsRequest(this.objects, request, path, (id) =>
          this.conversations.get(id).pipe(
            Effect.map((turn) =>
              turn
                ? {
                    id: turn.id,
                    text: turn.text,
                    answer: turn.answer,
                    createdAt: turn.created_at,
                  }
                : undefined
            ),
            Effect.mapError(
              () =>
                new ObjectFailure({
                  code: "unavailable",
                  message: "Could not read the origin request.",
                })
            )
          )
        )

      if (base === "apps")
        return yield* appsRequest(
          this.appService,
          request,
          path,
          () =>
            agentNative("wake app events", () => this.appEvents.wake()).pipe(
              Effect.catchCause((cause) =>
                Effect.failCause(
                  Cause.map(
                    cause,
                    (error) =>
                      new AppStorageError({
                        operation: "wake app events",
                        cause: error,
                      })
                  )
                )
              )
            ),
          this.webApps,
          () =>
            agentNative("arm app delivery discovery", () =>
              this.appEvents.armDiscovery()
            ).pipe(
              Effect.catchCause((cause) =>
                Effect.failCause(
                  Cause.map(
                    cause,
                    (error) =>
                      new AppStorageError({
                        operation: "arm app delivery discovery",
                        cause: error,
                      })
                  )
                )
              )
            )
        )
      if (base === "execution")
        return yield* executionRequest(this.executions, request, path, (task) =>
          this.ctx.waitUntil(
            modelCallback(this.actorRuntime.runPromiseExit(task))
          )
        )
      if (path === "terminal/files/import" && request.method === "POST")
        return yield* importWorkspaceFile(this.copyWorkspaceFile, request)
      if (base === "browser")
        return yield* browserRequest(this.browser, request, path)
      if (base === "files") return yield* this.filesHttpProgram(request, path)

      return new Response("Not found", { status: 404 })
    })
  }
  private filesHttpProgram(request: Request, path: string) {
    return Effect.gen({ self: this }, function* () {
      if (
        request.method !== "GET" &&
        (yield* this.configurationService.read())?.status === "archived"
      )
        return Response.json(
          { error: "Restore this agent before changing its files." },
          { status: 409 }
        )
      const operation = filesRequest(request, path, (program, options) =>
        this.actorRuntime
          .runPromiseExit(this.downloadLock.withPermits(1)(program), options)
          .then((exit) =>
            Exit.isFailure(exit)
              ? Exit.failCause(
                  Cause.map(exit.cause, (error) => {
                    switch (error._tag) {
                      case "FileRejected":
                      case "FileNotFound":
                      case "WorkspaceReadOnly":
                      case "WorkspaceUnavailable":
                        return error
                      default:
                        return new WorkspaceUnavailable()
                    }
                  })
                )
              : Exit.succeed(exit.value)
          )
      )
      const response = yield* path === "files/upload"
        ? this.uploadLock.withPermits(1)(operation)
        : operation
      if (response.ok && request.method === "POST")
        yield* agentNative("wake extraction", () => this.extraction.wake())
      return response
    })
  }
  private humanPrincipal(request: Request) {
    return Effect.gen({ self: this }, function* () {
      const id = request.headers.get("x-owner-id")
      if (!id) return undefined
      const configured = yield* this.botConfiguration.read()
      return configured?.owner === id ||
        this.ctx.id.equals(this.env.AGENT.idFromName(id))
        ? id
        : undefined
    })
  }
  private delegationHttpProgram(request: Request, path: string) {
    return Effect.gen({ self: this }, function* () {
      const human = yield* this.humanPrincipal(request)
      if (request.method === "POST" && !human)
        return new Response("Unauthorized", { status: 401 })
      return yield* delegationsRequest(
        this.delegations,
        request,
        path,
        "delegations",
        (input) =>
          human
            ? {
                author: { kind: "human", id: human },
                conversationId: this.ctx.id.toString(),
                recipients: [
                  {
                    kind: "agent",
                    id: `${this.ctx.id}/child/${input.childId}`,
                  },
                ],
                causedBy: input.operationId,
              }
            : undefined
      )
    })
  }
  private sendHttpProgram(request: Request) {
    return Effect.gen({ self: this }, function* () {
      const human = yield* this.humanPrincipal(request)
      if (!human) return new Response("Unauthorized", { status: 401 })
      const input = yield* agentJson(request, SendInput)
      return yield* admissionResponse(
        this.messageAdmission({
          ...input,
          provenance: this.messageProvenance({ kind: "human", id: human }),
        })
      )
    })
  }
  private conversationEventsProgram(request: Request) {
    return Effect.gen({ self: this }, function* () {
      const url = new URL(request.url)
      if (url.searchParams.get("diagnostics") === "handoff")
        return yield* clocklessHandoff(
          this.conversationLatency,
          Effect.promise(() => this.ctx.storage.sync()),
          request.signal,
          (program, options) =>
            this.actorRuntime.runPromiseExit(
              program.pipe(Effect.provide(WorkerTelemetry)),
              options
            ),
          (task) => this.ctx.waitUntil(task)
        )
      return conversationEvents(
        {
          latency: this.conversationLatency,
          snapshotSuffix: url.searchParams.get("snapshotSuffix") === "1",
          milestones: url.searchParams.get("diagnostics") === "milestones",
          confirmation:
            url.searchParams.get("diagnostics") === "storage"
              ? Effect.uninterruptible(
                  Effect.promise(() => this.ctx.storage.sync())
                )
              : undefined,
          paddingBytes: handoffPaddingBytes.get(
            url.searchParams.get("padding") ?? ""
          ),
          snapshot: () => this.snapshotProgram(),
          activeSession: () =>
            this.conversationService
              .active()
              .pipe(Effect.map((turn) => turn?.session_id ?? undefined)),
          watch: (id) => this.harness.session(id).watch(),
          subscribe: (listener) => {
            this.conversationListeners.add(listener)
            return () => this.conversationListeners.delete(listener)
          },
        },
        request.signal,
        url.searchParams.get("protocol") === "tanstack",
        (program, options) =>
          this.actorRuntime.runPromiseExit(
            program.pipe(Effect.provide(WorkerTelemetry)),
            options
          ),
        {
          checkpoint: this.conversationCheckpoint,
          after: url.searchParams.get("after"),
        }
      )
    })
  }
  private memoryDiscoveryProgram(): Effect.Effect<
    ConversationMemoryDiscovery,
    ConversationStorageError
  > {
    return Effect.gen({ self: this }, function* () {
      const summary = yield* this.memoryHost.armCompactor()
      const backup = yield* this.memoryHost.armBackup()
      return { summary, backup }
    }).pipe(
      preserveFatal,
      Effect.mapError(
        (cause) =>
          new ConversationStorageError({
            operation: "arm memory publication discovery",
            cause,
          })
      )
    )
  }
  private memoryActionProgram(request: Request, path: string) {
    return Effect.gen({ self: this }, function* () {
      if (`${request.method} ${path}` === "POST memory/backup/retry") {
        const input = yield* agentJson(request, BackupRetry)
        const lease = yield* conversationNativeOperation(
          "arm backup recovery",
          () =>
            this.backups.armRecovery().catch((error: unknown) => {
              if (error instanceof BackupRecoveryChanged) return undefined
              throw error
            })
        )
        if (!lease)
          return Response.json(
            {
              error:
                "Backup recovery changed or is still running. Refresh its status.",
            },
            { status: 409 }
          )
        const accepted = yield* Effect.uninterruptible(
          Effect.gen({ self: this }, function* () {
            if (!(yield* retryMemoryBackup(input, lease))) return false
            yield* conversationNativeOperation("wake backup recovery", () =>
              this.backups.wake()
            )
            this.notifyConversation()
            return true
          })
        )
        return accepted
          ? Response.json({ ok: true }, { status: 202 })
          : Response.json(
              {
                error:
                  "Backup recovery changed or expired. Refresh its status and try again.",
              },
              { status: 409 }
            )
      }
      if (`${request.method} ${path}` === "POST memory/backup/recover") {
        const { epoch } = yield* agentJson(
          request,
          Schema.Struct({ epoch: Schema.String.check(Schema.isNonEmpty()) })
        )
        const lease = yield* conversationNativeOperation(
          "arm backup scheduler recovery",
          () =>
            this.backups.armSchedulerRecovery(epoch).catch((error: unknown) => {
              if (error instanceof BackupRecoveryChanged) return undefined
              throw error
            })
        )
        const accepted =
          lease !== undefined &&
          (yield* conversationNativeOperation(
            "retry backup scheduler recovery",
            () => this.backups.retrySchedulerRecovery(epoch, lease)
          ))
        if (!accepted)
          return Response.json(
            {
              error:
                "Backup scheduler recovery changed or expired. Refresh its status and try again.",
            },
            { status: 409 }
          )
        this.notifyConversation()
        return Response.json({ ok: true }, { status: 202 })
      }
      if (`${request.method} ${path}` === "POST memory/retry_compaction") {
        const { epoch } = yield* agentJson(
          request,
          Schema.Struct({ epoch: Schema.String.check(Schema.isNonEmpty()) })
        )
        const deadline = yield* conversationNativeOperation(
          "arm compaction recovery",
          () =>
            this.compactor.armRecovery(epoch).catch((error: unknown) => {
              if (error instanceof SummaryRecoveryChanged) return undefined
              throw error
            })
        )
        const accepted =
          deadline !== undefined &&
          (yield* conversationNativeOperation("retry compaction recovery", () =>
            this.compactor.retryRecovery(epoch, deadline)
          ))
        if (!accepted)
          return Response.json(
            {
              error:
                "Compaction recovery changed or expired. Refresh its status and try again.",
            },
            { status: 409 }
          )
        this.notifyConversation()
        return Response.json({ ok: true }, { status: 202 })
      }
      if (`${request.method} ${path}` === "POST memory/retry") {
        const input = yield* agentJson(
          request,
          Schema.Struct({
            ...Part.fields,
            operationId: CancelInput.fields.operationId,
          })
        )
        yield* this.retrySummary(input)
        return Response.json({ ok: true })
      }
      return new Response("Not found", { status: 404 })
    })
  }
  private conversationHttpProgram(request: Request, path: string) {
    return Effect.gen({ self: this }, function* () {
      // Revocation retains a busy owner. A failed cleanup release must not
      // prevent Stop from committing while that owner is still recorded.
      if (`${request.method} ${path}` === "POST cancel") {
        const input = yield* agentJson(request, CancelInput)
        yield* this.stopConversation(input.operationId)
        return Response.json({ ok: true }, { status: 202 })
      }
      yield* this.conversationPump.reconcile()
      const url = new URL(request.url)
      if (`${request.method} ${path}` === "GET export")
        return yield* exportResponse(
          url.searchParams.get("format") === "html",
          {
            signal: request.signal,
            run: (program, options) =>
              this.actorRuntime.runPromiseExit(
                program.pipe(Effect.provide(WorkerTelemetry)),
                options
              ),
          }
        )
      if (isMemoryRead(request, path))
        return yield* memoryReadRequest(request, path)
      if (`${request.method} ${path}` === "GET events")
        return yield* this.conversationEventsProgram(request)
      if (`${request.method} ${path}` === "GET state")
        return Response.json(yield* this.snapshotProgram())
      if (path.startsWith("memory/"))
        return yield* this.memoryActionProgram(request, path)
      if (`${request.method} ${path}` === "POST import") {
        const input = yield* agentJson(request, ImportInput, 1_100_000)
        return yield* memoryImportResponse(this.importMemory(input.jsonl))
      }
      if (`${request.method} ${path}` === "GET inference")
        return Response.json({ attempts: yield* this.inferenceUsage.recent() })
      if (`${request.method} ${path}` === "GET models") {
        const catalog = yield* this.catalogProgram()
        const selection = yield* this.conversationService.selection()
        const assignments = yield* Effect.forEach(jobTypes, (job) =>
          this.conversationService
            .jobSetting(job)
            .pipe(
              Effect.map(
                (setting) => [job, resolveRoute(job, setting)] as const
              )
            )
        )
        return Response.json({
          ...catalog,
          selection,
          assignments: Object.fromEntries(assignments),
        })
      }
      if (`${request.method} ${path}` === "POST settings") {
        const { job = "conversation", ...settings } = yield* agentJson(
          request,
          Schema.Struct({
            ...ModelSettings.fields,
            job: Schema.optional(JobType),
          })
        )
        const catalog = yield* this.catalogProgram()
        yield* Effect.try({
          try: () => validateRoute(settings, catalog),
          catch: (cause) => {
            const expected = Schema.decodeUnknownOption(ModelUnavailable)(cause)
            if (expected._tag === "Some") return expected.value
            throw cause
          },
        })
        yield* this.conversationService.setJobSetting(job, settings)
        const selection = yield* this.conversationService.selection()
        this.notifyConversation()
        return Response.json(selection)
      }
      if (`${request.method} ${path}` === "POST send")
        return yield* this.sendHttpProgram(request)
      if (`${request.method} ${path}` === "POST retry") {
        const input = yield* agentJson(
          request,
          Schema.Struct({
            operationId: CancelInput.fields.operationId,
            turnId: CancelInput.fields.operationId,
          })
        )
        const original = yield* this.conversations.get(input.turnId)
        if (
          original?.origin?.kind === "coordination" &&
          !(yield* this.coordination.rootLive(original.origin.turnId).pipe(
            Effect.mapError(
              (cause) =>
                new ConversationStorageError({
                  operation: "read session authority",
                  cause,
                })
            )
          ))
        )
          return Response.json(
            {
              error:
                "This agent session has stopped. Send a new message to continue.",
            },
            { status: 409 }
          )
        return yield* admissionResponse(this.retryMessage(input))
      }
      if (`${request.method} ${path}` === "POST recovery/check") {
        const input = yield* agentJson(request, RecoveryInput)
        yield* this.checkConversationReply(input.operationId, input.revision)
        return Response.json({ ok: true })
      }
      if (`${request.method} ${path}` === "POST recovery/stop") {
        const input = yield* agentJson(request, RecoveryInput)
        yield* this.retryConversationStop(input.operationId, input.revision)
        return Response.json({ ok: true }, { status: 202 })
      }

      return new Response("Not found", { status: 404 })
    })
  }
  async familyAction(input: unknown, signal?: AbortSignal) {
    const access = await this.familyAdmission()
    if (!access) return { error: "Your family access has ended." }
    return this.run(
      familyAgentAction(
        {
          DB: this.env.AUTH_DB,
          OWNER_EMAIL: this.env.OWNER_EMAIL,
          BETTER_AUTH_SECRET: this.env.BETTER_AUTH_SECRET,
          AUTH_EMAIL: this.env.AUTH_EMAIL,
          APP_URL: new URL(this.env.EMAIL_REVIEW_URL).origin,
          AGENT_SERVICE: {
            fetch: (request) =>
              agentGateway(request, { AGENT: this.env.AGENT }, this.ctx),
          },
        },
        access.owner,
        input
      ).pipe(
        Effect.catchTag("FamilyActionFailed", (error) =>
          Effect.succeed({ error: error.message })
        )
      ),
      { signal }
    )
  }
  async reconnectChatGPTAction(signal?: AbortSignal) {
    const access = await this.familyAdmission()
    if (!access || access.owner !== access.modelOwner)
      return { error: "Only the family admin can reconnect ChatGPT." }
    return this.run(
      Effect.succeed({
        status: "sign_in_required",
        url: new URL("/family/model-access", this.env.EMAIL_REVIEW_URL).href,
        instructions:
          "Open Model access, sign in with ChatGPT, then paste the final return address into the secure field there. Never paste it into chat. Completing this restores the family connection; this link has not reconnected it yet.",
      }),
      { signal }
    )
  }
  async passkeyAction(input: unknown, signal?: AbortSignal) {
    const access = await this.familyAdmission()
    if (!access) return { error: "Your family access has ended." }
    return this.run(
      passkeyAgentAction(
        {
          DB: this.env.AUTH_DB,
          OWNER_EMAIL: this.env.OWNER_EMAIL,
          BETTER_AUTH_SECRET: this.env.BETTER_AUTH_SECRET,
          AUTH_EMAIL: this.env.AUTH_EMAIL,
          APP_URL: new URL(this.env.EMAIL_REVIEW_URL).origin,
        },
        access.owner,
        input
      ).pipe(
        Effect.catchTag("PasskeyActionFailed", (error) =>
          Effect.succeed({ error: error.message })
        )
      ),
      { signal }
    )
  }
  async modelSettingsAction(input: unknown, signal?: AbortSignal) {
    const access = await this.familyAdmission()
    if (!access) return { error: "Your family access has ended." }
    const command = Schema.decodeUnknownSync(
      Schema.Union([
        Schema.Struct({ action: Schema.Literal("read") }),
        Schema.Struct({
          action: Schema.Literal("set"),
          job: JobType,
          ...ModelSettings.fields,
        }),
      ])
    )(input)
    const request =
      command.action === "read"
        ? new Request("https://agent.internal/api/agent/models")
        : new Request("https://agent.internal/api/agent/settings", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              job: command.job,
              model: command.model,
              thinking: command.thinking,
            }),
          })
    const response = await modelCallback(
      this.actorRuntime.runPromiseExit(
        this.httpProgram(request).pipe(
          Effect.scoped,
          agentResponse,
          Effect.provide(WorkerTelemetry)
        ),
        { signal }
      )
    )
    return response.json<unknown>()
  }
  async fetch(request: Request): Promise<Response> {
    await this.lifecycle.start()
    const principal = request.headers.get("x-owner-id")
    if (principal && this.ctx.id.equals(this.env.AGENT.idFromName(principal)))
      await this.run(this.communicationIdentity(principal, homeAgentId))
    const familyAccess = await this.familyAdmission()
    if (!familyAccess)
      return new Response("Family access has ended.", { status: 403 })
    if (
      familyAccess.modelOwner &&
      familyAccess.owner !== familyAccess.modelOwner &&
      /\/api\/agent\/(email|whatsapp)(\/|$)/.test(new URL(request.url).pathname)
    )
      return new Response(
        "Personal email and WhatsApp are not configured for this account.",
        { status: 403 }
      )
    if (isMailboxRequest(request)) return this.communication.rpc(request)
    const path = new URL(request.url).pathname.replace("/api/agent/", "")
    if (
      (path === "terminal" || path.startsWith("terminal/")) &&
      (path !== "terminal/files/import" || request.method !== "POST")
    ) {
      const response = proxyTerminalRequest(
        request,
        this.env.TERMINAL_SERVICE,
        this.ctx.id.toString()
      )
      this.ctx.waitUntil(response)
      return response
    }
    const response = modelCallback(
      this.actorRuntime.runPromiseExit(
        this.httpProgram(request).pipe(
          Effect.scoped,
          agentResponse,
          Effect.provide(WorkerTelemetry)
        ),
        { signal: request.signal }
      )
    )
    // Pin finite request work and cleanup if the caller departs. Returned
    // streaming bodies retain their separate reader/callback ownership.
    this.ctx.waitUntil(response)
    return response
  }

  async runtimeStatus(): Promise<RuntimeStatus> {
    return this.run(this.runtimeStatusProgram())
  }
  private snapshotMetadata() {
    return Effect.gen({ self: this }, function* () {
      const runtime = yield* this.runtimeStatusProgram()
      const access = yield* this.access.state()
      const connected = yield* this.conversationConnected()
      const memory = yield* memoryReport().pipe(
        Effect.provideService(MemoryRepository, this.memory),
        Effect.provideService(MemoryBackupStatus, this.backupStatus)
      )
      const compactionRecovery = yield* conversationNativeOperation(
        "read compaction recovery",
        () => this.compactor.recovery()
      )
      const backupSchedulerRecovery = yield* conversationNativeOperation(
        "read backup scheduler recovery",
        () => this.backups.recovery()
      )
      const usage = yield* this.inferenceUsage.accountTotals().pipe(
        preserveFatal,
        Effect.mapError(
          (cause) =>
            new ConversationStorageError({
              operation: "read snapshot reports",
              cause,
            })
        )
      )
      return {
        runtime,
        access,
        connected,
        memory: {
          ...memory,
          backup: {
            ...memory.backup,
            ...(backupSchedulerRecovery
              ? { schedulerRecovery: backupSchedulerRecovery }
              : {}),
          },
          usage,
          ...(compactionRecovery ? { compactionRecovery } : {}),
        },
      }
    })
  }
  async snapshot(): Promise<ChatState> {
    return this.run(this.snapshotProgram())
  }
  async step(
    onAttempt?: (attempt: ConversationControlAttempt) => void
  ): Promise<LifecycleJobOutcome> {
    const next = await modelCallback(
      this.actorRuntime.runPromiseExit(
        this.conversationPump
          .run("automatic", undefined, onAttempt)
          .pipe(Effect.provide(WorkerTelemetry))
      )
    )
    return next === undefined ? undefined : { rescheduleAt: next }
  }
}

export default {
  async fetch(
    request: Request,
    env: AgentGatewayBindings & Partial<Pick<AgentEnv, "WHATSAPP">>,
    ctx?: Pick<ExecutionContext, "waitUntil">
  ) {
    if (new URL(request.url).pathname === "/__deployment") {
      const owner = request.headers.get("x-owner-id")
      if (!owner || request.method !== "GET")
        return new Response("Unauthorized", { status: 401 })
      const root = env.AGENT.getByName(owner)
      if (!root.deploymentStatus)
        return new Response("Unavailable", { status: 503 })
      return Response.json(
        {
          worker: buildRevision,
          agents: await root.deploymentStatus(owner),
        },
        { headers: { "cache-control": "no-store" } }
      )
    }
    if (new URL(request.url).pathname !== "/api/whatsapp/webhook")
      return agentGateway(request, env, ctx)
    const owner = request.headers.get("x-owner-id")
    if (!owner || request.method !== "POST")
      return new Response("Unauthorized", { status: 401 })
    if (!env.WHATSAPP)
      return new Response("WhatsApp is not configured.", { status: 503 })
    try {
      const input = await Effect.runPromise(
        jsonRequest(
          request,
          WhatsAppWebhook,
          2 * 1024 * 1024,
          () => new WhatsAppUnavailable()
        )
      )
      const bridge = await getAgentByName(env.WHATSAPP, owner)
      const result = await bridge.webhook(input)
      return new Response(result.body, {
        status: result.status,
        headers: { "content-type": "text/plain", "cache-control": "no-store" },
      })
    } catch {
      return new Response("WhatsApp is temporarily unavailable.", {
        status: 503,
      })
    }
  },
}

function isMemoryRead(
  request: Request,
  path: string
): path is "tree" | "search" | "zoom" {
  return (
    request.method === "GET" &&
    (path === "tree" || path === "search" || path === "zoom")
  )
}
