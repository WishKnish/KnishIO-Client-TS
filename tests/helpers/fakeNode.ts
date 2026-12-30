/**
 * A small stateful GraphQL node on 127.0.0.1 for client-behaviour tests. It keeps one ContinuID
 * head, refuses a consumed position, stores each molecule at most once, keeps recovery receipts,
 * and can fail a request before or after storing it. Encrypted requests are opened with
 * `serverWallet` and answered encrypted.
 */
import http from 'node:http'
import crypto from 'node:crypto'
import Wallet from '../../src/core/Wallet'

type Reply = { status?: number, body?: unknown, raw?: string, headers?: Record<string, string>, drop?: boolean }
type ProposeMode =
  | 'normal' | 'hold' | 'reject' | 'rejectAfterMoving' | 'pending'
  | 'withErrors' | 'dropAfterStoring' | 'dropBeforeStoring' | 'truncate' | 'errorsOnly' | 'wrongHash' | 'noStatus' | 'redirect'
  | { status: number }

export interface Received {
  op: string
  body: any
  token: string | undefined
  encrypted: boolean
  /** The client closed the connection before the reply was complete */
  closedEarly: boolean
  position?: string
  isotope?: string
  metaId?: string
  hash?: string
}

export async function fakeNode() {
  const stored = new Map<string, { status: string, reason: string | null }>()
  const consumed = new Set<string>()
  const receipts = new Map<string, string>()
  const held: (() => void)[] = []
  const serverWallet = new Wallet({ secret: crypto.randomBytes(1024).toString('hex'), token: 'AUTH' })
  let logins = 0
  /** ML-KEM key the last login announced; encrypted replies go to it */
  let clientKey = ''

  const node = {
    uri: '',
    socketUri: '',
    head: null as { address: string, position: string } | null,
    log: [] as Received[],
    /** Answers for ContinuId reads instead of the head */
    headReply: null as Reply | null,
    /** One entry is used up per proposal; then 'normal' */
    propose: [] as ProposeMode[],
    /** Operations never answered */
    stall: new Set<string>(),
    /** Tokens the node has forgotten: requests carrying one get HTTP 401, as from the validator */
    forgotten: new Set<string>(),
    /** Node every request is redirected to, when set */
    redirectTo: null as string | null,
    /** Tokens announced by subscription sockets */
    socketTokens: [] as (string | undefined)[],
    /** An older validator without RecoverMolecule and moleculeStatus */
    old: false,
    tokenLifetime: 3600,
    serverWallet,
    stored,
    streams: [] as { id: string, query: string, variables: any, active: boolean, push: (data: unknown) => void }[],
    ops: (op: string): Received[] => node.log.filter(entry => entry.op === op),
    writes: (): Received[] => node.ops('ProposeMolecule').filter(entry => entry.isotope !== 'U'),
    logins: (): Received[] => node.ops('ProposeMolecule').filter(entry => entry.isotope === 'U'),
    /** Positions that received two different molecules: a one-time key signed twice */
    reusedPositions: (): string[] => {
      const hashes = new Map<string, Set<string>>()
      for (const { position, hash } of node.ops('ProposeMolecule')) {
        hashes.set(position!, (hashes.get(position!) ?? new Set()).add(hash!))
      }
      return [...hashes].filter(([, signed]) => signed.size > 1).map(([position]) => position)
    },
    release: (): void => held.splice(0).forEach(answer => answer()),
    close: async (): Promise<void> => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    }
  }

  const store = (molecule: any, forced: string | null, digest: string | undefined) => {
    const known = stored.get(molecule.molecularHash)
    if (known) return { status: 'rejected', reason: 'Molecule with this hash already exists' }
    const signer = molecule.atoms[0]
    const result = { status: 'accepted', reason: null as string | null }
    if (forced?.startsWith('reject')) Object.assign(result, { status: 'rejected', reason: 'Insufficient balance' })
    else if (consumed.has(signer.position)) Object.assign(result, { status: 'rejected', reason: 'OTS position already used' })
    else if (signer.token === 'USER' && node.head && node.head.position !== signer.position) Object.assign(result, { status: 'rejected', reason: 'ContinuID chain violation' })
    if (forced === 'pending') Object.assign(result, { status: 'pending' })
    // The validator rejects some molecules only after their one-time key is spent
    if (result.status === 'accepted' || forced === 'rejectAfterMoving') {
      consumed.add(signer.position)
      const next = molecule.atoms.find((atom: any) => atom.isotope === 'I')
      // As validator 0.5.0+: a login from an AUTH wallet does not move an existing head
      const unproven = signer.isotope === 'U' && signer.token === 'AUTH' && node.head
      if (next && !unproven) node.head = { address: next.walletAddress, position: next.position }
    }
    stored.set(molecule.molecularHash, result)
    if (digest) receipts.set(molecule.molecularHash, digest)
    return result
  }

  const answer = (entry: Received, body: any, done: (reply: Reply) => void): void => {
    if (node.stall.has(entry.op)) return
    if (entry.token && node.forgotten.has(entry.token) && entry.op !== 'ContinuId') {
      return done({ status: 401, body: { data: null, errors: [{ message: 'Access token not recognized' }] } })
    }
    if (node.redirectTo) return done({ status: 307, headers: { location: node.redirectTo }, body: {} })
    const { variables } = body
    if (entry.op === 'ContinuId') {
      return done(node.headReply ?? {
        body: {
          data: {
            ContinuId: node.head && {
              ...node.head, bundleHash: variables.bundle, tokenSlug: 'USER', batchId: null, characters: 'BASE64', pubkey: null, amount: '0', createdAt: null
            }
          }
        }
      })
    }
    if (entry.op === 'ProposeMolecule') {
      const { molecule } = variables
      clientKey = molecule.atoms[0].meta.find((item: any) => item.key === 'walletPubkey')?.value ?? clientKey
      const mode = node.propose.shift() ?? 'normal'
      const decide = (forced: string | null = null) => {
        const { status, reason } = store(molecule, forced, body.extensions?.knishioRecovery)
        return {
          molecularHash: molecule.molecularHash, height: 1, depth: 1, status, reason,
          payload: molecule.atoms[0].isotope === 'U' && status === 'accepted'
            ? JSON.stringify({ token: `token-${++logins}`, time: Math.floor(Date.now() / 1000) + node.tokenLifetime, key: serverWallet.pubkey, encrypt: 'false' })
            : null,
          createdAt: null, receivedAt: null, processedAt: null, broadcastedAt: null
        }
      }
      const result = (fields: object = {}, forced: string | null = null) => ({ data: { ProposeMolecule: { ...decide(forced), ...fields } } })
      if (typeof mode === 'object') return done({ status: mode.status, body: { data: { ProposeMolecule: { molecularHash: molecule.molecularHash, status: 'rejected', reason: 'x', payload: null } } } })
      switch (mode) {
        case 'hold': held.push(() => done({ body: result() })); return
        case 'reject':
        case 'rejectAfterMoving': return done({ body: result({}, mode) })
        case 'pending': return done({ body: result({}, 'pending') })
        case 'dropAfterStoring': decide(); return done({ drop: true })
        case 'dropBeforeStoring': return done({ drop: true })
        case 'truncate': return done({ raw: JSON.stringify(result()).slice(0, 40) })
        case 'errorsOnly': return done({ body: { data: null, errors: [{ message: 'Internal database error' }] } })
        case 'withErrors': return done({ body: { ...result(), errors: [{ message: 'A resolver warning' }] } })
        case 'wrongHash': return done({ body: result({ molecularHash: '0'.repeat(64) }) })
        case 'noStatus': return done({ body: result({ status: null }) })
        case 'redirect': return done({ status: 307, headers: { location: node.uri }, body: {} })
        default: return done({ body: result() })
      }
    }
    if (entry.op === 'RecoverMolecule' || entry.op === 'moleculeStatus') {
      if (node.old) return done({ body: { data: null, errors: [{ message: `Unknown field "${entry.op}"` }] } })
      const hash = variables.molecularHash ?? variables.hash
      const record = stored.get(hash)
      const digest = crypto.createHash('shake256', { outputLength: 32 }).update(`knishio-recovery:v1:${hash}:${variables.recoverySecret}`).digest('hex')
      const visible = record && (entry.op === 'moleculeStatus' ? !!entry.token : receipts.get(hash) === digest)
      return done({ body: { data: { [entry.op]: visible ? { molecularHash: hash, ...record } : null } } })
    }
    if (entry.op === 'Token') return done({ body: { data: { Token: [] } } })
    done({ body: { data: { [entry.op]: null } } })
  }

  const server = http.createServer((request, response) => {
    let text = ''
    request.on('data', chunk => { text += chunk })
    request.on('end', () => {
      void (async () => {
        let body = JSON.parse(text)
        const encrypted = /CipherHash/.test(body.query)
        if (encrypted) {
          body = await serverWallet.decryptMyMessageML(JSON.parse(body.variables.Hash))
          while (typeof body === 'string') body = JSON.parse(body)
        }
        const signer = body.variables?.molecule?.atoms[0]
        const entry: Received = {
          op: /\{\s*(\w+)/.exec(body.query)![1]!,
          body,
          token: request.headers['x-auth-token'] as string || undefined,
          encrypted,
          closedEarly: false,
          ...(signer ? { position: signer.position, isotope: signer.isotope, metaId: signer.metaId, hash: body.variables.molecule.molecularHash } : {})
        }
        node.log.push(entry)
        response.on('close', () => { entry.closedEarly = !response.writableFinished })
        answer(entry, body, reply => {
          if (response.destroyed) return
          if (reply.drop) { request.socket.destroy(); return }
          const send = (payload: string): void => {
            response.writeHead(reply.status ?? 200, { 'content-type': 'application/json', ...reply.headers })
            response.end(payload)
          }
          if (encrypted && !reply.raw) {
            void serverWallet.encryptStringML(reply.body, clientKey).then(hash => send(JSON.stringify({ data: { CipherHash: { hash } } })))
          } else {
            send(reply.raw ?? JSON.stringify(reply.body))
          }
        })
      })()
    })
  })

  // Minimal graphql-transport-ws endpoint (text frames only)
  server.on('upgrade', (request, socket) => {
    const accept = crypto.createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: graphql-transport-ws\r\n\r\n`)
    const send = (message: unknown): void => {
      const payload = Buffer.from(JSON.stringify(message))
      const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255])
      if (!socket.destroyed) socket.write(Buffer.concat([header, payload]))
    }
    let buffer = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        if (buffer.length < 2) return
        let length = buffer[1]! & 127
        let offset = 2
        if (length === 126) {
          if (buffer.length < 4) return
          length = buffer.readUInt16BE(2)
          offset = 4
        }
        if (buffer.length < offset + 4 + length) return
        const opcode = buffer[0]! & 15
        const mask = buffer.subarray(offset, offset + 4)
        const text = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length)).map((byte, i) => byte ^ mask[i % 4]!)
        buffer = buffer.subarray(offset + 4 + length)
        if (opcode === 8) { socket.end(); return }
        if (opcode !== 1) continue
        const message = JSON.parse(Buffer.from(text).toString())
        if (message.type === 'connection_init') {
          node.socketTokens.push(message.payload?.authToken || undefined)
          send({ type: 'connection_ack' })
        } else if (message.type === 'subscribe') {
          node.streams.push({
            id: message.id, query: message.payload.query, variables: message.payload.variables, active: true,
            push: data => send({ id: message.id, type: 'next', payload: { data } })
          })
        } else if (message.type === 'complete') {
          node.streams.filter(stream => stream.id === message.id).forEach(stream => { stream.active = false })
        }
      }
    })
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as { port: number }
  node.uri = `http://127.0.0.1:${port}/graphql`
  node.socketUri = `ws://127.0.0.1:${port}/graphql`
  return node
}

export type FakeNode = Awaited<ReturnType<typeof fakeNode>>

/** Waits for a condition on the node's log; fails the test when it never holds */
export async function until(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 5000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}
