import { useCallback, useEffect, useRef, useState } from 'react';
import type { Action, GameState } from '../engine/game';
import type { ClientMsg, RoomInfo, ServerMsg } from './protocol';

/** Adresse des Online-Servers (beim Veröffentlichen über VITE_SERVER_URL gesetzt) */
export const SERVER_URL: string = import.meta.env.VITE_SERVER_URL ?? 'http://localhost:8787';

const NAME_KEY = 'sternenhafen.name';
const tokenKey = (code: string) => `sternenhafen.room.${code}`;

export const hasToken = (code: string) => localStorage.getItem(tokenKey(code)) !== null;
export const savedName = () => localStorage.getItem(NAME_KEY) ?? '';
export const saveName = (n: string) => localStorage.setItem(NAME_KEY, n);

const PARTNERS_KEY = 'sternenhafen.mitspieler';
const savedPartners = (): Record<string, string[]> => {
  try {
    return JSON.parse(localStorage.getItem(PARTNERS_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
};

/** Mitspieler eines laufenden Spiels merken, damit die Startseite es wiedererkennbar anbieten kann */
function rememberPartners(room: RoomInfo, seat: number) {
  const names = room.seats.flatMap((s, i) => (i < room.count && i !== seat && s.kind === 'human' ? [s.name] : []));
  localStorage.setItem(PARTNERS_KEY, JSON.stringify({ ...savedPartners(), [room.code]: names }));
}

export interface OpenGame {
  code: string;
  /** Menschliche Mitspieler */
  partners: string[];
  paused: boolean;
}

/** Laufende Online-Spiele, an denen dieses Gerät teilnimmt; abgelaufene Räume werden dabei vergessen */
export async function findOpenGames(): Promise<OpenGame[]> {
  const prefix = tokenKey('');
  const codes = Object.keys(localStorage).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  const partners = savedPartners();
  const gone: string[] = [];
  const found = await Promise.all(codes.map(async (code): Promise<OpenGame | null> => {
    try {
      const res = await fetch(`${SERVER_URL}/api/rooms/${code}`);
      if (res.status === 404) {
        localStorage.removeItem(tokenKey(code));
        gone.push(code);
        return null;
      }
      const info = await res.json();
      return res.ok && info.started && !info.ended ? { code, partners: partners[code] ?? [], paused: !!info.paused } : null;
    } catch {
      return null; // Server nicht erreichbar → nichts anbieten
    }
  }));
  if (gone.length) {
    const rest = Object.entries(savedPartners()).filter(([code]) => !gone.includes(code));
    localStorage.setItem(PARTNERS_KEY, JSON.stringify(Object.fromEntries(rest)));
  }
  return found.filter((g) => g !== null);
}

/** Neuen Raum beim Server anlegen; liefert den Raumcode */
export async function createRoomOnServer(): Promise<string> {
  const res = await fetch(`${SERVER_URL}/api/rooms`, { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.code !== 'string') throw new Error(body.error ?? 'Der Server ist nicht erreichbar.');
  return body.code;
}

export type ConnStatus = 'connecting' | 'open' | 'reconnecting' | 'gone';

export interface RoomConnection {
  status: ConnStatus;
  room: RoomInfo | null;
  game: GameState | null;
  seat: number | null;
  error: { key: number; message: string } | null;
  send: (msg: ClientMsg) => void;
  act: (action: Action) => void;
}

/**
 * Verbindung zu einem Raum: tritt mit Namen (bzw. gespeichertem Kennzeichen) bei,
 * verbindet sich bei Abbrüchen automatisch neu und liefert Raum und eigene Spielsicht.
 */
export function useRoom(code: string, name: string): RoomConnection {
  const [status, setStatus] = useState<ConnStatus>('connecting');
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [game, setGame] = useState<GameState | null>(null);
  const [seat, setSeat] = useState<number | null>(null);
  const [error, setError] = useState<RoomConnection['error']>(null);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      const ws = new WebSocket(`${SERVER_URL.replace(/^http/, 'ws')}/api/rooms/${code}/ws`);
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setStatus('open');
        const token = localStorage.getItem(tokenKey(code)) ?? undefined;
        ws.send(JSON.stringify({ t: 'join', name, token } satisfies ClientMsg));
        ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"t":"ping"}'), 25_000);
      };
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data) as ServerMsg;
        if (msg.t === 'welcome') {
          localStorage.setItem(tokenKey(code), msg.token);
          setSeat(msg.seat);
        } else if (msg.t === 'room') {
          setRoom(msg.room);
          setGame(msg.game);
        } else if (msg.t === 'error') {
          setError((old) => ({ key: (old?.key ?? 0) + 1, message: msg.message }));
        }
      };
      ws.onclose = (e) => {
        clearInterval(ping);
        if (closed) return;
        // 4004: Raum unbekannt, 4010: Raum abgelaufen → nicht erneut versuchen
        if (e.code === 4004 || e.code === 4010) {
          setStatus('gone');
          return;
        }
        setStatus('reconnecting');
        retryTimer = setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(ping);
      wsRef.current?.close();
    };
  }, [code, name]);

  const started = !!room?.started;
  useEffect(() => {
    if (started && room && seat !== null) rememberPartners(room, seat);
    // Die Mitspieler stehen nach dem Start fest
  }, [started, seat]);

  const send = useCallback((msg: ClientMsg) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else setError((old) => ({ key: (old?.key ?? 0) + 1, message: 'Keine Verbindung – einen Moment …' }));
  }, []);
  const act = useCallback((action: Action) => send({ t: 'action', action }), [send]);

  return { status, room, game, seat, error, send, act };
}
