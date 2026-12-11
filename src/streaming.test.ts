import { describe, expect, it } from 'vitest'
import { Cominty } from './client.ts'
import { APIConnectionError, SDKError, StreamInterrupted } from './errors.ts'
import { type AnyEvent, isKnownEvent, type TruncationMeta } from './events.ts'
import { LiveReply } from './streaming.ts'
import {
    AGENT_ID,
    assistantMessage,
    eventLine,
    MESSAGE_ID,
    mockFetch,
    streamResponse,
    USER_ID,
} from './test-utils.ts'

function client(fetch: typeof globalThis.fetch) {
    return new Cominty({ apiToken: 'ck_live_test', userId: USER_ID, fetch })
}

describe('AssistantRun', () => {
    it('yields progress events and captures the terminal message', async () => {
        const fetch = mockFetch([
            streamResponse([
                eventLine('waiting_for_start'),
                eventLine('llm', {
                    id: '1718000000001-0',
                    data: { description: 'Generating reply', model: 'claude-sonnet-5' },
                }),
                eventLine('result', {
                    id: '1718000000002-0',
                    status: 'success',
                    data: { reply: 'Hello from the agent.', files: [], cost: { total: '0.01' } },
                }),
                `${JSON.stringify(assistantMessage())}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        const names: string[] = []
        for await (const event of run) names.push(event.name)

        expect(names).toEqual(['waiting_for_start', 'llm', 'result'])
        expect(await run.text()).toBe('Hello from the agent.')
    })

    it('skips the bare "heartbeat" line the server sends during idle steps', async () => {
        const fetch = mockFetch([
            streamResponse([
                eventLine('waiting_for_start'),
                '"heartbeat"\n',
                '\n',
                'not json at all\n',
                `${JSON.stringify(assistantMessage())}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        const events: AnyEvent[] = []
        for await (const event of run) events.push(event)

        expect(events).toHaveLength(1)
        expect(await run.text()).toBe('Hello from the agent.')
    })

    it('reads a terminal message that arrives with no trailing newline', async () => {
        const fetch = mockFetch([
            // No '\n' after the final object — exactly what the wire does.
            streamResponse([eventLine('llm'), JSON.stringify(assistantMessage())]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)
        expect(await run.text()).toBe('Hello from the agent.')
    })

    it('reassembles a JSON object split across two chunks', async () => {
        const terminal = JSON.stringify(assistantMessage())
        const fetch = mockFetch([streamResponse([terminal.slice(0, 30), terminal.slice(30)])])
        const run = client(fetch).chat.stream(MESSAGE_ID)
        expect(await run.text()).toBe('Hello from the agent.')
    })

    it('does not end the stream on the result event', async () => {
        const fetch = mockFetch([
            streamResponse([
                eventLine('result', {
                    status: 'success',
                    data: { reply: 'early', files: [], cost: { total: '0' } },
                }),
                // A late sandbox event legitimately follows the result.
                eventLine('setting_up_sandbox', { id: '1718000000009-0', status: 'success' }),
                `${JSON.stringify(assistantMessage())}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        const names: string[] = []
        for await (const event of run) names.push(event.name)

        expect(names).toEqual(['result', 'setting_up_sandbox'])
    })

    it('throws StreamInterrupted carrying the partial message on server shutdown', async () => {
        const partial = assistantMessage({ content: 'half an ans', status: 'running' })
        const fetch = mockFetch([
            streamResponse([
                eventLine('llm'),
                `${JSON.stringify({ __server_is_shutting_down: true, partial })}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        await expect(async () => {
            for await (const _ of run) {
                // drain
            }
        }).rejects.toThrow(StreamInterrupted)
    })

    it('raises APIConnectionError when the connection drops mid-stream', async () => {
        const encoder = new TextEncoder()
        const cause = new TypeError('terminated')
        let pulls = 0
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (pulls++ === 0) {
                    controller.enqueue(encoder.encode(eventLine('llm', { id: '1718000000001-0' })))
                } else {
                    controller.error(cause)
                }
            },
        })
        const run = client(mockFetch([new Response(body)])).chat.stream(MESSAGE_ID)

        const names: string[] = []
        const error = await (async () => {
            for await (const event of run) names.push(event.name)
        })().catch((e: unknown) => e)

        expect(names).toEqual(['llm'])
        expect(error).toBeInstanceOf(APIConnectionError)
        expect((error as APIConnectionError).cause).toBe(cause)
        // Where to resume from.
        expect(run.lastEventId).toBe('1718000000001-0')
    })

    it('sends last-event-id when resuming, and tracks it while streaming', async () => {
        const fetch = mockFetch([
            streamResponse([
                eventLine('llm', { id: '1718000000007-0' }),
                `${JSON.stringify(assistantMessage())}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID, { lastEventId: '1718000000003-0' })

        for await (const _ of run) {
            // drain
        }

        expect(fetch.calls[0]!.headers['last-event-id']).toBe('1718000000003-0')
        expect(run.lastEventId).toBe('1718000000007-0')
    })

    it('omits last-event-id when starting from the top', async () => {
        const fetch = mockFetch([streamResponse([`${JSON.stringify(assistantMessage())}\n`])])
        const run = client(fetch).chat.stream(MESSAGE_ID)
        await run.result()
        expect('last-event-id' in fetch.calls[0]!.headers).toBe(false)
    })

    it('is single-use: a second iteration throws rather than re-requesting', async () => {
        const fetch = mockFetch([streamResponse([`${JSON.stringify(assistantMessage())}\n`])])
        const run = client(fetch).chat.stream(MESSAGE_ID)
        await run.result()

        await expect(async () => {
            for await (const _ of run) {
                // drain
            }
        }).rejects.toThrow(SDKError)
        expect(fetch.calls).toHaveLength(1)
    })

    it('caches the result, so text() after iterating costs nothing', async () => {
        const fetch = mockFetch([
            streamResponse([eventLine('llm'), `${JSON.stringify(assistantMessage())}\n`]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        for await (const _ of run) {
            // drain
        }

        expect(await run.text()).toBe('Hello from the agent.')
        expect(await run.text()).toBe('Hello from the agent.')
        expect(fetch.calls).toHaveLength(1)
    })

    it('exposes the agent questions from the terminal message', async () => {
        const questions = [{ prompt: 'Which date?', options: ['Today', 'Tomorrow'] }]
        const fetch = mockFetch([
            streamResponse([`${JSON.stringify(assistantMessage({ questions }))}\n`]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)
        expect(await run.questions()).toEqual(questions)
    })

    it('returns an empty question list when the agent gave a final answer', async () => {
        const fetch = mockFetch([streamResponse([`${JSON.stringify(assistantMessage())}\n`])])
        const run = client(fetch).chat.stream(MESSAGE_ID)
        expect(await run.questions()).toEqual([])
    })

    it('carries costs, tool inputs and outputs, and what was cut from them', async () => {
        const llmCost = {
            input_tokens: 15455,
            cache_read_tokens: 0,
            cache_write_tokens: 15445,
            output_tokens: 282,
            input_cost: '0.01931625',
            output_cost: '0.00141',
            total: '0.02072625',
        }
        const runCost = {
            input_tokens: 64110,
            cache_read_tokens: 47069,
            cache_write_tokens: 15979,
            input_cost: '0.02491625',
            output_tokens: 485,
            output_cost: '0.0023034',
            extra_cost: null,
            total: '0.02721965',
        }
        const fetch = mockFetch([
            streamResponse([
                eventLine('llm', {
                    status: 'success',
                    data: {
                        description: 'I will write the file first.',
                        model: 'Claude Haiku 4.5',
                        truncated: false,
                        cost: llmCost,
                    },
                }),
                eventLine('tool_call', {
                    id: '1718000000001-0',
                    correlation_id: 2,
                    data: {
                        name: 'write_file',
                        description: 'Write the file',
                        arguments: { path: '/home/cominty/a.txt', content: 'hello h...' },
                        truncated: true,
                        meta_arguments: {
                            content: {
                                _cmt_meta: {
                                    truncated: true,
                                    reason: 'max_string_len',
                                    type: 'string',
                                    original_len: 443,
                                    kept_len: 200,
                                },
                            },
                        },
                    },
                }),
                eventLine('tool_call', {
                    id: '1718000000002-0',
                    correlation_id: 2,
                    status: 'success',
                    data: { name: 'write_file', message: 'Wrote 443 characters', truncated: false },
                }),
                // An event stored before the flags existed has none of the new fields.
                eventLine('tool_call', {
                    id: '1718000000003-0',
                    correlation_id: 3,
                    status: 'success',
                    data: { name: 'execute', message: 'execute run succeeded' },
                }),
                eventLine('result', {
                    id: '1718000000004-0',
                    status: 'success',
                    data: { reply: 'Done.', files: [], cost: runCost, duration_ms: 12729 },
                }),
                `${JSON.stringify(assistantMessage({ cost: runCost, duration_ms: 12729 }))}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        const seen: string[] = []
        for await (const event of run) {
            if (!isKnownEvent(event)) continue
            if (event.name === 'llm') seen.push(`llm ${event.data.cost?.total}`)
            if (event.name === 'tool_call' && event.status === 'running') {
                const cut = event.data.meta_arguments?.content as { _cmt_meta: TruncationMeta }
                seen.push(
                    `in ${event.data.arguments?.path} ${event.data.truncated} ` +
                        `${cut._cmt_meta.reason} ${cut._cmt_meta.original_len}`,
                )
            }
            if (event.name === 'tool_call' && event.status === 'success') {
                seen.push(`out ${event.data.message} ${event.data.truncated ?? false}`)
            }
            if (event.name === 'result') {
                seen.push(`run ${event.data.cost.total} ${event.data.duration_ms}`)
            }
        }

        expect(seen).toEqual([
            'llm 0.02072625',
            'in /home/cominty/a.txt true max_string_len 443',
            'out Wrote 443 characters false',
            'out execute run succeeded false',
            'run 0.02721965 12729',
        ])
        const message = await run.result()
        // Amounts stay the decimal strings the wire sent.
        expect(message.cost?.total).toBe('0.02721965')
        expect(message.cost?.extra_cost).toBeNull()
        expect(message.duration_ms).toBe(12729)
    })

    it('refuses to hand back a result after a partial consume', async () => {
        const fetch = mockFetch([
            streamResponse([
                eventLine('llm'),
                eventLine('tool_call', {
                    id: '1718000000004-0',
                    data: { name: 'web', description: 'search' },
                }),
                `${JSON.stringify(assistantMessage())}\n`,
            ]),
        ])
        const run = client(fetch).chat.stream(MESSAGE_ID)

        for await (const _ of run) break // abandon after the first event

        await expect(run.result()).rejects.toThrow(SDKError)
    })

    it('streams a run started by chat.start, which carries its thread', async () => {
        const { startedThread } = await import('./test-utils.ts')
        const fetch = mockFetch([
            new Response(JSON.stringify(startedThread()), {
                headers: { 'content-type': 'application/json' },
            }),
            streamResponse([`${JSON.stringify(assistantMessage())}\n`]),
        ])
        const run = await client(fetch).chat.start({ agentId: AGENT_ID, message: 'Hi' })

        expect(run.thread.id).toBeDefined()
        expect(await run.text()).toBe('Hello from the agent.')
    })
})

describe('text deltas', () => {
    const done = `${JSON.stringify(assistantMessage())}\n`

    async function drain(fetch: ReturnType<typeof mockFetch>, textDeltas?: boolean) {
        const run = client(fetch).chat.stream(MESSAGE_ID, { textDeltas })
        const events: AnyEvent[] = []
        for await (const event of run) events.push(event)
        return events
    }

    it('asks for text_deltas=true only when on', async () => {
        const on = mockFetch([streamResponse([done])])
        await drain(on, true)
        expect(new URL(on.calls[0]!.url).searchParams.get('text_deltas')).toBe('true')

        for (const flag of [undefined, false]) {
            const off = mockFetch([streamResponse([done])])
            await drain(off, flag)
            expect(new URL(off.calls[0]!.url).search).toBe('')
        }
    })

    it('yields text_delta as a known event', async () => {
        const fetch = mockFetch([
            streamResponse([eventLine('text_delta', { data: { text: 'Hel' } }), done]),
        ])
        const [event] = await drain(fetch, true)
        expect(isKnownEvent(event!)).toBe(true)
        if (isKnownEvent(event!) && event.name === 'text_delta') {
            expect(event.data.text).toBe('Hel')
        }
    })
})

describe('LiveReply', () => {
    const delta = (id: number, text: string): AnyEvent =>
        ({
            id: '1-0',
            correlation_id: id,
            at: '2026-09-14T10:00:01Z',
            name: 'text_delta',
            status: 'running',
            data: { text },
        }) as AnyEvent
    const other = (name: string, id: number, status = 'running'): AnyEvent =>
        ({ id: '1-0', correlation_id: id, at: '', name, status, data: {} }) as AnyEvent

    it('is empty before any delta', () => {
        expect(new LiveReply().text).toBe('')
    })

    it('joins the deltas of one call', () => {
        const live = new LiveReply()
        live.apply(delta(3, 'Hel'))
        live.apply(delta(3, 'lo'))
        expect(live.text).toBe('Hello')
    })

    it('starts over on a new call', () => {
        const live = new LiveReply()
        live.apply(delta(3, 'first'))
        live.apply(delta(5, 'second'))
        expect(live.text).toBe('second')
    })

    it('drops a delta of an older call', () => {
        const live = new LiveReply()
        live.apply(delta(5, 'new'))
        live.apply(delta(3, 'old'))
        expect(live.text).toBe('new')
    })

    it('clears on intermediary_update, and drops a delta of the closed call', () => {
        const live = new LiveReply()
        live.apply(delta(3, 'before a tool'))
        live.apply(other('intermediary_update', 3))
        expect(live.text).toBe('')
        live.apply(delta(3, 'late'))
        expect(live.text).toBe('')
        live.apply(delta(4, 'next'))
        expect(live.text).toBe('next')
    })

    it.each(['failed', 'error'])('clears on an llm event with status %s', (status) => {
        const live = new LiveReply()
        live.apply(delta(3, 'doomed'))
        live.apply(other('llm', 3, status))
        expect(live.text).toBe('')
        live.apply(delta(3, 'late'))
        expect(live.text).toBe('')
    })

    it('ignores an older close, and events that do not matter', () => {
        const live = new LiveReply()
        live.apply(delta(5, 'kept'))
        live.apply(other('llm', 3, 'error'))
        live.apply(other('intermediary_update', 4))
        live.apply(other('llm', 5, 'success'))
        live.apply(other('tool_call', 5))
        live.apply(other('something_new', 9))
        expect(live.text).toBe('kept')
    })
})
