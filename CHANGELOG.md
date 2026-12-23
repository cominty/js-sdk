# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package
follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

While the version is `0.x`, a minor release may contain breaking changes; they
are always called out under **Changed** or **Removed**.

## [Unreleased]

### Changed

- `agentId` is optional on `chat.send`. Leave it out and the thread goes on with its
  agent, capabilities and memory. Code that passes it sends the same request, and
  `chat.start` still requires it.
- Another agent passed to `chat.send` takes the thread over with its own
  capabilities and memory. The thread used to keep the ones it had. This comes with
  the API version that makes `agent_id` optional, whichever version of this SDK you
  use.
- The parameters of `chat.send` have a type of their own, `SendMessageParams`.
  `MessageParams` and `StartChatParams` are unchanged, and both are still accepted.
  A type derived from the method, such as `Parameters<Cominty['chat']['send']>[1]`
  or a mock typed `Cominty['chat']['send']`, now has `agentId` as
  `string | undefined`: name `MessageParams` to read it as a `string`.

## [0.6.0] - 2026-12-11

### Added

Ports the Python SDK 1.4.0: response streaming.

- `text_delta` events (`TextDeltaEvent`, `data.text`): the reply as the model
  writes it, at most one every 250 ms per model call. Ask for them with
  `textDeltas: true` on `chat.start`, `chat.send` and `chat.stream`; without it
  the stream is unchanged.
- `LiveReply`: feed it every event with `apply(event)` and read `text`, the reply
  of the model call in progress (`''` when there is none). Text of a failed call,
  or written before a tool call, is dropped. Show `Message.content` when the run
  ends.

## [0.5.0] - 2026-12-02

### Added

Ports the Python SDK 1.3.0: costs, tool inputs and outputs, and truncation
flags, in the stream and on the thread. Types only: nothing changes at runtime.

- Cost per model call: `LlmEvent.data.cost` (`LlmCallCost`), on success. Paid
  tools (image, video, music) carry `ToolCallEvent.data.cost` (`ToolCallCost`,
  with a `CostBreakdownItem[]` breakdown).
- Tool inputs and outputs: `ToolCallEvent.data.arguments` while `running`, and
  the tool's real output in `data.message` on `success`.
- Truncation flags. The server bounds what it streams, never what the agent
  sees: `data.truncated` on `llm`, `intermediary_update` and `tool_call` events,
  and `ToolCallEvent.data.meta_arguments`, which describes each cut in a
  `_cmt_meta` object (`TruncationMeta`). A missing `truncated` means `false`.
- `Message.cost` (`MessageCost`) and `Message.duration_ms`: the cost and the
  duration of the run, kept on the thread. `ResultEvent.data.duration_ms`.
- `Cost` gains `cache_read_tokens`, `cache_write_tokens`, `extra_cost` and
  `extra_breakdown`.

### Deprecated

- `Cost.cached_tokens`: read `cache_read_tokens`, which holds the same value.

## [0.4.0] - 2026-11-04

### Added

Ports the resources of the Python SDK 1.2.0.

- `client.sources`: files to an indexed document source in one call.
  `create(files, { name })` takes `File`s or `{ filename, content }` objects,
  creates a drive, uploads every file through the presigned flow and creates a
  private drag-and-drop source over it (`POST /drives`, `GET /drives/{id}/upload`,
  `POST /drives/upload`, `POST /dc/sources`). `waitSynced(pid, { timeout,
  interval })` reads the source until it is `synced`, and throws the new
  `SourceSyncFailed` when it stops elsewhere or `SourceSyncTimeout` when time runs
  out, both carrying `.source`. `addFiles` and `removeFile` upload or delete and
  request a sync when the source accepts one; also `list`, `get` (list-and-pick:
  keys have no single-source read), `update({ name })`, `listFiles`,
  `downloadFile`, and the status operations `start`, `pause`, `sync` and
  `archive`. No files, duplicate names or more than 50 files (`SOURCE_MAX_FILES`)
  throw `InvalidParams` before any upload.
- `client.agents`: `list`, `listModels`, `get`, `create`, `update` (partial;
  `null` clears `description`, `instructions` or `capabilities`, and a
  capabilities object is merged key by key), `setModels` and `delete`. An
  agent's `capabilities` are read back as camelCase `AgentCapabilities`, so a
  read can be passed to `update`; a capability the SDK cannot parse is left out
  of the read instead of failing it. New types `AgentSummary`, `AgentDetail` and
  `LlmModel`.
- `client.skills`: `list`, `create(file, { displayName, scope })`, `update`,
  `uploadVersion` and `delete`. `file` is a zip, or the skill's files by path,
  zipped in memory with hidden entries left out. Over 30 MB
  (`SKILL_MAX_BYTES`) throws `InvalidParams`.
- `client.documents.get(documentId)`: resolves a citation's composite document
  id to its source and file.
- `client.mcp.list({ enabled })`: the MCP integrations the key can use
  (`GET /mcp/manifest`), the enabled ones by default; `enabled: false` keeps the
  ones that are off, `null` every server. A server's `name` is what
  `mcp.connections` takes.
- The `Scope` type (`'private' | 'organization'`) and examples `09-sources.ts` to
  `12-mcp-servers.ts`.

## [0.3.0] - 2026-10-19

### Added

- `threadCapabilities` on `client.chat.start`: overrides the agent's `web`,
  `indexedDocuments`, `mcp`, `skills`, `imageGeneration`, `videoGeneration`,
  `musicGeneration` and `memory` capabilities for the thread's whole life. Sent
  as `options.capabilities`.
- `messageScope` on `client.chat.start` and `client.chat.send`: turns
  capabilities on or off, or narrows their allowlists, for one message. Sent as
  `message.scope`.
- `ALL` (`'*'`), the "no restriction" filter, and the `AgentCapabilities`,
  `MessageScope` and related types.
- `client.chat.cancel(messageId)`, to stop an assistant message that is still
  being generated.
- `client.chat.export(messageId, { format })`, returning a finished message as
  PDF or DOCX bytes.
- `client.chat.uploadFile(file, { filename, mimetype })`, the whole presigned
  upload of a `Blob`, `File`, `ArrayBuffer` or `Uint8Array`, returning the
  `ConversationFile` whose `id` goes in `fileIds`; and
  `client.chat.downloadFile(fileId)`, returning a conversation file's bytes. The
  API key is never sent to the storage backend. `UPLOAD_MAX_BYTES` is the 500 MiB
  limit.
- `InvalidParams` for `threadCapabilities` on `chat.send`, `messageScope`
  together with `sourceIds`, `documentIds` or `disabledTools`, and
  `memoryNamespace` together with `threadCapabilities.memory`.

### Deprecated

- `sourceIds`, `documentIds` and `disabledTools` on `chat.start` and
  `chat.send`, with `DisablableTool`, `DISABLE_MCP_PREFIX` and `DISABLE_ALL_MCP`:
  use `messageScope`. They still work on their own.
- `memoryNamespace` on `chat.start`: use
  `threadCapabilities: { memory: { activation: 'always', namespace } }`. It still
  works on its own.

## [0.2.0] - 2026-10-07

### Added

- `maxSteps` on `client.chat.start` and `client.chat.send`, a cap on the agent's
  tool rounds for one message.
- `memoryNamespace` on `client.chat.start`, the memory namespace the thread reads
  and writes for its whole life.
- `client.memory.list`, `listNamespaces`, `create`, `get`, `update` and `delete`,
  for the memory files in a namespace.

### Fixed

- `InvalidParams` reported a `NaN` or `Infinity` argument as `null`, and threw a
  `TypeError` instead when given a `bigint`.

## [0.1.0] - 2026-09-28

First public release.

### Added

- `Cominty` client, configured by options or the `COMINTY_API_KEY`,
  `COMINTY_USER_ID` and `COMINTY_BASE_URL` environment variables.
- `client.chat.start`, `client.chat.send` and `client.chat.stream`, returning a
  run you can iterate for progress events or await for the final message.
- `client.threads.list`, `get`, `update` and `archive`.
- Typed stream events as a discriminated union, with `isKnownEvent` for
  forward compatibility.
- Typed error hierarchy rooted at `ComintyError`.
- Client-side parameter validation that reports every invalid argument at once.

[Unreleased]: https://github.com/cominty/js-sdk/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/cominty/js-sdk/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/cominty/js-sdk/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/cominty/js-sdk/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/cominty/js-sdk/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/cominty/js-sdk/releases/tag/v0.1.0
