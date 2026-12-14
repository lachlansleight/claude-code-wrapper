import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  api,
  explain,
  fetchConfig,
  setTokenSource,
  type Bus,
  type Client,
  type Device,
  type PresetList,
  type ServerConfig,
} from './api'
import { BusesPage, DevicesPage, PairPage } from './Accounts'
import { BusPage, lastOpenedBus } from './BusPage'
import { DevicePage, targetFromClient, targetFromDevice } from './DevicePage'
import { FaceEditorPage } from './FaceEditor'
import { Home } from './home/Home'
import { navigate, useLocation, usePoll } from './hooks'
import {
  rememberDestination,
  signInWithToken,
  takeDestination,
  watchSession,
  type FirebaseSignIn,
  type Session,
} from './session'
import { Btn, Empty, Field, Form, Header, Input, Loading, Notice, Page, Panel, Tab, TextLink, useAction } from './ui'

/**
 * A sign-in failure that is the Firebase project's setup rather than anything
 * the person did, in words that say what to change. Null for the rest.
 */
function setupProblem(err: unknown, method: 'Google' | 'Email link'): string | null {
  const code = (err as { code?: unknown } | null)?.code
  if (code === 'auth/operation-not-allowed') {
    const where = method === 'Google' ? 'Google' : 'Email/Password, with Email link turned on'
    return `${method} sign-in isn't turned on for this bridge. Whoever runs it needs to enable it in the Firebase console: Authentication ▸ Sign-in method ▸ ${where}.`
  }
  if (code === 'auth/unauthorized-domain' || code === 'auth/unauthorized-continue-uri') {
    return `Firebase doesn't allow sign-in from ${location.hostname}. Whoever runs this bridge needs to add it in the Firebase console: Authentication ▸ Settings ▸ Authorised domains.`
  }
  return null
}

/** The page before anyone is signed in: the name, and one way in. */
function Welcome(props: { children: ReactNode }): JSX.Element {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[26rem] flex-col justify-center gap-4 px-4 py-10">
      <h1 className="m-0 text-2xl font-semibold">Sultana</h1>
      {props.children}
    </main>
  )
}

function SignIn(props: {
  config: ServerConfig
  firebase: FirebaseSignIn | null
  onSession: (session: Session | null) => void
}): JSX.Element {
  const { config } = props
  const [value, setValue] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const action = useAction()
  const [failed, setFailed] = useState<string | null>(null)

  const withToken = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    setFailed(null)
    const session = await signInWithToken(value, () => props.onSession(null))
    if (session) props.onSession(session)
    else setFailed("The bridge didn't accept that token.")
  }

  const firebase = props.firebase
  if (config.auth === 'firebase' && firebase) {
    const byEmail = async (e: FormEvent): Promise<void> => {
      e.preventDefault()
      setFailed(null)
      try {
        await firebase.emailLink(value.trim())
        setSentTo(value.trim())
      } catch (err) {
        setFailed(setupProblem(err, 'Email link') ?? "Couldn't send the link. Check the address and try again.")
      }
    }
    const google = async (): Promise<void> => {
      setFailed(null)
      rememberDestination()
      try {
        await firebase.google()
      } catch (err) {
        setFailed(setupProblem(err, 'Google') ?? 'Sign-in with Google was cancelled or failed.')
      }
    }
    return (
      <Welcome>
        <p className="m-0 text-sm text-face-muted">Sign in to manage your buses, robots, other devices and their faces.</p>
        <div>
          <Btn tone="accent" onClick={() => void google()}>
            Continue with Google
          </Btn>
        </div>
        <p className="m-0 text-xs uppercase tracking-wide text-face-muted">or</p>
        {sentTo ? (
          <Notice tone="ok">A sign-in link is on its way to {sentTo}. Open it in this browser.</Notice>
        ) : (
          <Form onSubmit={(e) => void byEmail(e)}>
            <Field label="Email address">
              <Input type="email" required value={value} autoComplete="email" onChange={(e) => setValue(e.target.value)} />
            </Field>
            <div>
              <Btn type="submit">Email me a sign-in link</Btn>
            </div>
          </Form>
        )}
        {failed && <Notice>{failed}</Notice>}
      </Welcome>
    )
  }

  return (
    <Welcome>
      <p className="m-0 text-sm text-face-muted">
        {config.mode === 'local'
          ? 'Open this page from the Sultana app (Open Dashboard), or paste your bridge token.'
          : 'Paste your sign-in token for this bridge.'}
      </p>
      <Form onSubmit={(e) => void withToken(e)}>
        <Field label={config.mode === 'local' ? 'Bridge token' : 'Token'}>
          <Input type="password" value={value} autoComplete="off" onChange={(e) => setValue(e.target.value)} />
        </Field>
        <div>
          <Btn type="submit" tone="accent" disabled={action.busy || !value.trim()}>
            Sign in
          </Btn>
        </div>
      </Form>
      {failed && <Notice>{failed}</Notice>}
    </Welcome>
  )
}

/** Something that used to be there. */
function Gone(props: { children: ReactNode }): JSX.Element {
  return (
    <Page>
      <Panel>
        <Empty>{props.children}</Empty>
      </Panel>
    </Page>
  )
}

/** A local bridge: one bus, and whatever is connected to it. */
function LocalSite(props: { path: string }): JSX.Element {
  const buses = usePoll(async () => (await api<{ buses: Bus[] }>('GET', '/api/buses')).buses, 60_000, [])
  const clients = usePoll(async () => (await api<{ clients: Client[] }>('GET', '/api/clients')).clients, 4000, [])
  const bus = buses.data?.[0]
  if (buses.error) {
    return (
      <Page>
        <Notice>{explain(buses.error)}</Notice>
      </Page>
    )
  }
  if (!bus) return <Loading />

  const { path } = props
  if (path === '/') return <Home bus={bus} hosted={false} />

  const match = /^\/device\/([^/]+)$/.exec(path)
  if (match) {
    const client = clients.data?.find((c) => c.client_id === decodeURIComponent(match[1]!))
    if (!client) {
      return (
        <Gone>
          {clients.data ? "That robot isn't connected any more. " : 'Loading… '}
          <TextLink to="/bridge">Back to this bridge</TextLink>
        </Gone>
      )
    }
    return (
      <Page>
        <DevicePage target={targetFromClient(client)} buses={[bus]} presets={null} hosted={false} onChanged={clients.refresh} />
      </Page>
    )
  }
  return (
    <Page wide>
      <BusPage bus={bus} hosted={false} devices={[]} onChanged={buses.refresh} />
    </Page>
  )
}

/** A hosted bridge: an account's buses, devices and face presets. */
function HostedSite(props: { path: string; query: URLSearchParams }): JSX.Element {
  const buses = usePoll(async () => (await api<{ buses: Bus[] }>('GET', '/api/buses')).buses, 15_000, [])
  const devices = usePoll(async () => (await api<{ devices: Device[] }>('GET', '/api/devices')).devices, 4000, [])
  const presets = usePoll(() => api<PresetList>('GET', '/api/presets'), 15_000, [])
  const refresh = async (): Promise<void> => {
    await Promise.all([buses.refresh(), devices.refresh(), presets.refresh()])
  }

  const error = buses.error ?? devices.error
  if (error && !buses.data) {
    return (
      <Page>
        <Notice>{explain(error)}</Notice>
      </Page>
    )
  }
  if (!buses.data || !devices.data) return <Loading />

  const { path } = props
  if (path === '/') {
    // The bus last opened in this browser, or else the first.
    const last = lastOpenedBus()
    return <Home bus={buses.data.find((b) => b.id === last) ?? buses.data[0] ?? null} hosted />
  }
  if (path === '/pair') {
    return (
      <Page>
        <PairPage code={props.query.get('code') ?? ''} buses={buses.data} onChanged={refresh} />
      </Page>
    )
  }
  if (path === '/devices') {
    return (
      <Page>
        <DevicesPage buses={buses.data} devices={devices.data} presets={presets.data ?? null} onChanged={refresh} />
      </Page>
    )
  }
  if (path === '/face' || path.startsWith('/face/')) {
    return (
      <FaceEditorPage
        sub={path.slice('/face/'.length)}
        presets={presets.data ?? null}
        error={presets.error}
        devices={devices.data}
        buses={buses.data}
        onChanged={refresh}
      />
    )
  }

  const busMatch = /^\/bus\/([^/]+)$/.exec(path)
  if (busMatch) {
    const bus = buses.data.find((b) => b.id === decodeURIComponent(busMatch[1]!))
    if (bus) {
      return (
        <Page wide>
          <BusPage bus={bus} hosted devices={devices.data} onChanged={refresh} />
        </Page>
      )
    }
  }
  const deviceMatch = /^\/device\/([^/]+)$/.exec(path)
  if (deviceMatch) {
    const device = devices.data.find((d) => d.id === decodeURIComponent(deviceMatch[1]!))
    if (device) {
      return (
        <Page>
          <DevicePage
            target={targetFromDevice(device)}
            buses={buses.data}
            presets={presets.data ?? null}
            hosted
            onChanged={refresh}
          />
        </Page>
      )
    }
  }
  if (busMatch || deviceMatch) {
    return (
      <Gone>
        That isn't in this account any more. <TextLink to="/buses">Back to your buses</TextLink>
      </Gone>
    )
  }
  return (
    <Page>
      <BusesPage buses={buses.data} devices={devices.data} onChanged={refresh} />
    </Page>
  )
}

export function App(): JSX.Element {
  const [config, setConfig] = useState<ServerConfig | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // undefined while we find out; null when nobody is signed in.
  const [session, setSessionState] = useState<Session | null | undefined>(undefined)
  const [firebase, setFirebase] = useState<FirebaseSignIn | null>(null)
  const { path, query } = useLocation()

  // The credential has to be in place before the signed-in pages first
  // render, since they start asking the bridge for things straight away.
  const setSession = (next: Session | null): void => {
    setTokenSource(next ? next.token : async () => null)
    setSessionState(next)
  }

  useEffect(() => {
    void (async () => {
      try {
        const loaded = await fetchConfig()
        setConfig(loaded)
        setFirebase(await watchSession(loaded, setSession))
      } catch (err) {
        setFailed(err instanceof Error && err.message.includes('Firebase') ? err.message : explain(err))
      }
    })()
  }, [])

  useEffect(() => {
    // Signing in on the way to somewhere (a pairing link) carries on there.
    if (session) {
      const to = takeDestination()
      if (to && to !== '/') navigate(to)
    }
  }, [session])

  if (failed) {
    return (
      <Welcome>
        <Notice>{failed}</Notice>
      </Welcome>
    )
  }
  if (!config || session === undefined) return <Loading />
  if (!session) {
    return <SignIn config={config} firebase={firebase} onSession={setSession} />
  }

  const hosted = config.mode === 'hosted'
  const under = (...prefixes: string[]): boolean => prefixes.some((p) => path === p || path.startsWith(`${p}/`))
  return (
    <Header
      tabs={
        hosted ? (
          <>
            <Tab to="/buses" current={under('/buses', '/bus')}>
              Buses
            </Tab>
            <Tab to="/devices" current={under('/devices', '/device', '/pair')}>
              Devices
            </Tab>
            <Tab to="/face" current={under('/face')}>
              Face Editor
            </Tab>
          </>
        ) : (
          <Tab to="/bridge" current={under('/bridge', '/device')}>
            This bridge
          </Tab>
        )
      }
      right={
        <>
          {session.label && <span className="max-w-[16rem] truncate">{session.label}</span>}
          <Btn small tone="quiet" onClick={() => void session.signOut()}>
            Sign out
          </Btn>
        </>
      }
    >
      {hosted ? <HostedSite path={path} query={query} /> : <LocalSite path={path} />}
      {path !== '/' && <footer className="px-4 pb-6 text-center text-xs text-face-muted">Bridge {config.version}</footer>}
    </Header>
  )
}
