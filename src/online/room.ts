// Raum-Logik des Online-Servers – ohne Cloudflare-Abhängigkeiten, damit sie testbar bleibt.
// Das Durable Object (server/src/index.ts) kümmert sich nur um Verbindungen, Speicher und Wecker.
import { newMemo, type AiMemo } from '../engine/ai';
import { actor, applyAction, COLOR_NAMES, createGame, GameError, type Action, type AiLevel, type GameState } from '../engine/game';
import { aiDelay, aiStep, newPace, type AiPace } from '../engine/pacing';
import { randomSeed } from '../engine/rng';
import {
  AWAY_TAKEOVER_MS, PAUSED_TTL_MS, RESUME_COUNTDOWN_MS, ROOM_TTL_MS, SHORT_BREAK_MS, type RoomInfo, type SeatKind,
} from './protocol';

export interface Seat {
  kind: SeatKind;
  name: string;
  level: AiLevel;
  /** Geheimes Kennzeichen des Menschen auf diesem Platz (für den Wiedereinstieg) */
  token?: string;
}

export interface RoomData {
  code: string;
  host: number;
  count: number;
  seats: Seat[];
  game: GameState | null;
  /** Platz → Zeitpunkt, seit dem der Mensch nicht mehr verbunden ist */
  away: Record<number, number>;
  /** Plätze abwesender Menschen, die gerade die KI spielt */
  takeover: number[];
  pace: AiPace;
  /** Zeitpunkt der nächsten KI-Aktion (null = Mensch ist dran) */
  aiDueAt: number | null;
  lastActivity: number;
  /** Zahlenchips ganz zufällig verteilen */
  randomNumbers?: boolean;
  /** Spieler dürfen pausieren (nicht gesetzt = ja) */
  pausesAllowed?: boolean;
  /** Laufende Pause: `by` = Platz (null = automatisch), `resumeAt` = Ende des Countdowns */
  pause?: { by: number | null; since: number; resumeAt: number | null } | null;
}

export class RoomError extends Error {}

const MAX_SEATS = 4;
/** Computergegner heißen wie ihre Farbe */
const AI_NAMES = COLOR_NAMES;

export function createRoom(code: string, now: number): RoomData {
  return {
    code,
    host: 0,
    count: 4,
    seats: Array.from({ length: MAX_SEATS }, () => ({ kind: 'open' as SeatKind, name: '', level: 'medium' as AiLevel })),
    game: null,
    away: {},
    takeover: [],
    pace: newPace(),
    aiDueAt: null,
    lastActivity: now,
  };
}

/**
 * Gespeicherte Räume aus älteren Versionen anpassen: Früher stand bei Handelsangeboten `null` für
 * „Antwort steht aus“ und `undefined` für „nicht gefragt“ – jetzt 'open' bzw. null.
 */
export function upgradeRoom(d: RoomData): RoomData {
  const ph = d.game?.phase;
  if (ph?.kind === 'main' && ph.pending.kind === 'trade') {
    const rs = ph.pending.responses as unknown[];
    if (rs.includes(undefined) || rs.length < d.game!.players.length) {
      ph.pending.responses = d.game!.players.map((_, q) =>
        rs[q] === null ? 'open' : rs[q] === undefined ? null : (rs[q] as (typeof ph.pending.responses)[number]));
    }
  }
  return d;
}

export function cleanName(name: unknown): string {
  const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 16) : '';
  if (!n) throw new RoomError('Bitte gib einen Namen ein.');
  return n;
}

/**
 * Spieler betritt den Raum. Mit gültigem Kennzeichen kommt er auf seinen alten Platz zurück,
 * sonst bekommt er (nur vor Spielbeginn) den ersten freien Platz.
 */
export function join(d: RoomData, name: unknown, token: string | undefined, newToken: () => string): { seat: number; token: string } {
  if (token) {
    const seat = d.seats.findIndex((s) => s.kind === 'human' && s.token === token);
    if (seat >= 0) return { seat, token };
  }
  if (d.game) throw new RoomError('Das Spiel in diesem Raum läuft schon.');
  const clean = cleanName(name);
  const seat = d.seats.findIndex((s, i) => i < d.count && s.kind === 'open');
  if (seat < 0) throw new RoomError('Der Raum ist voll.');
  const t = newToken();
  d.seats[seat] = { kind: 'human', name: clean, level: 'medium', token: t };
  if (!d.seats.some((s, i) => i !== seat && s.kind === 'human')) d.host = seat;
  return { seat, token: t };
}

/** Gastgeber stellt Platzanzahl und KI-Plätze ein (nur vor Spielbeginn) */
export function configure(
  d: RoomData,
  by: number,
  count: number,
  seats: { kind: 'open' | 'ai'; level: AiLevel }[],
  opts: { randomNumbers?: unknown; pausesAllowed?: unknown } = {},
) {
  if (by !== d.host) throw new RoomError('Nur der Gastgeber kann den Raum einstellen.');
  if (d.game) throw new RoomError('Das Spiel läuft schon.');
  if (!Number.isInteger(count) || count < 2 || count > MAX_SEATS) throw new RoomError('2 bis 4 Plätze.');
  if (d.seats.some((s, i) => i >= count && s.kind === 'human')) throw new RoomError('Auf diesen Plätzen sitzen schon Spieler.');
  d.count = count;
  if (typeof opts.randomNumbers === 'boolean') d.randomNumbers = opts.randomNumbers;
  if (typeof opts.pausesAllowed === 'boolean') d.pausesAllowed = opts.pausesAllowed;
  seats.slice(0, MAX_SEATS).forEach((cfg, i) => {
    const s = d.seats[i];
    if (s.kind === 'human') return;
    const level: AiLevel = cfg.level === 'easy' || cfg.level === 'hard' || cfg.level === 'ruthless' ? cfg.level : 'medium';
    d.seats[i] = cfg.kind === 'ai' ? { kind: 'ai', name: AI_NAMES[i], level } : { kind: 'open', name: '', level };
  });
}

/** Spiel starten; freie Plätze übernimmt die KI */
export function start(d: RoomData, by: number, now: number) {
  if (by !== d.host) throw new RoomError('Nur der Gastgeber kann das Spiel starten.');
  if (d.game) throw new RoomError('Das Spiel läuft schon.');
  const seats = d.seats.slice(0, d.count);
  if (seats.filter((s) => s.kind === 'human').length < 1) throw new RoomError('Es fehlt ein Mensch.');
  seats.forEach((s, i) => {
    if (s.kind === 'open') d.seats[i] = { kind: 'ai', name: AI_NAMES[i], level: s.level };
  });
  d.game = createGame(
    d.seats.slice(0, d.count).map((s) => ({ name: s.name, kind: s.kind === 'human' ? 'human' : 'ai', level: s.level })),
    randomSeed(),
    { randomNumbers: !!d.randomNumbers },
  );
  schedule(d, now);
}

/** Spielt gerade die KI auf diesem Platz? */
export const aiControls = (d: RoomData, seat: number) => d.seats[seat]?.kind === 'ai' || d.takeover.includes(seat);

/** Aktion eines Menschen prüfen und ausführen */
export function act(d: RoomData, seat: number, action: Action, now: number) {
  const g = d.game;
  if (!g) throw new RoomError('Das Spiel hat noch nicht begonnen.');
  if (g.phase.kind === 'ended') throw new RoomError('Das Spiel ist vorbei.');
  if (d.pause) throw new RoomError('Das Spiel ist pausiert.');
  if (actor(g) !== seat || aiControls(d, seat)) throw new RoomError('Du bist gerade nicht dran.');
  if ('player' in action && action.player !== seat) throw new RoomError('Das darfst du nicht.');
  try {
    d.game = applyAction(g, action);
  } catch (e) {
    if (e instanceof GameError) throw new RoomError(e.message);
    throw e;
  }
  d.lastActivity = now;
  schedule(d, now);
}

/** Nächste KI-Aktion einplanen, wenn die KI dran ist */
export function schedule(d: RoomData, now: number) {
  const g = d.game;
  d.aiDueAt = g && !d.pause && g.phase.kind !== 'ended' && aiControls(d, actor(g)) ? now + aiDelay(g, d.pace) : null;
}

// ---------- Pause ----------

const running = (d: RoomData) => d.game !== null && d.game.phase.kind !== 'ended';
const pausesAllowed = (d: RoomData) => d.pausesAllowed !== false;

/** Menschen, auf die gewartet wird: nicht verbunden und nicht schon von der KI vertreten */
export const missingSeats = (d: RoomData) =>
  Object.keys(d.away).map(Number).filter((s) => !d.takeover.includes(s));

const allHumansAway = (d: RoomData) =>
  d.seats.every((s, i) => i >= d.count || s.kind !== 'human' || d.away[i] !== undefined);

/** Ein Mensch pausiert das Spiel für alle (bricht auch einen laufenden Countdown ab) */
export function pause(d: RoomData, by: number, now: number) {
  if (!running(d)) throw new RoomError('Gerade läuft kein Spiel.');
  if (!pausesAllowed(d)) throw new RoomError('In diesem Raum sind Pausen nicht erlaubt.');
  if (d.pause && d.pause.resumeAt === null) return;
  d.pause = { by, since: now, resumeAt: null };
  schedule(d, now);
}

/** Weiterspielen; mit `without` übernimmt die KI die Fehlenden, bis sie zurück sind */
export function resume(d: RoomData, without: boolean, now: number) {
  if (!d.pause || d.pause.resumeAt !== null) return;
  const missing = missingSeats(d);
  if (missing.length && !without) throw new RoomError('Es sind noch nicht alle zurück.');
  d.takeover.push(...missing);
  d.pause.resumeAt = now + RESUME_COUNTDOWN_MS;
}

/** Sind alle Menschen weg, pausiert das Spiel von selbst – sonst spielte die KI allein zu Ende */
function autoPause(d: RoomData, now: number): boolean {
  if (!running(d) || d.pause || !allHumansAway(d)) return false;
  d.pause = { by: null, since: now, resumeAt: null };
  schedule(d, now);
  return true;
}

function endPause(d: RoomData, now: number) {
  d.pause = null;
  // Für noch Fehlende beginnt die Wartezeit bis zur Übernahme neu
  for (const s of missingSeats(d)) d.away[s] = now;
  schedule(d, now);
}

/** Automatische Pausen enden von selbst: wenn alle zurück sind bzw. (Pausen nicht erlaubt) mit dem Ersten */
function autoResume(d: RoomData, now: number) {
  const p = d.pause;
  if (!p || p.by !== null || p.resumeAt !== null) return;
  if (pausesAllowed(d) && missingSeats(d).length) return;
  if (now - p.since < SHORT_BREAK_MS) endPause(d, now);
  else p.resumeAt = now + RESUME_COUNTDOWN_MS;
}

export function connected(d: RoomData, seat: number, now: number) {
  delete d.away[seat];
  if (d.takeover.includes(seat)) {
    d.takeover = d.takeover.filter((s) => s !== seat);
    schedule(d, now);
  }
  autoResume(d, now);
}

export function disconnected(d: RoomData, seat: number, now: number) {
  if (d.seats[seat]?.kind !== 'human') return;
  if (d.game) {
    d.away[seat] = now;
    // Geht jemand während des Countdowns, wird wieder gewartet
    if (d.pause && (pausesAllowed(d) || allHumansAway(d))) d.pause.resumeAt = null;
    autoPause(d, now);
    return;
  }
  // In der Lobby wird der Platz frei; ging der Gastgeber, wird der nächste Mensch Gastgeber
  d.seats[seat] = { kind: 'open', name: '', level: 'medium' };
  if (d.host === seat) {
    const next = d.seats.findIndex((s) => s.kind === 'human');
    d.host = next >= 0 ? next : 0;
  }
}

/**
 * Zeit ist vergangen: abwesende Menschen an die KI übergeben und fällige KI-Aktionen ausführen.
 * Liefert true, wenn sich etwas geändert hat.
 */
export function tick(d: RoomData, now: number, memo: AiMemo): boolean {
  let changed = autoPause(d, now); // auch für Räume aus älteren Versionen
  if (d.pause) {
    if (d.pause.resumeAt === null || d.pause.resumeAt > now) return changed;
    endPause(d, now);
    changed = true;
  }
  if (d.game && d.game.phase.kind !== 'ended') {
    for (const [seatStr, since] of Object.entries(d.away)) {
      const seat = Number(seatStr);
      if (now - since >= AWAY_TAKEOVER_MS && !d.takeover.includes(seat)) {
        d.takeover.push(seat);
        changed = true;
      }
    }
    if (changed) schedule(d, now);
  }
  if (d.game && d.aiDueAt !== null && d.aiDueAt <= now) {
    d.game = aiStep(d.game, memo, d.pace);
    d.lastActivity = now;
    schedule(d, now);
    changed = true;
  }
  return changed;
}

const expiresAt = (d: RoomData) => d.lastActivity + (d.pause ? PAUSED_TTL_MS : ROOM_TTL_MS);

/** Wann der Raum wieder geweckt werden muss */
export function nextWake(d: RoomData): number {
  const times = [expiresAt(d)];
  if (d.pause) {
    if (d.pause.resumeAt !== null) times.push(d.pause.resumeAt);
    return Math.min(...times);
  }
  if (d.aiDueAt !== null) times.push(d.aiDueAt);
  if (d.game && d.game.phase.kind !== 'ended') {
    for (const [seat, since] of Object.entries(d.away)) {
      if (!d.takeover.includes(Number(seat))) times.push(since + AWAY_TAKEOVER_MS);
    }
  }
  return Math.min(...times);
}

export const expired = (d: RoomData, now: number) => now >= expiresAt(d);

export function roomInfo(d: RoomData, isConnected: (seat: number) => boolean, now: number): RoomInfo {
  return {
    code: d.code,
    host: d.host,
    count: d.count,
    started: d.game !== null,
    randomNumbers: !!d.randomNumbers,
    pausesAllowed: pausesAllowed(d),
    pause: d.pause
      ? { by: d.pause.by, resumeIn: d.pause.resumeAt === null ? null : Math.max(0, d.pause.resumeAt - now) }
      : null,
    seats: d.seats.map((s, i) => ({
      kind: s.kind,
      name: s.name,
      level: s.level,
      connected: s.kind === 'human' && isConnected(i),
      aiPlaying: d.takeover.includes(i),
    })),
  };
}

export { newMemo };
