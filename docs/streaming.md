# Streaming guide

How runs, events and the final message fit together — and how to cancel, resume
and recover.

- [The model](#the-model)
- [Consuming a run](#consuming-a-run)
- [Event reference](#event-reference)
- [Handling events you don't know about](#handling-events-you-dont-know-about)
- [Cancelling](#cancelling)
- [Resuming a dropped stream](#resuming-a-dropped-stream)
- [Server interruptions](#server-interruptions)
- [Forwarding events to a browser](#forwarding-events-to-a-browser)

## The model

`chat.start` and `chat.send` each make one `POST` that starts the agent and
returns immediately with a **run** — a handle to the assistant's reply, which is
still being produced. Nothing is streamed until you consume the run.

A run's stream carries two kinds of things:

1. **Progress events** — what the agent is doing: queueing, LLM calls, tool
   calls, progress notes, and the `result`.
2. **The final message** — a complete [`Message`](api.md#message) that ends the
   stream.

Iterating a run yields the events. The final message is captured for you and
returned by `run.result()`.

> **By default the stream is progress only.** Pass `textDeltas: true` to also get
> `text_delta` events with the reply as the model writes it (see
> [Streaming the reply](#streaming-the-reply)). The final reply arrives whole in
> the `result` event (`event.data.reply`) and again in the final message
> (`message.content`).

## Consuming a run

**Await the answer** when you don't need progress:

```ts
const run = await client.chat.start({ agentId, message: 'Summarize our Q3 report.' })
const text = await run.text()
```

**Iterate** when you do. The final message is available once the loop ends:

```ts
const run = await client.chat.start({ agentId, message: 'Summarize our Q3 report.' })

for await (const event of run) {
    console.log(event.name, event.status)
}

const message = await run.result() // cached — no second request
```

A run is **single-use**. Iterate it once, or await its result once:

| You did | Then `run.result()` / `run.text()` |
| --- | --- |
| Nothing yet | Drains the stream and returns the final message |
| Iterated to the end | Returns the cached final message |
| Broke out of the loop early | Throws `SDKError` — the final message was never received |
| Iterate a second time | Throws `SDKError` on the first pull |

If you stopped early and still want the message, fetch the thread with
`client.threads.get(threadId)`, or reattach with
[`client.chat.stream`](#resuming-a-dropped-stream).

## Streaming the reply

Pass `textDeltas: true` to `chat.start`, `chat.send` or `chat.stream` and the
stream also carries `text_delta` events, at most one every 250 ms per model call.
Rebuild the text so far with `LiveReply`:

```ts
import { LiveReply } from '@cominty-ai/sdk'

const run = await client.chat.start({ agentId, message: 'Summarize our Q3 report.', textDeltas: true })
const live = new LiveReply()

for await (const event of run) {
    live.apply(event)
    if (event.name === 'text_delta') render(live.text)
}

const message = await run.result() // show message.content, not live.text
```

`live.text` is the text of the model call being written, `''` while nothing is.
Not every delta ends up in the reply: a model call can fail after it started
writing (its `llm` event ends in `error`), and a model can write a few words
before it calls a tool (they close as an `intermediary_update`). `LiveReply`
drops that text and starts over with each new model call. When the run ends,
show `Message.content`: that is the reply.

A delta has the `correlation_id` of its model call's `llm` event and arrives
before that event's success or error. Deltas are never stored, so a finished
message has none in `Message.events`. Resuming with `lastEventId` skips the
deltas already seen.

## Event reference

Every event has these fields:

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Event id. Pass it as `lastEventId` to resume after this event. |
| `name` | `string` | The event type — the discriminant. |
| `status` | `'running' \| 'success' \| 'failed' \| 'error'` | Where the step is in its lifecycle. |
| `correlation_id` | `number` | Groups the events of one logical step. |
| `at` | `string` | ISO-8601 timestamp. |

A step typically emits one event with `status: 'running'` and a second with a
final status, both sharing a `correlation_id`. Use `isTerminalStatus(status)` and
`isFailureStatus(status)` rather than comparing strings.

| `name` | When | `data` |
| --- | --- | --- |
| `waiting_for_start` | The run is queued, waiting for a worker | — |
| `setting_up_sandbox` | The execution sandbox is being provisioned | — |
| `uploading_file` | A file is being uploaded | `filename` |
| `llm` | An LLM call | `description`, `model`, `error?`; on success `truncated?`, `cost?` |
| `tool_call` | A tool call | `name`, `description`, `truncated?`; `arguments?`, `meta_arguments?` (while running); `message?` (on success); `error?` (on failure); `cost?` (paid tools) |
| `intermediary_update` | A human-readable progress note from the agent | `message`, `truncated?` |
| `text_delta` | A chunk of the reply as the model writes it. Only with `textDeltas: true` | `text` |
| `result` | The agent's answer | `reply`, `files`, `questions?`, `metadata?`, `cost`, `duration_ms?` |

Two things about `result`:

- It is **not the end of the stream.** More events can follow it. The stream ends
  when the final message arrives, which is when your `for await` loop exits.
- `data.cost` holds money amounts (`total`, `input_cost`, `output_cost`,
  `extra_cost`) as decimal **strings**. Keep them as strings, or use a decimal
  library; converting to `number` loses precision when you add them up.

### Tool inputs and outputs

A `tool_call` reports twice. While `running`, `data.arguments` is what the tool
received. On `success`, `data.message` is what it returned:

```ts
if (event.name === 'tool_call') {
    if (event.status === 'running') console.log(event.data.name, event.data.arguments)
    if (event.status === 'success') console.log(event.data.message)
}
```

- A command that exits with a non-zero code is a `success`, with its output in
  `message`.
- A tool that raises ends in a failure status, and `data.error` is always
  `"Unexpected error while running the tool"`.

### Truncation

The agent always works on the full content. Only the copy sent to you, in the
stream and in a thread's stored `events`, is cut when it is too large, so a big
file or a long log does not flood your frontend. Three things are bounded:

| What | How it is cut |
| --- | --- |
| LLM text: `llm` `description`, `intermediary_update` `message` | Cut at a maximum length |
| Tool `arguments` | Long strings are cut and end with `...`; objects and lists keep a limited number of items and levels of nesting; the whole is capped in size. The result is always valid JSON |
| Tool output: `tool_call` `message` | The beginning and the end are kept, joined by `... [truncated N chars] ...` |

Today the server cuts LLM text at 5,000 characters, each argument string at 200,
and a tool output above 10,000 (5,000 kept at each end). **These limits are
server defaults and can change: do not hard-code them.** Every cut is flagged
instead:

- `data.truncated` is `true` on the event: `llm` on success,
  `intermediary_update`, `tool_call` while running (its arguments) and on success
  (its output). An event stored before this existed has no `truncated`: read a
  missing one as `false`.
- For arguments, `data.meta_arguments` mirrors the values that were cut. Each one
  holds a `_cmt_meta` object, typed as `TruncationMeta`: the `reason`
  (`max_string_len`, `max_breadth`, `max_size`, `max_depth` or
  `cyclic_reference`), the `original_len` and the `kept_len`.

```json
{
    "name": "tool_call",
    "status": "running",
    "data": {
        "name": "write_file",
        "arguments": {
            "path": "/home/cominty/e2e_stream.txt",
            "content": "hello hello hello ... hello h..."
        },
        "truncated": true,
        "meta_arguments": {
            "content": {
                "_cmt_meta": {
                    "truncated": true,
                    "reason": "max_string_len",
                    "type": "string",
                    "original_len": 443,
                    "kept_len": 200
                }
            }
        }
    }
}
```

`content` was 443 characters and 200 were kept, the `...` included. `path` is
whole, so it has no entry in `meta_arguments`.

### Costs

Cost is reported at three levels:

| Where | Type | What it covers |
| --- | --- | --- |
| `llm` event, on success: `data.cost` | `LlmCallCost` | One model call: tokens (`input_tokens`, `cache_read_tokens`, `cache_write_tokens`, `output_tokens`) and amounts. Absent when the provider reported no usage. `failed: true` means the call could not be priced, not that it was free |
| `tool_call` event of a paid tool (image, video, music): `data.cost` | `ToolCallCost` | That call: `total` and a `breakdown` |
| `result` event: `data.cost`, and the final message: `cost` | `Cost`, `MessageCost` | The whole run. Paid tools add `extra_cost` |

The run's `cost.total` is the amount to bill and to show. The `result` event and
the final message carry the same `cost` and `duration_ms`, and both are kept on
the thread: `client.threads.get` returns every message with its `cost`, its
`duration_ms` and its `events`, costs, arguments and outputs included.

Good to know:

- `cost` and `duration_ms` are `null` on a message that is running, that failed,
  or that was created before this feature.
- A cancelled run is billed. Read the thread again a few seconds after
  `chat.cancel` to see its cost.
- Thread titles and readable tool descriptions are written by helper models whose
  cost is not included. Costs summed over a thread can be a few cents below the
  bill.
- `cost.cached_tokens` is deprecated: read `cache_read_tokens`.

## Handling events you don't know about

The server can add new event types at any time. Rather than throwing, the SDK
passes them through as `UnknownEvent`, so an old SDK version keeps working.

Call `isKnownEvent` first. Besides skipping unfamiliar events, it is what lets
TypeScript narrow `event.data` in each branch:

```ts
import { isKnownEvent } from '@cominty-ai/sdk'

for await (const event of run) {
    if (!isKnownEvent(event)) continue

    switch (event.name) {
        case 'tool_call':
            console.log(event.data.name, event.status) // data is typed
            break
        case 'result':
            console.log(event.data.reply)
            break
    }
}
```

## Cancelling

Pass an `AbortSignal`. It covers both the initial request and the stream:

```ts
const controller = new AbortController()
setTimeout(() => controller.abort(), 30_000)

try {
    const run = await client.chat.start({ agentId, message, signal: controller.signal })
    console.log(await run.text())
} catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
        console.log('cancelled')
    } else {
        throw error
    }
}
```

Your own abort surfaces as the standard `AbortError`, not as a `ComintyError`, so
it is easy to tell apart from a real failure.

To stop reading without an error, `break` out of the loop or call
`await run.close()`. `client.close()` aborts everything the client has in flight.

> Cancelling stops **your connection**. It does not stop the agent, which keeps
> running on the server; the finished message will be in the thread. To stop the
> agent itself, call
> [`client.chat.cancel(run.messageId)`](api.md#chatcancelmessageid-options).

The client's `timeout` option applies to ordinary requests only. Streams have no
overall timeout, because a run can legitimately take minutes — use a signal to
bound one.

## Resuming a dropped stream

If the connection drops mid-run, the stream throws `APIConnectionError`. The run
is still in progress on the server, and you can pick it up where you left off:
`run.lastEventId` is the id of the last event you received, and
`client.chat.stream` opens a new stream from that point.

```ts
import { APIConnectionError, type AnyEvent, type Message } from '@cominty-ai/sdk'

async function streamWithResume(
    messageId: string,
    onEvent: (event: AnyEvent) => void,
    maxAttempts = 5,
): Promise<Message> {
    let lastEventId: string | undefined

    for (let attempt = 1; ; attempt++) {
        const run = client.chat.stream(messageId, { lastEventId })
        try {
            for await (const event of run) onEvent(event)
            return await run.result()
        } catch (error) {
            if (!(error instanceof APIConnectionError) || attempt >= maxAttempts) throw error
            lastEventId = run.lastEventId ?? lastEventId
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt))
        }
    }
}

const started = await client.chat.start({ agentId, message })
const message = await streamWithResume(started.messageId, (event) => console.log(event.name))
```

`client.chat.stream` makes no request until the run is consumed, so it is also
how you attach to a run from another process: store `run.messageId`, and open
the stream wherever you need it.

## Server interruptions

If the server shuts down while a run is streaming, the stream throws
`StreamInterrupted`. Its `partial` property is the message as far as it got:

```ts
import { StreamInterrupted } from '@cominty-ai/sdk'

try {
    console.log(await run.text())
} catch (error) {
    if (error instanceof StreamInterrupted) {
        console.log('interrupted:', error.partial.status, error.partial.content)
    } else {
        throw error
    }
}
```

## Forwarding events to a browser

The SDK is server-side only, because it holds your API key. To show live
progress in a web app, consume the run on your server and relay the events — for
example as server-sent events:

```ts
// Any runtime with web-standard Request/Response: Next.js, Hono, Bun, Deno…
export async function POST(request: Request): Promise<Response> {
    const { message } = await request.json()
    const run = await client.chat.start({ agentId, message, signal: request.signal })

    const encoder = new TextEncoder()
    const send = (event: string, data: unknown) =>
        encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)

    const body = new ReadableStream<Uint8Array>({
        async start(controller) {
            try {
                for await (const event of run) controller.enqueue(send('progress', event))
                controller.enqueue(send('done', await run.result()))
            } catch (error) {
                controller.enqueue(send('error', { message: (error as Error).message }))
            } finally {
                controller.close()
            }
        },
        cancel: () => run.close(),
    })

    return new Response(body, {
        headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
    })
}
```

Relay only what your UI needs. Events include tool names, tool arguments and
outputs, model names and costs, which you may not want to expose to end users:
costs in particular rarely help them.
