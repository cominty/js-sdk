/**
 * Request and response types for the chat resource.
 *
 * Requests are validated strictly, so a caller mistake surfaces locally with the
 * offending argument named. Responses are typed loosely — extra fields are kept
 * and unknown ones ignored — so the SDK tolerates additive API changes without a
 * release.
 *
 * Arguments are camelCase; the wire is snake_case. The mapping lives here and
 * nowhere else.
 */

import { InvalidParams, SDKError, type InvalidParam } from '../errors.ts'
import {
    buildCapabilities,
    buildScope,
    type AgentCapabilities,
    type MessageScope,
} from './capabilities.ts'
import { checkNamespace } from './memory.ts'

/** Max content length, enforced server-side (`CHAT_MESSAGE_MAX_LENGTH`). */
export const CONTENT_MAX_LENGTH = 30_000
/** Max files per message (`CHAT_MESSAGE_MAX_FILES`). */
export const MAX_FILES = 5

/**
 * Prefix that disables a single MCP server, e.g. `mcp:slack`.
 *
 * @deprecated Goes with `disabledTools`. Narrow MCP servers with
 * `messageScope: { mcp: { enabled: true, connections: [...] } }` instead.
 */
export const DISABLE_MCP_PREFIX = 'mcp:'
/**
 * Disables every connected MCP server at once.
 *
 * @deprecated Goes with `disabledTools`. Use `messageScope: { mcp: { enabled: false } }`.
 */
export const DISABLE_ALL_MCP = `${DISABLE_MCP_PREFIX}*`

export type MessageRole = 'user' | 'assistant'
export type MessageStatus = 'pending' | 'running' | 'success' | 'failed' | 'cancelled'
export type ContentOrigin = 'user' | 'agent'

/**
 * A tool the agent may disable: the built-in `web` / `company_documents`, or an
 * MCP token `mcp:<server>` (`mcp:*` for all).
 *
 * @deprecated Goes with `disabledTools`. Turn tools off with `messageScope`.
 */
export type DisablableTool = 'web' | 'company_documents' | `mcp:${string}`

/** Cominty user ids are Clerk-issued: `user_` + a base58-ish token. */
const USER_ID_PATTERN = /^user_[A-Za-z0-9]{20,}$/

/**
 * Throws unless `value` is a well-formed Cominty user id.
 *
 * Called by the client constructor so a typo fails at construction rather than
 * as a server 400/404 on the first call.
 */
export function validateUserId(value: string): string {
    if (!USER_ID_PATTERN.test(value)) {
        throw new Error(
            "expected a Cominty user id like 'user_2aBcDeFgHiJkLmNoPqRsTuVwXyZ' ('user_' prefix + " +
                'alphanumeric token). Find yours at platform.cominty.ai -> avatar (top right) -> Profile',
        )
    }
    return value
}

// ── Responses ─────────────────────────────────────────────────────────────── //

/** A clarifying question the agent is asking instead of answering. */
export interface Question {
    prompt: string
    options: string[]
}

export interface Agent {
    id: string
    name: string
}

export interface ShareLink {
    id: string
    created_at: string
    last_accessed_at: string | null
    access_count: number
    revoked: boolean
    expires_at: string | null
    expired: boolean
    protected: boolean
    url: string
}

export interface ConversationFile {
    id: string
    name: string
    size: number
    mimetype: string
    origin: ContentOrigin
    share_links: ShareLink[]
    url: string
}

/**
 * What an assistant message's run cost. Amounts are decimal **strings**: keep
 * them as strings, or use a decimal library to add them up.
 */
export interface MessageCost {
    /** Input tokens, cache reads and writes included. */
    input_tokens?: number | null
    cache_read_tokens?: number | null
    /** `null` on messages created before this field existed. */
    cache_write_tokens?: number | null
    input_cost?: string | null
    output_tokens?: number | null
    output_cost?: string | null
    /** Paid tool costs. `null` when no paid tool ran. */
    extra_cost?: string | null
    /** The run's cost: the amount to bill and to show. */
    total: string
    [key: string]: unknown
}

export interface Message {
    id: string
    thread_id: string
    role: MessageRole
    content: string
    questions: Question[] | null
    live: boolean
    status: MessageStatus
    /**
     * The persisted event log: the events the stream carried, with their costs,
     * arguments and outputs. Left loose; cast one to `AnyEvent` to read it typed.
     */
    events: Record<string, unknown>[] | null
    structured_output: Record<string, unknown> | null
    files: ConversationFile[]
    /**
     * How long the agent ran, in milliseconds. `null` for a running or failed
     * message, for one created before this field existed, and for a cancelled run
     * until the run stops: read the thread again a few seconds after cancelling.
     */
    duration_ms?: number | null
    /** What the run cost. `null` in the same cases as `duration_ms`. */
    cost?: MessageCost | null
    [key: string]: unknown
}

export interface ThreadSummary {
    id: string
    name: string
    created_at: string
    live: boolean
    agent: Agent
    starred: boolean
    project_id?: string | null
    [key: string]: unknown
}

export interface Thread extends ThreadSummary {
    messages: Message[]
}

// ── Request params ────────────────────────────────────────────────────────── //

/** Options shared by `chat.start` and `chat.send`. */
export interface MessageParams {
    /** The agent to run. Copy an id from platform.cominty.ai/agents. */
    agentId: string
    /** The user's message. Max 30,000 characters. */
    message: string
    /** Attach previously-uploaded files. Max 5. */
    fileIds?: string[]
    /**
     * Turns capabilities on or off, or narrows their allowlists, for this message
     * only. Limited to what the thread allows. Sent as `message.scope`.
     */
    messageScope?: MessageScope
    /**
     * Restrict retrieval to specific knowledge sources.
     *
     * @deprecated Use `messageScope: { indexedDocuments: { enabled: true, sourceIds } }`.
     * Cannot be combined with `messageScope`.
     */
    sourceIds?: number[]
    /**
     * Restrict retrieval to specific documents.
     *
     * @deprecated Use `messageScope: { indexedDocuments: { enabled: true, documentIds } }`.
     * Cannot be combined with `messageScope`.
     */
    documentIds?: string[]
    /**
     * Turn tools off for this message.
     *
     * @deprecated Use `messageScope`, e.g. `{ web: { enabled: false } }`. Cannot be
     * combined with `messageScope`.
     */
    disabledTools?: DisablableTool[]
    /**
     * Cap on the agent's tool rounds for this message only: an integer `>= 1`.
     * Leave it out to use the server default.
     */
    maxSteps?: number
    /**
     * Stream the reply as `text_delta` events while the model writes it. Off by
     * default: the stream then carries progress events only. Read the text with
     * `LiveReply`.
     */
    textDeltas?: boolean
    /** Abort the request. */
    signal?: AbortSignal
}

/** The options of `chat.send`: those of {@link MessageParams}, with `agentId` optional. */
export interface SendMessageParams extends Omit<MessageParams, 'agentId'> {
    /**
     * The agent that handles the thread from this message on. Leave it out to keep
     * the thread's agent.
     */
    agentId?: string
}

/** `chat.start` additionally names the new thread and sets its capabilities. */
export interface StartChatParams extends MessageParams {
    name?: string
    /**
     * Overrides some of the agent's capabilities for this thread, until a follow-up
     * passes another agent. Each capability you pass replaces the agent's; the
     * others keep the agent's value. `memory` sets the thread's memory namespace.
     * Sent as `options.capabilities`.
     */
    threadCapabilities?: AgentCapabilities
    /**
     * The memory namespace the thread reads and writes, set when it starts.
     * Max 128 characters. Leave it out and the thread has no memory, unless the
     * agent has a namespace of its own.
     *
     * @deprecated Use `threadCapabilities: { memory: { activation: 'always', namespace } }`.
     * Cannot be combined with `threadCapabilities.memory`.
     */
    memoryNamespace?: string
}

export interface UpdateThreadParams {
    name?: string
    starred?: boolean
    signal?: AbortSignal
}

// ── Validation + wire mapping ─────────────────────────────────────────────── //

interface ChatBody {
    name?: string
    message: {
        content: string
        file_ids?: string[]
        source_ids?: number[]
        document_ids?: string[]
        disabled_tools?: string[]
        scope?: Record<string, unknown>
    }
    options: {
        agent_id?: string
        user_id: string
        max_steps?: number
        memory_namespace?: string
        capabilities?: Record<string, unknown>
    }
}

/**
 * Validate caller arguments and build the wire body in one pass.
 *
 * `userId` comes from the client, never the caller — it is set once and applied
 * to every request, exactly as in the Python SDK.
 */
export function buildChatBody(
    params: SendMessageParams & Omit<StartChatParams, keyof MessageParams>,
    userId: string,
    context: 'chat.start' | 'chat.send',
): ChatBody {
    const errors: InvalidParam[] = []

    if (context === 'chat.start') {
        if (typeof params.agentId !== 'string' || params.agentId.length === 0) {
            errors.push({ param: 'agentId', message: 'required, must be a non-empty string' })
        }
    } else if (
        params.agentId !== undefined &&
        (typeof params.agentId !== 'string' || params.agentId.length === 0)
    ) {
        errors.push({
            param: 'agentId',
            message: "must be a non-empty string, or left out to keep the thread's agent",
            input: params.agentId,
        })
    }
    if (typeof params.message !== 'string') {
        errors.push({
            param: 'message',
            message: 'required, must be a string',
            input: params.message,
        })
    } else if (params.message.length > CONTENT_MAX_LENGTH) {
        errors.push({
            param: 'message',
            message: `must be at most ${CONTENT_MAX_LENGTH} characters, got ${params.message.length}`,
        })
    }
    if (params.name !== undefined && typeof params.name !== 'string') {
        errors.push({ param: 'name', message: 'must be a string', input: params.name })
    }

    checkStringArray(errors, 'fileIds', params.fileIds, MAX_FILES)
    checkStringArray(errors, 'documentIds', params.documentIds)
    if (params.sourceIds !== undefined) {
        if (!Array.isArray(params.sourceIds)) {
            errors.push({
                param: 'sourceIds',
                message: 'must be an array of integers',
                input: params.sourceIds,
            })
        } else {
            params.sourceIds.forEach((v, i) => {
                if (!Number.isInteger(v)) {
                    errors.push({
                        param: `sourceIds[${i}]`,
                        message: 'must be an integer',
                        input: v,
                    })
                }
            })
        }
    }
    if (params.disabledTools !== undefined) {
        if (!Array.isArray(params.disabledTools)) {
            errors.push({
                param: 'disabledTools',
                message: 'must be an array',
                input: params.disabledTools,
            })
        } else {
            params.disabledTools.forEach((v, i) => {
                const ok =
                    v === 'web' ||
                    v === 'company_documents' ||
                    (typeof v === 'string' &&
                        v.startsWith(DISABLE_MCP_PREFIX) &&
                        v.length > DISABLE_MCP_PREFIX.length)
                if (!ok) {
                    errors.push({
                        param: `disabledTools[${i}]`,
                        message: `must be 'web', 'company_documents', or 'mcp:<server>'`,
                        input: v,
                    })
                }
            })
        }
    }

    // There is no "unlimited": `null`, `0` and `Infinity` are refused like any other.
    if (
        params.maxSteps !== undefined &&
        !(Number.isInteger(params.maxSteps) && params.maxSteps >= 1)
    ) {
        errors.push({
            param: 'maxSteps',
            message: 'must be an integer >= 1, or left out for the server default',
            input: params.maxSteps,
        })
    }
    if (context === 'chat.start') {
        checkNamespace(errors, 'memoryNamespace', params.memoryNamespace)
    } else if (params.memoryNamespace !== undefined) {
        // The API ignores it on a follow-up. Say so rather than drop it silently.
        errors.push({
            param: 'memoryNamespace',
            message:
                'not accepted on a follow-up: the namespace is set when the thread starts. ' +
                'Leave it out, or start a new thread to use another',
        })
    }

    let capabilities: Record<string, unknown> | undefined
    if (context === 'chat.start') {
        capabilities = buildCapabilities(errors, 'threadCapabilities', params.threadCapabilities)
        // A reading, not an API rule: both name the thread's memory, and which one
        // the API would keep is not documented. Refuse the pair rather than guess.
        if (params.memoryNamespace !== undefined && hasKey(params.threadCapabilities, 'memory')) {
            errors.push({
                param: 'memoryNamespace',
                message:
                    'cannot be combined with threadCapabilities.memory: both set the ' +
                    "thread's memory. Pass the namespace in threadCapabilities.memory only",
            })
        }
    } else if (params.threadCapabilities !== undefined) {
        // The API answers 422 "options.capabilities cannot be set on a follow-up message".
        errors.push({
            param: 'threadCapabilities',
            message:
                'not accepted on a follow-up: capabilities are set when the thread starts. ' +
                'Narrow them for this message with messageScope instead',
        })
    }

    const scope = buildScope(errors, 'messageScope', params.messageScope)
    if (params.messageScope !== undefined) {
        // The API answers 422 "Cannot set both 'scope' and legacy message fields".
        for (const [legacy, instead] of LEGACY_MESSAGE_FIELDS) {
            if (params[legacy] === undefined) continue
            errors.push({
                param: legacy,
                message: `cannot be combined with messageScope: send only messageScope, with ${instead}`,
            })
        }
    }

    if (errors.length > 0) throw new InvalidParams(context, errors)

    // `exclude_none` equivalent: omitted keys rather than explicit nulls.
    const message: ChatBody['message'] = { content: params.message }
    if (params.fileIds !== undefined) message.file_ids = params.fileIds
    if (params.sourceIds !== undefined) message.source_ids = params.sourceIds
    if (params.documentIds !== undefined) message.document_ids = params.documentIds
    if (params.disabledTools !== undefined) message.disabled_tools = params.disabledTools
    if (scope !== undefined) message.scope = scope

    const options: ChatBody['options'] =
        params.agentId === undefined
            ? { user_id: userId }
            : { agent_id: params.agentId, user_id: userId }
    if (params.maxSteps !== undefined) options.max_steps = params.maxSteps
    if (params.memoryNamespace !== undefined) options.memory_namespace = params.memoryNamespace
    if (capabilities !== undefined) options.capabilities = capabilities

    const body: ChatBody = { message, options }
    if (params.name !== undefined) body.name = params.name
    return body
}

/** The deprecated message fields `messageScope` replaces, and where each one went. */
const LEGACY_MESSAGE_FIELDS: [keyof MessageParams, string][] = [
    ['sourceIds', 'indexedDocuments.sourceIds'],
    ['documentIds', 'indexedDocuments.documentIds'],
    ['disabledTools', 'the tools turned off there, e.g. { web: { enabled: false } }'],
]

function hasKey(value: unknown, key: string): boolean {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as Record<string, unknown>)[key] !== undefined
    )
}

function checkStringArray(
    errors: InvalidParam[],
    param: string,
    value: unknown,
    max?: number,
): void {
    if (value === undefined) return
    if (!Array.isArray(value)) {
        errors.push({ param, message: 'must be an array of strings', input: value })
        return
    }
    if (max !== undefined && value.length > max) {
        errors.push({ param, message: `must contain at most ${max} items, got ${value.length}` })
    }
    value.forEach((v, i) => {
        if (typeof v !== 'string') {
            errors.push({ param: `${param}[${i}]`, message: 'must be a string', input: v })
        }
    })
}

/** Find the assistant message a freshly started thread is streaming. */
export function liveAssistantMessage(thread: Thread): Message {
    const messages = thread.messages ?? []
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i]!
        if (msg.role === 'assistant') return msg
    }
    throw new SDKError('started thread contained no assistant message to stream')
}

// ── Cancel and export ─────────────────────────────────────────────────────── //

/** A document format a finished message can be exported to. */
export type ExportFormat = 'pdf' | 'docx'

const EXPORT_FORMATS: readonly ExportFormat[] = ['pdf', 'docx']

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ExportMessageParams {
    /** `'pdf'` or `'docx'`. */
    format: ExportFormat
    signal?: AbortSignal
}

/** Check a message id: the API takes a UUID in the path. */
export function checkMessageId(errors: InvalidParam[], value: unknown): void {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
        errors.push({ param: 'messageId', message: 'must be a message UUID', input: value })
    }
}

/** Validate `chat.export` arguments and build the query of its request. */
export function buildExportQuery(
    messageId: string,
    params: ExportMessageParams,
): { format: string } {
    const { format } = params ?? {}
    const errors: InvalidParam[] = []
    checkMessageId(errors, messageId)
    if (!EXPORT_FORMATS.includes(format)) {
        errors.push({
            param: 'format',
            message:
                format === undefined
                    ? "required, must be 'pdf' or 'docx'"
                    : "must be 'pdf' or 'docx'",
            input: format,
        })
    }
    if (errors.length > 0) throw new InvalidParams('chat.export', errors)
    return { format }
}
