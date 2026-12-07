import { matchFilters, verifyEvent, type Event, type Filter } from 'nostr-tools'

// Only query known public relays. Share URLs can carry arbitrary relay hints.
const PUBLIC_RELAYS = ['https://relay.primal.net/', 'https://nos.lol/']
const LOOKUP_TIMEOUT = 2500
const MAX_MESSAGE_LENGTH = 65536
const MAX_MESSAGES = 32

type RelayConnection = WebSocket & { accept(): void }
type ReadEvents = (filters: Filter[]) => Promise<Event[] | undefined>

export async function withPublicRelays<T>(lookup: (readEvents: ReadEvents) => Promise<T>) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), LOOKUP_TIMEOUT)
  const sockets = await Promise.all(
    PUBLIC_RELAYS.map(async (url) => {
      const socket = await openRelay(url, controller.signal)
      if (!socket) controller.abort()
      return socket
    })
  )
  try {
    // A partial read cannot establish that no newer profile or deletion exists on these relays.
    if (!sockets.every((socket) => socket !== undefined)) return undefined
    return await lookup(async (filters) => {
      const results = await Promise.all(
        sockets.map((socket) => readRelay(socket, filters, controller.signal))
      )
      return results.every((events) => events !== undefined) ? results.flat() : undefined
    })
  } finally {
    clearTimeout(timer)
    for (const socket of sockets) {
      try {
        socket?.close(1000)
      } catch {
        // The relay may have already closed the connection.
      }
    }
  }
}

async function openRelay(url: string, signal: AbortSignal) {
  try {
    const response = (await fetch(url, {
      headers: { Upgrade: 'websocket' },
      redirect: 'manual',
      signal
    })) as Response & { webSocket?: RelayConnection }
    if (response.status !== 101) return undefined
    const socket = response.webSocket
    socket?.accept()
    return socket
  } catch {
    return undefined
  }
}

function readRelay(socket: WebSocket, filters: Filter[], signal: AbortSignal) {
  if (signal.aborted || socket.readyState !== WebSocket.OPEN) return undefined

  return new Promise<Event[] | undefined>((resolve) => {
    const subscriptionId = crypto.randomUUID()
    const events: Event[] = []
    let messages = 0

    const finish = (result?: Event[]) => {
      signal.removeEventListener('abort', abort)
      socket.removeEventListener('error', abort)
      socket.removeEventListener('close', abort)
      socket.removeEventListener('message', onMessage)
      resolve(result)
    }
    const abort = () => finish()
    const onMessage = ({ data }: MessageEvent) => {
      if (++messages > MAX_MESSAGES) return finish()
      if (typeof data !== 'string' || data.length > MAX_MESSAGE_LENGTH) return finish()
      try {
        const [type, subscription, event] = JSON.parse(data)
        if (subscription !== subscriptionId) return
        if (type === 'EOSE') {
          finish(events)
          socket.send(JSON.stringify(['CLOSE', subscriptionId]))
          return
        }
        if (type === 'CLOSED') return finish()
        if (type === 'EVENT' && event && matchFilters(filters, event) && verifyEvent(event)) {
          events.push(event)
        }
      } catch {
        // Ignore invalid relay messages.
      }
    }

    signal.addEventListener('abort', abort, { once: true })
    socket.addEventListener('error', abort, { once: true })
    socket.addEventListener('close', abort, { once: true })
    socket.addEventListener('message', onMessage)
    try {
      socket.send(JSON.stringify(['REQ', subscriptionId, ...filters]))
    } catch {
      finish()
    }
  })
}
