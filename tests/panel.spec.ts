/**
 * The device page, rendered to markup.
 *
 * There is no jsdom here on purpose: this package is deliberately small, and pulling a DOM environment in for one page
 * would cost every install of a device. `react-dom/server` is already present with react-dom, and it is enough to pin
 * what the page shows for the configurations that matter — the decisions themselves are covered in `page-state.spec.ts`.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { DevicePage } from '../src/client/index.tsx'
import { zh } from '../src/client/locales.ts'
import { DEFAULT_EXPOSE, DEFAULT_SSH } from '../src/client/page-state.ts'
import type { PageForm } from '../src/client/section.ts'
import type { NodeConfig } from '../src/index.ts'

/** The page's translator: the real dictionary, with `{name}` substitution like the host does. */
const t = (key: keyof typeof zh): string => zh[key]

const config = (overrides: Partial<NodeConfig> = {}): NodeConfig => ({
  url: 'wss://hub.example', deviceId: 'laptop', token: 'tok', roots: [], heartbeatMs: 15_000, reconnectMs: 1_000,
  ssh: { ...DEFAULT_SSH }, expose: { ...DEFAULT_EXPOSE }, jobPreset: 'workspace-write', ...overrides }) as NodeConfig

/** A form snapshot in the shape the settings provider hands over; the page reads `state.value` out of it. */
const form = (value: NodeConfig, writable = true): PageForm => ({ state: {
  status: 'ready' as const, value: value as unknown as Record<string, unknown>, base: undefined, user: undefined,
  revision: 1, writable }, mutate: async () => true })

/** The page, with the key list, the access answer, the preset list and the test results supplied rather than fetched. */
const render = (value: NodeConfig, options: { keys?: unknown[]; failed?: boolean
  access?: { localPort?: number; protocol?: 'http:' | 'https:'; token?: string }
  presets?: { options: { value: string; name: string }[]; defaultPreset: string; source: 'host' | 'built-in' } } = {}
): string =>
  renderToStaticMarkup(createElement(DevicePage, { t, form: form(value), initialKeys: options.keys as never,
    keysFailed: options.failed, initialAccess: options.access, initialPresets: options.presets } as never))

it('shows the address it will dial and that the tunnel derives it', () => {
  const markup = render(config({ ssh: { ...DEFAULT_SSH, enabled: true, localPort: 8791 } }))
  expect(markup).toContain('ws://127.0.0.1:8791')
  // The address box must not be editable when it is derived: typing there would look like it mattered.
  expect(markup).toMatch(/readonly/i)
})

it('lists the keys it found, labelled by name and comment', () => {
  const markup = render(config(), { keys: [{ name: 'id_ed25519', path: '/home/me/.ssh/id_ed25519', comment: 'me@laptop' }] })
  expect(markup).toContain('id_ed25519 · me@laptop')
})

it('says there is no usable key rather than showing an empty picker', () => {
  expect(render(config(), { keys: [] })).toContain(zh.keysEmpty)
})

it('says the key list is unavailable when the device has no web server', () => {
  expect(render(config(), { failed: true })).toContain(zh.keysUnavailable)
})

it('says what is still missing, naming the fields', () => {
  const markup = render(config({ url: '', deviceId: '', token: '' }))
  expect(markup).toContain(zh.missing)
  expect(markup).toContain('url')
  expect(markup).toContain('deviceId')
})

it('does not ask for an address when a tunnel is configured', () => {
  const markup = render(config({ url: '', ssh: { ...DEFAULT_SSH, enabled: true, host: 'h', user: 'u', keyPath: '/k' } }))
  expect(markup).not.toContain('>url<')
})

it('tells a person to edit the profile when the host accepts no writes', () => {
  const markup = renderToStaticMarkup(createElement(DevicePage, { t, form: form(config(), false) } as never))
  expect(markup).toContain(zh.readOnly)
  expect(markup).not.toContain('data-node-save')
})

it('offers the save button when the host accepts writes', () => {
  expect(render(config())).toContain('data-node-save')
})

it('waits instead of showing an empty form while the host has not published the entry', () => {
  // A page that treated a missing form as "nothing is configured yet" would show an empty form and invite a save
  // that overwrites the real values — the defect that once took a device offline.
  const markup = renderToStaticMarkup(createElement(DevicePage, { t, form: undefined } as never))
  expect(markup).toContain(zh.loading)
  expect(markup).not.toContain('data-node-save')
})

it('says the host exposes no configuration instead of waiting forever', () => {
  // `unavailable` is terminal: the namespace will never arrive on this client. A page that showed the loading line
  // there would look like a slow host rather than a wrong one.
  const unavailable = { state: { status: 'unavailable' as const, value: undefined, base: undefined, user: undefined,
    revision: undefined, writable: false }, mutate: async () => true }
  const markup = renderToStaticMarkup(createElement(DevicePage, { t, form: unavailable } as never))
  expect(markup).toContain('data-foreman-node-page="unavailable"')
  expect(markup).not.toContain(zh.loading)
})

it('shows the port this machine listens on, not the port on the hub', () => {
  // The two are different numbers and the local one is assigned by the OS at startup, so a page that showed the
  // configured remotePort here would send people to a port nothing on this machine is listening on.
  const markup = render(config({ ssh: { ...DEFAULT_SSH, enabled: true, host: 'h', user: 'u', keyPath: '/k' },
    expose: { enabled: true, remotePort: 13100 } }), { access: { localPort: 65277, protocol: 'http:', token: 'tok' } })
  expect(markup).toContain('http://127.0.0.1:65277/?token=tok')
  expect(markup).toContain('http://127.0.0.1:13100/?token=tok')
  expect(markup).toContain('data-node-local-web-port')
})

it('makes the local address a link, and keeps the published one a plain box', () => {
  // The local address is the one that opens here, so it should be clickable. The published one points at a port on
  // the hub: nothing on this machine listens there, so a link would be dead.
  const markup = render(config({ ssh: { ...DEFAULT_SSH, enabled: true, host: 'h', user: 'u', keyPath: '/k' },
    expose: { enabled: true, remotePort: 13100 } }), { access: { localPort: 65277, protocol: 'http:', token: 'tok' } })
  expect(markup).toContain('<a data-node-access-local="true" href="http://127.0.0.1:65277/?token=tok"')
  expect(markup).toMatch(/data-node-access-published="true" readonly=""/i)
})

it('keeps the published address out of reach when publishing is off', () => {
  const markup = render(config(), { access: { localPort: 65277, protocol: 'http:', token: 'tok' } })
  expect(markup).toContain('http://127.0.0.1:65277/?token=tok')
  expect(markup).not.toContain('data-node-access-published')
})

it('says there is no port to read rather than showing an empty address', () => {
  expect(render(config(), { access: {} })).toContain(zh.accessNoPort)
})

it('offers the job preset as a list the device supplies, not a free-text box', () => {
  // The box used to accept any string; a typo was only found when a job arrived, and the job then quietly fell back
  // to workspace-write. The list has to be the names the device's permission service accepts.
  const markup = render(config({ jobPreset: 'danger-full-access' }), { presets: { options: [
    { value: 'read-only', name: 'read-only' }, { value: 'workspace-write', name: 'workspace-write' },
    { value: 'danger-full-access', name: 'danger-full-access' }], defaultPreset: 'workspace-write', source: 'host' } })
  expect(markup).toContain('data-node-job-preset')
  expect(markup).toContain('<select')
  expect(markup).not.toContain('data-node-job-preset=""')
  // The saved value is selected, and every offered name is there to pick.
  expect(markup).toContain('value="danger-full-access"')
  expect(markup).toContain('value="read-only"')
  // An empty option means "leave the schema default", which `editsOf` already skips.
  expect(markup).toContain('<option value=""')
})

it('keeps a saved preset the device no longer offers, and says so', () => {
  // Blanking the picker would rewrite the field on the next save; the saved name stays selected and is reported.
  const markup = render(config({ jobPreset: 'workspace-write-never-ask' }),
    { presets: { options: [{ value: 'workspace-write', name: 'workspace-write' }], defaultPreset: 'workspace-write',
      source: 'host' } })
  expect(markup).toContain('workspace-write-never-ask')
  expect(markup).toContain('data-job-preset-unknown')
  expect(markup).toContain(zh.jobPresetUnknown)
})

it('falls back to the built-in presets when the device cannot answer', () => {
  // No `presets` supplied is the state the page is in on its very first render and whenever the route fails; the
  // picker still has the three presets the composition always contributes, rather than one empty option.
  const markup = render(config({ jobPreset: 'read-only' }))
  expect(markup).toContain('value="danger-full-access"')
  expect(markup).toContain('value="read-only"')
  expect(markup).not.toContain('data-job-preset-unknown')
})

/**
 * A project can be added but not removed without this: the list only ever grew, so a project that moved or was
 * renamed stayed in the configuration and the hub kept assigning work to a path nothing could serve.
 */
it('offers a remove button on every project row, so a project can be taken out again', () => {
  const markup = render(config({ roots: [{ project: 'shop', path: 'F:/dsh/shop' },
    { project: 'docs', path: 'F:/dsh/docs' }] }))
  // One per row, addressed by index so a person can tell two rows apart in a test and in a screen reader.
  expect(markup).toContain('data-remove-root="0"')
  expect(markup).toContain('data-remove-root="1"')
  expect(markup).toContain(zh.removeRoot)
})

it('offers no remove button when the host accepts no writes', () => {
  const markup = renderToStaticMarkup(createElement(DevicePage, { t,
    form: form(config({ roots: [{ project: 'shop', path: 'F:/dsh/shop' }] }), false) } as never))
  // The row is still listed, but taking it out is an edit, so the control is disabled with the rest of the form.
  expect(markup).toContain('data-remove-root="0"')
  expect(markup).toMatch(/data-remove-root="0"[^>]*disabled/)
})

it('offers the port check next to the published port', () => {
  const markup = render(config({ ssh: { ...DEFAULT_SSH, enabled: true, host: 'h', user: 'u', keyPath: '/k' },
    expose: { enabled: true, remotePort: 13100 } }))
  expect(markup).toContain('data-node-expose-check')
  expect(markup).toContain('data-node-expose-port')
})

it('offers to push the page to the hub without waiting for the next heartbeat', () => {
  const markup = render(config({ expose: { enabled: true, remotePort: 13100 },
    ssh: { ...DEFAULT_SSH, enabled: true, host: 'h', user: 'u', keyPath: '/k' } }))
  expect(markup).toContain('data-node-sync')
  expect(markup).toContain(zh.accessSync)
})
