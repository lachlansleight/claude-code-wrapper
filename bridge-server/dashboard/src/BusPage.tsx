import { api, onBus, type Bus, type Client, type Device } from './api'
import { navigate, useFeed, usePoll, type FeedEntry } from './hooks'
import { clientName, clock, Confirm, Copyable, Dot, Empty, Link, looksLikeRobot, Panel, Renamable } from './ui'

function text(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** One feed frame as a short label and a line of detail. */
function describe(message: Record<string, unknown>): { label: string; detail: string; tone: string } {
  const type = text(message.type)
  if (type === 'agent_event') {
    const event = (message.event ?? {}) as Record<string, unknown>
    const kind = text(event.kind)
    const activity = (event.activity ?? {}) as Record<string, unknown>
    let detail = ''
    if (kind.startsWith('activity.')) detail = [text(activity.tool), text(activity.summary)].filter(Boolean).join(': ')
    else if (kind === 'turn.started') detail = text(event.prompt)
    else if (kind === 'turn.ended') detail = [text(event.cause), text(event.error)].filter(Boolean).join(', ')
    else if (kind === 'permission.requested') detail = text(event.description)
    else if (kind === 'permission.resolved') detail = text(event.decision)
    else if (kind === 'session.started' || kind === 'session.ended') detail = text(event.cause)
    else detail = text(event.text)
    const tone = kind.startsWith('permission.')
      ? 'warn'
      : kind === 'activity.failed' || text(event.cause) === 'error'
        ? 'bad'
        : kind.startsWith('turn.')
          ? 'strong'
          : ''
    return { label: kind, detail, tone }
  }
  if (type === 'raw_hook') {
    const size = typeof message.truncated_bytes === 'number' ? ` (${message.truncated_bytes} bytes, left out)` : ''
    return { label: 'raw hook', detail: `${text(message.hook_type)}${size}`, tone: 'quiet' }
  }
  const { type: _type, by: _by, ts: _ts, ...rest } = message
  return { label: type || 'message', detail: Object.keys(rest).length ? JSON.stringify(rest) : '', tone: 'command' }
}

function FeedRow(props: { entry: FeedEntry; deviceName: (id: string) => string | null }): JSX.Element {
  const { message } = props.entry
  const { label, detail, tone } = describe(message)
  const from = typeof message.device_id === 'string' ? props.deviceName(message.device_id) : null
  const agent = text(message.agent)
  return (
    <li className={`feed-row ${tone}`}>
      <time>{clock(props.entry.at)}</time>
      <span className="feed-kind">{label}</span>
      <span className="feed-detail">{detail}</span>
      <span className="feed-from">{[agent, from].filter(Boolean).join(' · ')}</span>
    </li>
  )
}

/**
 * One bus: what is happening on it right now and what is connected. On a
 * local bridge this is the whole dashboard.
 */
export function BusPage(props: {
  bus: Bus
  hosted: boolean
  devices: Device[]
  onChanged: () => Promise<void>
}): JSX.Element {
  const { bus, hosted, devices } = props
  const feed = useFeed(bus.id)
  const clients = usePoll(
    async () => (await api<{ clients: Client[] }>('GET', onBus('/api/clients', bus.id))).clients,
    4000,
    [bus.id],
  )
  const deviceName = (id: string): string | null => devices.find((d) => d.id === id)?.name ?? null

  // This page's own feed connection isn't worth listing.
  const connected = (clients.data ?? []).filter((c) => c.device_id || !/Mozilla/.test(c.user_agent))

  return (
    <>
      <header className="page-head">
        <div>
          {hosted && (
            <Link to="/" className="back">
              Buses
            </Link>
          )}
          <h1>
            {hosted ? (
              <Renamable
                name={bus.name}
                onRename={async (name) => {
                  await api('PATCH', `/api/buses/${encodeURIComponent(bus.id)}`, { name })
                  await props.onChanged()
                }}
              />
            ) : (
              bus.name
            )}
          </h1>
          {hosted && (
            <p className="sub">
              Bus ID <Copyable text={bus.id} />
            </p>
          )}
        </div>
        {hosted && (
          <Confirm
            label="Delete bus"
            question="Anything following this bus will stop getting events."
            onConfirm={async () => {
              await api('DELETE', `/api/buses/${encodeURIComponent(bus.id)}`)
              await props.onChanged()
              navigate('/')
            }}
          />
        )}
      </header>

      <div className="columns">
        <Panel
          title="Events"
          aside={<Dot on={feed.status === 'live'} label={feed.status === 'live' ? 'Live' : 'Reconnecting'} />}
        >
          {feed.entries.length === 0 ? (
            <Empty>
              Nothing yet. Events appear here as an agent works: start a turn in Claude Code on a machine that
              publishes to this bus.
            </Empty>
          ) : (
            <ol className="feed">
              {feed.entries.map((entry) => (
                <FeedRow key={entry.id} entry={entry} deviceName={deviceName} />
              ))}
            </ol>
          )}
        </Panel>

        <div className="stack">
          <Panel title="Connected">
            {connected.length === 0 ? (
              <Empty>Nothing is following this bus right now.</Empty>
            ) : (
              <ul className="rows">
                {connected.map((c) => {
                  const device = devices.find((d) => d.id === c.device_id)
                  const name = device?.name ?? clientName(c)
                  const target = device?.id ?? c.client_id
                  const robot = device ? device.kind === 'robot' : looksLikeRobot(c)
                  return (
                    <li key={c.client_id}>
                      {device || robot ? <Link to={`/device/${encodeURIComponent(target)}`}>{name}</Link> : name}
                      <span className="muted">{robot ? 'Robot' : c.address}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </Panel>

          <Panel title="Active sessions">
            {feed.sessions.length === 0 ? (
              <Empty>No agent session has been heard from in the last ten minutes.</Empty>
            ) : (
              <ul className="rows">
                {feed.sessions.map((s) => (
                  <li key={s}>
                    <code>{s}</code>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </>
  )
}
