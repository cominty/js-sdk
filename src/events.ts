/**
 * Typed events emitted by `GET /chat/messages/{message_id}/stream`.
 *
 * The chat stream carries progress events, plus `text_delta` chunks of the reply
 * as the model writes it when you ask for them (`textDeltas: true`). The final
 * reply arrives whole inside the `result` event (`data.reply`) and again in the
 * terminal message snapshot.
 *
 * Narrow with `event.name` — TypeScript discriminates the union natively, so
 * there is no equivalent of Python's `isinstance` checks. Guard with
 * {@link isKnownEvent} first: the forward-compat {@link UnknownEvent} member has
 * `name: string`, which overlaps every literal and would otherwise keep the
 * narrowed type wide.
 *
 * ```ts
 * for await (const event of run) {
 *     if (!isKnownEvent(event)) continue   // an event a newer server added
 *     if (event.name === 'tool_call') console.log(event.data.name, event.status)
 * }
 * ```
 */

import type { Question } from './models/chat.ts'

/**
 * Event lifecycle status.
 *
 * Note this is wider than the Python SDK's union: the backend emits `failed` for
 * a failed tool call, which that union omits.
 */
export type EventStatus = 'running' | 'success' | 'failed' | 'error'

interface EventBase {
    /**
     * Redis stream id, e.g. `"1718000000000-0"`. The SDK tracks the last one seen
     * and replays from it via `Last-Event-Id` when a stream drops.
     */
    id: string
    /** One logical step: a sandbox setup, an LLM call, a tool call. */
    correlation_id: number
    /** ISO-8601 timestamp. */
    at: string
    status: EventStatus
}

export interface AgentFile {
    id: string
    name: string
    mimetype: string
}

/** One item of a paid tool's cost. */
export interface CostBreakdownItem {
    /** `media`, `tool`, `compute` or `service` today. The API can add categories. */
    category: string
    provider: string
    resource: string
    /** A decimal string. */
    amount: string
    quantity?: string | null
    unit?: string | null
    model_or_tier?: string | null
}

/** What one paid tool call cost (image, video and music generation). */
export interface ToolCallCost {
    /** A decimal string. */
    total: string
    breakdown?: CostBreakdownItem[]
}

/**
 * What one model call cost, for display. Bill the run's own `cost.total`, on the
 * `result` event and the final message, instead of adding these up.
 */
export interface LlmCallCost {
    /**
     * `true` when the call could not be priced. The costs are then `0`: do not
     * read them as a free call.
     */
    failed?: boolean
    input_tokens: number
    cache_read_tokens: number
    cache_write_tokens: number
    output_tokens: number
    input_cost: string
    output_cost: string
    total: string
}

/**
 * What the run cost.
 *
 * The money fields arrive as decimal **strings** and stay strings. Parsing them
 * to `number` loses precision when summed; use a decimal library if you need to
 * add them up.
 */
export interface Cost {
    failed: boolean
    input_tokens: number
    /** @deprecated Same value as `cache_read_tokens`. Read that field instead. */
    cached_tokens: number
    /** Absent on events written by an older worker. */
    cache_read_tokens?: number | null
    /** Absent on events written by an older worker. */
    cache_write_tokens?: number | null
    output_tokens: number
    input_cost: string
    output_cost: string
    /** Sum of the paid tool costs. `null` when no paid tool ran. */
    extra_cost?: string | null
    /** Items of the paid tool costs. `null` when no paid tool ran. */
    extra_breakdown?: CostBreakdownItem[] | null
    /** All-in run cost: input, output and extras. The amount to bill and to show. */
    total: string
}

/**
 * Why and how much one value of a tool call's `arguments` was cut. It sits under
 * `_cmt_meta` in `data.meta_arguments`, at the same path as the value it describes.
 */
export interface TruncationMeta {
    truncated: boolean
    /** The API can add reasons. */
    reason:
        | 'max_string_len'
        | 'max_breadth'
        | 'max_size'
        | 'max_depth'
        | 'cyclic_reference'
        | (string & {})
    /** The type of the value that was cut, e.g. `'string'`. */
    type?: string
    original_len?: number
    /** What was kept, the closing `...` included. */
    kept_len?: number
    [key: string]: unknown
}

/** The run is queued, waiting for a worker. */
export interface WaitingForStartEvent extends EventBase {
    name: 'waiting_for_start'
}

/** The execution sandbox is being provisioned. */
export interface SettingUpSandboxEvent extends EventBase {
    name: 'setting_up_sandbox'
}

export interface UploadingFileEvent extends EventBase {
    name: 'uploading_file'
    data: { filename: string }
}

/** An LLM call. `data.model` is the model that served it. */
export interface LlmEvent extends EventBase {
    name: 'llm'
    data: {
        /** Bounded by the server. See `truncated`. */
        description: string
        model: string
        error?: string
        /**
         * `true` when `description` was cut. Only sent on `success`; missing, on
         * events written before this field existed, means `false`.
         */
        truncated?: boolean
        /**
         * What this model call cost. Only on `success`, and absent when the
         * provider reported no usage.
         */
        cost?: LlmCallCost | null
    }
}

/** A human-readable progress note from the agent. */
export interface IntermediaryUpdateEvent extends EventBase {
    name: 'intermediary_update'
    data: {
        /** Bounded by the server. See `truncated`. */
        message: string
        /** `true` when `message` was cut. Missing means `false`. */
        truncated?: boolean
    }
}

/**
 * A chunk of the reply as the model writes it. Only sent when you pass
 * `textDeltas: true`; read the text so far with `LiveReply`.
 *
 * `correlation_id` is the one of the `llm` event of the model call the text comes
 * from, and deltas arrive before that call's `llm` success or error. The text of a
 * call that failed, or written before a tool call, is not part of the final reply:
 * the reply is `Message.content`. Deltas are never stored in `Message.events`, and
 * their `status` is always `running`.
 */
export interface TextDeltaEvent extends EventBase {
    name: 'text_delta'
    data: {
        /** The next piece of text. */
        text: string
    }
}

/**
 * A tool call. `status` discriminates the phase: `running` carries what the tool
 * received, `success` what it returned.
 *
 * The agent always works on the full content. Only the copy sent to you is
 * bounded, and every cut is flagged: rely on `truncated` and `meta_arguments`,
 * not on the server's limits, which can change.
 */
export interface ToolCallEvent extends EventBase {
    name: 'tool_call'
    data: {
        name: string
        /** @deprecated Always empty. Label a call from `name` and `arguments`. */
        description: string
        /**
         * What the tool received, bounded. Present when `status === 'running'`.
         * Always valid JSON, cut or not.
         */
        arguments?: Record<string, unknown> | null
        /**
         * `true` when `arguments` (`running`) or `message` (`success`) was cut.
         * Missing, on events written before this field existed, means `false`.
         */
        truncated?: boolean
        /**
         * Describes every cut in `arguments`: it mirrors the cut values, each one
         * holding a `_cmt_meta` object ({@link TruncationMeta}). Only when
         * `truncated` is `true`.
         */
        meta_arguments?: Record<string, unknown> | null
        /**
         * The tool's output, bounded. Present when `status === 'success'`. A
         * command that exits with a non-zero code is a success, with its output here.
         */
        message?: string
        /**
         * Present when `status` is `'failed'` or `'error'`, for a tool that raised.
         * Always `"Unexpected error while running the tool"`.
         */
        error?: string
        /** Present on `success` and `error`, for paid tools only. */
        cost?: ToolCallCost | null
    }
}

/**
 * The agent's answer.
 *
 * Emitted **mid-stream** — it is not a terminator. More events can follow it, and
 * the stream ends with the terminal message snapshot instead.
 */
export interface ResultEvent extends EventBase {
    name: 'result'
    data: {
        reply: string
        files: AgentFile[]
        questions?: Question[] | null
        /** Agent-specific: `agent.planner` -> `{ canvas }`; `agent.hive` -> null. */
        metadata?: Record<string, unknown> | null
        cost: Cost
        /** How long the agent ran, in milliseconds. Absent when served by an older worker. */
        duration_ms?: number | null
    }
}

/**
 * Forward-compat fallback for an event `name` this SDK version does not model.
 * The server can add events without breaking old clients.
 *
 * Because `name` is `string`, this member overlaps every literal in the union —
 * call {@link isKnownEvent} before switching on `name`.
 */
export interface UnknownEvent extends EventBase {
    name: string
    data?: Record<string, unknown>
}

export type KnownEvent =
    | WaitingForStartEvent
    | SettingUpSandboxEvent
    | UploadingFileEvent
    | LlmEvent
    | IntermediaryUpdateEvent
    | TextDeltaEvent
    | ToolCallEvent
    | ResultEvent

export type AnyEvent = KnownEvent | UnknownEvent

const KNOWN_NAMES = new Set([
    'waiting_for_start',
    'setting_up_sandbox',
    'uploading_file',
    'llm',
    'intermediary_update',
    'text_delta',
    'tool_call',
    'result',
])

/**
 * Parse one decoded JSONL line into a typed event.
 *
 * Handles *event* lines only — telling events from terminal message snapshots is
 * the stream layer's job (events are the lines carrying a `correlation_id`).
 * Unknown names degrade to {@link UnknownEvent} rather than throwing.
 */
export function parseEvent(obj: Record<string, unknown>): AnyEvent {
    return obj as unknown as AnyEvent
}

/**
 * Narrow a stream event to the union this SDK version models.
 *
 * Use it before switching on `event.name`: it removes {@link UnknownEvent} from
 * the union, which is what lets TypeScript discriminate the rest and give each
 * branch its real `data` type.
 */
export function isKnownEvent(event: AnyEvent): event is KnownEvent {
    return KNOWN_NAMES.has(event.name)
}

/** `true` for `failed` and `error`. */
export function isFailureStatus(status: EventStatus): boolean {
    return status === 'failed' || status === 'error'
}

/** `true` once a step can emit nothing further. */
export function isTerminalStatus(status: EventStatus): boolean {
    return status === 'success' || status === 'failed' || status === 'error'
}
