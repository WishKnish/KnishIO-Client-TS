/**
 * Subscriptions travel over the GraphQL WebSocket without the CipherHash envelope. While
 * encryption is on they are refused unless the caller sets `allowPlaintextSubscriptions`, so an
 * encrypted session never silently streams plaintext. Only the throw is checked: the socket
 * points at a closed port and every subscription that starts is torn down at once.
 */
import { describe, it, expect } from 'vitest'
import GraphQLClient from '../../src/libraries/GraphQLClient'

const SERVER_URI = 'https://test.local/graphql'
const SOCKET = { socketUri: 'ws://127.0.0.1:1' }
const REQUEST = { query: 'subscription S { ActiveWallet(bundle: "b") { address } }', operationName: 'S' }
const REFUSAL = 'Subscriptions are not encrypted; refused while encryption is on (set allowPlaintextSubscriptions to allow)'

describe('subscriptions on an encryption-enabled client', () => {
  it('are refused without the opt-in', async () => {
    const client = new GraphQLClient({ serverUri: SERVER_URI, socket: SOCKET, encrypt: true })

    expect(() => client.subscribe(REQUEST, () => {})).toThrow(REFUSAL)
    await expect(client.subscription(REQUEST).next()).rejects.toThrow(REFUSAL)
  })

  it('are allowed with allowPlaintextSubscriptions', () => {
    const client = new GraphQLClient({
      serverUri: SERVER_URI,
      socket: SOCKET,
      encrypt: true,
      allowPlaintextSubscriptions: true
    })

    const subscription = client.subscribe(REQUEST, () => {})
    subscription.unsubscribe()
  })

  it('are refused again after encryption is switched on later', () => {
    const client = new GraphQLClient({ serverUri: SERVER_URI, socket: SOCKET })
    client.setEncryption(true)

    expect(() => client.subscribe(REQUEST, () => {})).toThrow(REFUSAL)
  })
})

describe('subscriptions with encryption off', () => {
  it('are allowed', () => {
    const client = new GraphQLClient({ serverUri: SERVER_URI, socket: SOCKET })

    const subscription = client.subscribe(REQUEST, () => {})
    subscription.unsubscribe()
  })
})
