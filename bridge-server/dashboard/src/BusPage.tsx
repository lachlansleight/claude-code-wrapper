import { useEffect, useState } from 'react'
import { api, onBus, type Bus, type Client, type Device } from './api'
import { BusTools } from './BusTools'
import { navigate, useFeed, usePoll, type FeedEntry } from './hooks'
import {
  Btn,
  clientName,
  clock,
  Code,
  Confirm,
  Copyable,
  Dot,
  Empty,
  looksLikeRobot,
  PageHead,
  Panel,
  Renamable,
  RowItem,
  Rows,
  TextLink,
} from './ui'

const LAST_BUS_KEY = 'sultana.lastBus'

/** The bus last opened in this browser: the one the home page's robot watches. */
export function lastOpenedBus(): string | null {
  try {
    return localStorage.getItem(LAST_BUS_KEY)
  } catch {
    return null
  }
}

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

const FEED_TONES: Record<string, string> = {
  warn: 'text-face-warn',
  bad: 'text-face-bad',
  strong: 'font-semibold text-face-text',
  quiet: 'text-face-muted',
  command: 'text-face-accent',
}

function FeedRow(props: { entry: FeedEntry; deviceName: (id: string) => string | null }): JSX.Element {
  const { message } = props.entry
  const { label, detail, tone } = describe(message)
  const from = typeof message.device_id === 'string' ? props.deviceName(message.device_id) : null
  const agent = text(message.agent)
  return (
    <li className="grid grid-cols-[4.75rem_11rem_1fr_auto] items-baseline gap-3 py-1 font-mono text-[0.76rem] leading-snug">
      <time className="text-face-muted">{clock(props.entry.at)}</time>
      <span className={FEED_TONES[tone] ?? ''}>{label}</span>
      <span className="min-w-0 truncate text-face-muted" title={detail}>
        {detail}
      </span>
      <span className="text-right text-face-muted">{[agent, from].filter(Boolean).join(' · ')}</span>
    </li>
  )
}

/**
 * One bus: what is happening on it right now, what is connected, and the
 * means to drive it by hand. On a local bridge this is the bridge's page.
 */
export function BusPage(props: {
  bus: Bus
  hosted: boolean
  devices: Device[]
  onChanged: () => Promise<void>
}): JSX.Element {
  const { bus, hosted, devices } = props
  const feed = useFeed(bus.id)
  const [tools, setTools] = useState(false)
  const clients = usePoll(
    async () => (await api<{ clients: Client[] }>('GET', onBus('/api/clients', bus.id))).clients,
    4000,
    [bus.id],
  )
  const deviceName = (id: string): string | null => devices.find((d) => d.id === id)?.name ?? null

  // The home page's robot watches whichever bus was opened last.
  useEffect(() => {
    try {
      localStorage.setItem(LAST_BUS_KEY, bus.id)
    } catch {
      // No storage: the home page falls back to the first bus.
    }
  }, [bus.id])

  // This page's own feed connection isn't worth listing.
  const connected = (clients.data ?? []).filter((c) => c.device_id || !/Mozilla/.test(c.user_agent))

  return (
    <>
      <PageHead
        back={hosted ? { to: '/buses', label: 'Buses' } : undefined}
        title={
          hosted ? (
            <Renamable
              name={bus.name}
              onRename={async (name) => {
                await api('PATCH', `/api/buses/${encodeURIComponent(bus.id)}`, { name })
                await props.onChanged()
              }}
            />
          ) : (
            'This bridge'
          )
        }
        sub={
          hosted ? (
            <>
              Bus ID <Copyable text={bus.id} />
            </>
          ) : (
            'Everything the agents on this machine publish, and whatever is connected to see it.'
          )
        }
        aside={
          hosted ? (
            <Confirm
              label="Delete bus"
              question="Anything following this bus will stop getting events."
              onConfirm={async () => {
                await api('DELETE', `/api/buses/${encodeURIComponent(bus.id)}`)
                await props.onChanged()
                navigate('/buses')
              }}
            />
          ) : undefined
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel
          title="Events"
          aside={<Dot on={feed.status === 'live'} label={feed.status === 'live' ? 'Live' : 'Reconnecting'} />}
        >
          {feed.entries.length === 0 ? (
            <Empty>
              Nothing yet. Events appear here as an agent works: start a turn in Claude Code on a machine that
              publishes to this bus, or play a pretend agent from the right.
            </Empty>
          ) : (
            <ol className="m-0 max-h-[70vh] list-none divide-y divide-face-border/50 overflow-y-auto p-0">
              {feed.entries.map((entry) => (
                <FeedRow key={entry.id} entry={entry} deviceName={deviceName} />
              ))}
            </ol>
          )}
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel title="Connected">
            {connected.length === 0 ? (
              <Empty>Nothing is following this bus right now.</Empty>
            ) : (
              <Rows>
                {connected.map((c) => {
                  const device = devices.find((d) => d.id === c.device_id)
                  const name = device?.name ?? clientName(c)
                  const target = device?.id ?? c.client_id
                  const robot = device ? device.kind === 'robot' : looksLikeRobot(c)
                  return (
                    <RowItem key={c.client_id}>
                      {device || robot ? <TextLink to={`/device/${encodeURIComponent(target)}`}>{name}</TextLink> : name}
                      <span className="text-face-muted">{robot ? 'Robot' : c.address}</span>
                    </RowItem>
                  )
                })}
              </Rows>
            )}
          </Panel>

          <Panel title="Active sessions">
            {feed.sessions.length === 0 ? (
              <Empty>No agent session has been heard from in the last ten minutes.</Empty>
            ) : (
              <Rows>
                {feed.sessions.map((s) => (
                  <RowItem key={s}>
                    <Code>{s}</Code>
                  </RowItem>
                ))}
              </Rows>
            )}
          </Panel>

          {tools ? (
            <BusTools bus={bus.id} />
          ) : (
            <div>
              <Btn small onClick={() => setTools(true)}>
                Drive this bus by hand…
              </Btn>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
