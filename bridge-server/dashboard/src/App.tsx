import { useEffect, useState, type FormEvent } from 'react'
import { api, explain, fetchConfig, setTokenSource, type Bus, type Client, type Device, type ServerConfig } from './api'
import { BusesPage, DevicesPage, PairPage } from './Accounts'
import { BusPage } from './BusPage'
import { DevicePage, targetFromClient, targetFromDevice } from './DevicePage'
import { navigate, useLocation, usePoll } from './hooks'
import {
  rememberDestination,
  signInWithToken,
  takeDestination,
  watchSession,
  type FirebaseSignIn,
  type Session,
} from './session'
import { Empty, Link, Notice, Panel, useAction } from './ui'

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
      <main className="signin">
        <h1>Sultana bridge</h1>
        <p>Sign in to manage your buses, robots and other devices.</p>
        <button type="button" onClick={() => void google()}>
          Continue with Google
        </button>
        <p className="or">or</p>
        {sentTo ? (
          <Notice tone="ok">A sign-in link is on its way to {sentTo}. Open it in this browser.</Notice>
        ) : (
          <form className="form" onSubmit={(e) => void byEmail(e)}>
            <label>
              Email address
              <input type="email" required value={value} autoComplete="email" onChange={(e) => setValue(e.target.value)} />
            </label>
            <div>
              <button type="submit" className="secondary">
                Email me a sign-in link
              </button>
            </div>
          </form>
        )}
        {failed && <Notice>{failed}</Notice>}
      </main>
    )
  }

  return (
    <main className="signin">
      <h1>Sultana bridge</h1>
      <p>
        {config.mode === 'local'
          ? 'Open this page from the Sultana app (Open Dashboard), or paste your bridge token.'
          : 'Paste your sign-in token for this bridge.'}
      </p>
      <form className="form" onSubmit={(e) => void withToken(e)}>
        <label>
          {config.mode === 'local' ? 'Bridge token' : 'Token'}
          <input type="password" value={value} autoComplete="off" onChange={(e) => setValue(e.target.value)} />
        </label>
        <div>
          <button type="submit" disabled={action.busy || !value.trim()}>
            Sign in
          </button>
        </div>
      </form>
      {failed && <Notice>{failed}</Notice>}
    </main>
  )
}

/** A local bridge: one bus, and whatever is connected to it. */
function LocalDashboard(props: { path: string }): JSX.Element {
  const buses = usePoll(async () => (await api<{ buses: Bus[] }>('GET', '/api/buses')).buses, 60_000, [])
  const clients = usePoll(async () => (await api<{ clients: Client[] }>('GET', '/api/clients')).clients, 4000, [])
  const bus = buses.data?.[0]
  if (buses.error) return <Notice>{explain(buses.error)}</Notice>
  if (!bus) return <p className="loading">Loading…</p>

  const match = /^\/device\/([^/]+)$/.exec(props.path)
  if (match) {
    const client = clients.data?.find((c) => c.client_id === decodeURIComponent(match[1]!))
    if (!client) {
      return (
        <Panel>
          <Empty>
            {clients.data ? "That robot isn't connected any more. " : 'Loading… '}
            <Link to="/">Back to this bridge</Link>
          </Empty>
        </Panel>
      )
    }
    return <DevicePage target={targetFromClient(client)} buses={[bus]} hosted={false} onChanged={clients.refresh} />
  }
  return <BusPage bus={bus} hosted={false} devices={[]} onChanged={buses.refresh} />
}

/** A hosted bridge: an account's buses and devices. */
function HostedDashboard(props: { path: string; query: URLSearchParams }): JSX.Element {
  const buses = usePoll(async () => (await api<{ buses: Bus[] }>('GET', '/api/buses')).buses, 15_000, [])
  const devices = usePoll(async () => (await api<{ devices: Device[] }>('GET', '/api/devices')).devices, 4000, [])
  const refresh = async (): Promise<void> => {
    await Promise.all([buses.refresh(), devices.refresh()])
  }

  const error = buses.error ?? devices.error
  if (error && !buses.data) return <Notice>{explain(error)}</Notice>
  if (!buses.data || !devices.data) return <p className="loading">Loading…</p>

  const { path } = props
  if (path === '/pair') {
    return <PairPage code={props.query.get('code') ?? ''} buses={buses.data} onChanged={refresh} />
  }
  if (path === '/devices') return <DevicesPage buses={buses.data} devices={devices.data} onChanged={refresh} />

  const busMatch = /^\/bus\/([^/]+)$/.exec(path)
  if (busMatch) {
    const bus = buses.data.find((b) => b.id === decodeURIComponent(busMatch[1]!))
    if (bus) return <BusPage bus={bus} hosted devices={devices.data} onChanged={refresh} />
  }
  const deviceMatch = /^\/device\/([^/]+)$/.exec(path)
  if (deviceMatch) {
    const device = devices.data.find((d) => d.id === decodeURIComponent(deviceMatch[1]!))
    if (device) return <DevicePage target={targetFromDevice(device)} buses={buses.data} hosted onChanged={refresh} />
  }
  if (busMatch || deviceMatch) {
    return (
      <Panel>
        <Empty>
          That isn't in this account any more. <Link to="/">Back to your buses</Link>
        </Empty>
      </Panel>
    )
  }
  return <BusesPage buses={buses.data} devices={devices.data} onChanged={refresh} />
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
      <main className="signin">
        <h1>Sultana bridge</h1>
        <Notice>{failed}</Notice>
      </main>
    )
  }
  if (!config || session === undefined) return <p className="loading">Loading…</p>
  if (!session) {
    return <SignIn config={config} firebase={firebase} onSession={setSession} />
  }

  const hosted = config.mode === 'hosted'
  return (
    <>
      <nav className="top">
        <Link to="/" className="brand">
          Sultana
        </Link>
        {hosted ? (
          <>
            <Link to="/" className={path === '/' || path.startsWith('/bus/') ? 'current' : ''}>
              Buses
            </Link>
            <Link to="/devices" className={path === '/devices' || path.startsWith('/device/') ? 'current' : ''}>
              Devices
            </Link>
          </>
        ) : (
          <span className="muted">This bridge</span>
        )}
        <span className="grow" />
        {session.label && <span className="muted who">{session.label}</span>}
        <button type="button" className="small quiet" onClick={() => void session.signOut()}>
          Sign out
        </button>
      </nav>
      <main className="page">
        {hosted ? <HostedDashboard path={path} query={query} /> : <LocalDashboard path={path} />}
      </main>
      <footer className="foot">Bridge {config.version}</footer>
    </>
  )
}
