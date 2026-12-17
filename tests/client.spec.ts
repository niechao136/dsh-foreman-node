import { expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { NodeClient, type SocketLike } from '../src/client.ts'
import { pageAccess, type Expose, type NodeConfig } from '../src/index.ts'
import { parseFrame } from '../src/protocol.ts'
import { DEFAULT_EXPOSE, DEFAULT_SSH } from '../src/client/page-state.ts'

const config = (overrides: Partial<NodeConfig> = {}): NodeConfig =>
  ({ url: '', deviceId: '', token: '', roots: [], heartbeatMs: 15_000, reconnectMs: 1_000, ssh: { ...DEFAULT_SSH },
    expose: { ...DEFAULT_EXPOSE }, jobPreset: 'workspace-write', ...overrides })

/** A socket that records what the client asked it to send; the test drives open and message by hand. */
function fakeSocket() {
  const sent: string[] = []
  const handlers = new Map<string, (event?: unknown) => void>()
  const socket: SocketLike = {
    readyState: 0,
    send: (data: string) => { sent.push(data) },
    close: () => {},
    addEventListener: ((type: string, listener: (event?: unknown) => void) => {
      handlers.set(type, listener)
    }) as SocketLike['addEventListener'],
  }
  return {
    socket,
    sent,
    open: () => { socket.readyState = 1; handlers.get('open')?.() },
    frames: () => sent.map(text => parseFrame(text)),
  }
}

const base = {
  url: 'ws://hub.example',
  deviceId: 'laptop',
  token: 'tok',
  version: '0.8.0',
  roots: () => [],
  running: () => [] as string[],
  onFrame: () => {},
}

it('reports the published page on the hello and on every heartbeat', () => {
  vi.useFakeTimers()
  const wire = fakeSocket()
  const page = vi.fn(() => ({ state: 'connected' as const, port: 13100, token: 'ab_-12' }))
  const client = new NodeClient({ ...base, connect: () => wire.socket, page, heartbeatMs: 15_000 })
  client.start()
  wire.open()
  expect(wire.frames()[0]).toMatchObject({ type: 'hello', page: { state: 'connected', port: 13100, token: 'ab_-12' } })
  vi.advanceTimersByTime(15_000)
  expect(wire.frames().find(frame => frame.type === 'heartbeat')).toMatchObject({ page: { state: 'connected', port: 13100, token: 'ab_-12' } })
  // Asked again every time, never a snapshot taken at connect: a restart or a dropped tunnel reaches the hub at once.
  expect(page.mock.calls.length).toBeGreaterThanOrEqual(2)
  client.stop()
  vi.useRealTimers()
})

it('says nothing about a page when the device has none to report', () => {
  const wire = fakeSocket()
  const client = new NodeClient({ ...base, connect: () => wire.socket })
  client.start()
  wire.open()
  expect(wire.frames()[0]).not.toHaveProperty('page')
  client.stop()
})

/** Just enough of a context for `accessOf`: a web port and a connection service that hands out a token. */
const fakeCtx = (answer: { port?: number; token?: string } = {}) => ({
  get: (name: string) => {
    if (name === 'webServer') return answer.port === undefined ? undefined : { port: answer.port }
    if (name === 'connection') return { authenticatedUrl: () => answer.token === undefined ? '' : `http://127.0.0.1:${String(answer.port)}/?token=${answer.token}` }
    return undefined
  },
}) as unknown as Context

const exposeConfig = (enabled: boolean, remotePort = 13100) => config({ expose: { enabled, remotePort } })

it('reports no page at all when publishing is switched off', () => {
  expect(pageAccess(exposeConfig(false), undefined, fakeCtx())).toEqual({ state: 'off' })
})

it('reports the hub port and this process token, and never invents either', () => {
  const fakeExpose = { state: () => 'connected' } as unknown as Expose
  expect(pageAccess(exposeConfig(true), fakeExpose, fakeCtx({ port: 65277, token: 'ab_-12' })))
    .toEqual({ state: 'connected', port: 13100, token: 'ab_-12' })
  // Headless or still starting: the port is known, the token is not, and the state is whatever the tunnel says.
  expect(pageAccess(exposeConfig(true), undefined, fakeCtx({ port: 65277 }))).toEqual({ state: 'connecting', port: 13100 })
  expect(pageAccess(exposeConfig(true), { state: () => 'failed' } as unknown as Expose, fakeCtx({ port: 65277 })))
    .toEqual({ state: 'failed', port: 13100 })
})

it('sends a heartbeat on demand when the socket is open, and does nothing when it is not', () => {
  const wire = fakeSocket()
  const client = new NodeClient({ ...base, connect: () => wire.socket, page: () => ({ state: 'connected', port: 13100, token: 'newtoken' }) })
  // Closed: the request is dropped, not queued — a hello on the next open carries the same facts.
  expect(client.syncNow()).toBe(false)
  expect(wire.sent).toHaveLength(0)
  client.start()
  wire.open()
  const afterOpen = wire.sent.length
  expect(client.syncNow()).toBe(true)
  expect(wire.sent.length).toBe(afterOpen + 1)
  expect(wire.frames().at(-1)).toMatchObject({ type: 'heartbeat', page: { state: 'connected', port: 13100, token: 'newtoken' } })
  client.stop()
})
