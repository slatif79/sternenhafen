// Online-Server für „Siedler der Insel“: ein Cloudflare Worker und ein Durable Object pro Spielraum.
// Die Spielregeln und die Raum-Logik kommen aus ../../src, damit Browser und Server dieselben Regeln benutzen.
import { DurableObject } from 'cloudflare:workers';
import { newMemo } from '../../src/engine/ai';
import { viewFor } from '../../src/engine/view';
import {
  CODE_ALPHABET, CODE_LENGTH, isRoomCode, type ClientMsg, type ServerMsg,
} from '../../src/online/protocol';
import {
  act, configure, connected, createRoom, disconnected, expired, join, nextWake, pause, resume, RoomError, roomInfo, start, tick,
  upgradeRoom, type RoomData,
} from '../../src/online/room';

interface Env {
  ROOMS: DurableObjectNamespace<GameRoom>;
  ALLOWED_ORIGINS: string;
}

/** Am WebSocket gespeichert (übersteht das Schlafen des Durable Objects) */
interface Attachment {
  seat: number | null;
}

const MAX_MESSAGE = 16_000;

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function cors(origin: string | null, env: Env): Record<string, string> {
  const allowed = env.ALLOWED_ORIGINS.split(',').map((o) => o.trim());
  return origin && allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' }
    : {};
}

const json = (body: unknown, status: number, headers: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin');
    const h = cors(origin, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    // Nur erlaubte Seiten (Browser schicken immer Origin mit)
    if (origin && !h['Access-Control-Allow-Origin']) return json({ error: 'Nicht erlaubt.' }, 403, {});

    // Neuen Raum anlegen
    if (url.pathname === '/api/rooms' && req.method === 'POST') {
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = randomCode();
        const res = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/init?code=${code}`, { method: 'POST' });
        if (res.ok) return json({ code }, 201, h);
      }
      return json({ error: 'Kein Raum frei, bitte nochmal versuchen.' }, 503, h);
    }

    const m = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]+)(\/ws)?$/);
    if (m && isRoomCode(m[1])) {
      const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
      if (m[2]) {
        if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'WebSocket erwartet.' }, 426, h);
        return stub.fetch(req);
      }
      const res = await stub.fetch('https://room/info');
      return json(await res.json(), res.status, h);
    }
    return json({ error: 'Nicht gefunden.' }, 404, h);
  },
} satisfies ExportedHandler<Env>;

export class GameRoom extends DurableObject<Env> {
  private room: RoomData | null = null;
  private memo = newMemo();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get<RoomData>('room');
      this.room = stored ? upgradeRoom(stored) : null;
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/init') {
      if (this.room) return new Response('exists', { status: 409 });
      const code = url.searchParams.get('code') ?? '';
      if (!isRoomCode(code)) return new Response('bad code', { status: 400 });
      this.room = createRoom(code, Date.now());
      await this.save();
      return new Response('ok');
    }
    if (url.pathname === '/info') {
      if (!this.room) return Response.json({ exists: false }, { status: 404 });
      const r = this.room;
      return Response.json({
        exists: true,
        started: r.game !== null,
        ended: r.game?.phase.kind === 'ended',
        paused: !!r.pause,
        free: r.seats.filter((s, i) => i < r.count && s.kind === 'open').length,
      });
    }
    // WebSocket annehmen (Hibernation-API: das Objekt darf zwischen Nachrichten schlafen)
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ seat: null } satisfies Attachment);
    if (!this.room) {
      this.sendTo(server, { t: 'error', message: 'Diesen Raum gibt es nicht (mehr).' });
      server.close(4004, 'Raum unbekannt');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const room = this.room;
    if (!room || typeof raw !== 'string' || raw.length > MAX_MESSAGE) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() as Attachment;
    const now = Date.now();
    try {
      switch (msg.t) {
        case 'ping':
          this.sendTo(ws, { t: 'pong' });
          return;
        case 'join': {
          const { seat, token } = join(room, msg.name, typeof msg.token === 'string' ? msg.token : undefined, () => crypto.randomUUID());
          ws.serializeAttachment({ seat } satisfies Attachment);
          connected(room, seat, now);
          this.sendTo(ws, { t: 'welcome', token, seat });
          break;
        }
        case 'config':
          configure(room, this.seatOf(att), msg.count, Array.isArray(msg.seats) ? msg.seats : [], msg);
          break;
        case 'start':
          start(room, this.seatOf(att), now);
          break;
        case 'pause':
          pause(room, this.seatOf(att), now);
          break;
        case 'resume':
          this.seatOf(att);
          resume(room, msg.without === true, now);
          break;
        case 'action':
          act(room, this.seatOf(att), msg.action, now);
          break;
        default:
          return;
      }
      room.lastActivity = now;
      await this.save();
      this.broadcast();
    } catch (e) {
      if (e instanceof RoomError) this.sendTo(ws, { t: 'error', message: e.message });
      else {
        console.error(e);
        this.sendTo(ws, { t: 'error', message: 'Da ist etwas schiefgelaufen.' });
      }
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.left(ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.left(ws);
  }

  async alarm() {
    const room = this.room;
    if (!room) return;
    const now = Date.now();
    if (expired(room, now)) {
      for (const ws of this.ctx.getWebSockets()) ws.close(4010, 'Raum abgelaufen');
      this.room = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    if (tick(room, now, this.memo)) {
      await this.save();
      this.broadcast();
    } else {
      await this.ctx.storage.setAlarm(nextWake(room));
    }
  }

  // ---------- Hilfen ----------

  private seatOf(att: Attachment): number {
    if (att.seat === null) throw new RoomError('Bitte zuerst beitreten.');
    return att.seat;
  }

  private async left(ws: WebSocket) {
    const room = this.room;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!room || att?.seat == null) return;
    const seat = att.seat;
    // Noch ein anderes Fenster desselben Spielers offen?
    if (this.openSockets().some((o) => o !== ws && (o.deserializeAttachment() as Attachment).seat === seat)) return;
    disconnected(room, seat, Date.now());
    await this.save();
    this.broadcast();
  }

  private openSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((w) => w.readyState === WebSocket.OPEN);
  }

  private async save() {
    if (!this.room) return;
    await this.ctx.storage.put('room', this.room);
    await this.ctx.storage.setAlarm(nextWake(this.room));
  }

  private sendTo(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* Verbindung schon zu */
    }
  }

  /** Jedem Spieler den Raum und seine eigene Sicht auf das Spiel schicken */
  private broadcast() {
    const room = this.room;
    if (!room) return;
    const sockets = this.openSockets();
    const online = new Set(sockets.map((w) => (w.deserializeAttachment() as Attachment).seat));
    const info = roomInfo(room, (seat) => online.has(seat), Date.now());
    for (const ws of sockets) {
      const { seat } = ws.deserializeAttachment() as Attachment;
      if (seat === null) continue;
      this.sendTo(ws, { t: 'room', room: info, game: room.game ? viewFor(room.game, seat) : null });
    }
  }
}
