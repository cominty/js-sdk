/**
 * Stream an agent's progress, and its reply as it is written.
 *
 *   node examples/01-stream-events.ts
 */

import { isKnownEvent, LiveReply } from '../src/index.ts'
import { AGENT_ID, makeClient } from './_shared.ts'

const client = makeClient()

const run = await client.chat.start({
    agentId: AGENT_ID,
    message: 'Research the history of the espresso machine and summarise it in three lines.',
    // Also stream the reply as `text_delta` events while the model writes it.
    textDeltas: true,
})

// Rebuilds the reply of the model call in progress from the text_delta events.
const live = new LiveReply()

for await (const event of run) {
    live.apply(event)
    // Removes the forward-compat UnknownEvent member, so the switch below narrows
    // to each event's real `data` type.
    if (!isKnownEvent(event)) {
        console.log(`event    ${event.name} ${event.status}  (unknown to this SDK version)`)
        continue
    }

    switch (event.name) {
        case 'waiting_for_start':
            console.log('queued…')
            break
        case 'setting_up_sandbox':
            console.log(`sandbox  ${event.status}`)
            break
        case 'llm':
            console.log(`llm      ${event.data.description}  (${event.data.model})`)
            // Each model call has its own cost, once it has ended.
            if (event.data.cost) console.log(`         cost ${event.data.cost.total}`)
            break
        case 'tool_call':
            console.log(`tool     ${event.data.name} -> ${event.status}`)
            // What the tool received, then what it returned. Both are bounded
            // copies: `truncated` says whether you see the whole of it.
            if (event.status === 'running' && event.data.arguments) {
                console.log(`         in  ${JSON.stringify(event.data.arguments)}`)
            }
            if (event.status === 'success' && event.data.message) {
                console.log(`         out ${event.data.message.slice(0, 200)}`)
            }
            if (event.data.truncated) console.log('         (truncated)')
            break
        case 'text_delta':
            console.log(`writing  ${live.text.slice(-60).replaceAll('\n', ' ')}`)
            break
        case 'intermediary_update':
            console.log(`note     ${event.data.message}`)
            break
        case 'result':
            console.log(
                `cost     ${event.data.cost.total}  ` +
                    `(${event.data.cost.input_tokens} in / ${event.data.cost.output_tokens} out)  ` +
                    `in ${event.data.duration_ms ?? '?'} ms`,
            )
            break
    }
}

// The final reply is the message, not the live text.
console.log(`\n${await run.text()}`)
client.close()
