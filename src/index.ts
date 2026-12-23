/**
 * Official TypeScript client for the Cominty managed agent chat API.
 *
 * ```ts
 * import { Cominty } from '@cominty-ai/sdk'
 *
 * const client = new Cominty()          // COMINTY_API_KEY + COMINTY_USER_ID
 * const run = await client.chat.start({
 *     agentId: '__cominty_agents::agent.chat',
 *     message: 'What is Cominty?',
 * })
 * console.log(await run.text())
 * ```
 */

export { Cominty } from './client.ts'
export { DEFAULT_BASE_URL, DEFAULT_TIMEOUT_MS, type ComintyOptions } from './config.ts'

export {
    APIConnectionError,
    APIError,
    AuthError,
    ComintyError,
    ConflictError,
    InvalidParams,
    NotFoundError,
    PermissionError,
    RateLimitError,
    SDKError,
    ServerError,
    SourceSyncFailed,
    SourceSyncTimeout,
    StreamInterrupted,
    type ErrorDetail,
    type InvalidParam,
    type RateLimitScope,
} from './errors.ts'

export {
    isFailureStatus,
    isKnownEvent,
    isTerminalStatus,
    type AgentFile,
    type AnyEvent,
    type Cost,
    type CostBreakdownItem,
    type EventStatus,
    type IntermediaryUpdateEvent,
    type KnownEvent,
    type LlmCallCost,
    type LlmEvent,
    type ResultEvent,
    type SettingUpSandboxEvent,
    type TextDeltaEvent,
    type ToolCallCost,
    type ToolCallEvent,
    type TruncationMeta,
    type UnknownEvent,
    type UploadingFileEvent,
    type WaitingForStartEvent,
} from './events.ts'

export {
    ALL,
    type Activation,
    type AgentCapabilities,
    type All,
    type AllowList,
    type IndexedDocumentsCapability,
    type IndexedDocumentsScope,
    type McpCapability,
    type McpScope,
    type MemoryCapability,
    type MessageScope,
    type SingleCapability,
    type SingleScope,
    type SkillsCapability,
} from './models/capabilities.ts'

export {
    CONTENT_MAX_LENGTH,
    DISABLE_ALL_MCP,
    DISABLE_MCP_PREFIX,
    MAX_FILES,
    validateUserId,
    type Agent,
    type ContentOrigin,
    type ConversationFile,
    type DisablableTool,
    type ExportFormat,
    type ExportMessageParams,
    type Message,
    type MessageCost,
    type MessageParams,
    type MessageRole,
    type MessageStatus,
    type Question,
    type SendMessageParams,
    type ShareLink,
    type StartChatParams,
    type Thread,
    type ThreadSummary,
    type UpdateThreadParams,
} from './models/chat.ts'

export { UPLOAD_MAX_BYTES, type UploadFileParams, type UploadSource } from './models/files.ts'

export type { Scope } from './models/common.ts'

export {
    AGENT_DESCRIPTION_MAX_LENGTH,
    AGENT_INSTRUCTIONS_MAX_LENGTH,
    type AgentDetail,
    type AgentSummary,
    type CreateAgentParams,
    type LlmModel,
    type SetAgentModelsParams,
    type UpdateAgentParams,
} from './models/agents.ts'

export {
    SOURCE_MAX_FILES,
    type CreateSourceParams,
    type NamedFile,
    type Source,
    type SourceFile,
    type SourceFileInput,
    type SourceStatus,
    type SourceStore,
    type UpdateSourceParams,
    type WaitSyncedParams,
} from './models/sources.ts'

export {
    SKILL_DISPLAY_NAME_MAX_LENGTH,
    SKILL_MAX_BYTES,
    type CreateSkillParams,
    type Skill,
    type SkillArchive,
    type SkillFiles,
    type SkillFrontmatter,
    type SkillSource,
    type UpdateSkillParams,
} from './models/skills.ts'

export type { DocumentMetadata } from './resources/documents.ts'
export type { ListMcpServersParams, McpServer } from './resources/mcp.ts'

export type {
    CreateMemoryFileParams,
    ListMemoryFilesParams,
    MemoryFile,
    MemoryFileSummary,
    UpdateMemoryFileParams,
} from './models/memory.ts'

export { AssistantRun, LiveReply, StartedChat } from './streaming.ts'
export type { ListThreadsParams } from './resources/threads.ts'
export type { ChatResource } from './resources/chat.ts'
export type { MemoryResource } from './resources/memory.ts'
export type { AgentsResource } from './resources/agents.ts'
export type { DocumentsResource } from './resources/documents.ts'
export type { McpResource } from './resources/mcp.ts'
export type { SkillsResource } from './resources/skills.ts'
export type { SourcesResource } from './resources/sources.ts'
export type { ThreadsResource } from './resources/threads.ts'
