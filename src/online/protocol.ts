// Nachrichten zwischen Browser und Online-Server (Cloudflare Durable Object).
import type { Action, AiLevel, GameState } from '../engine/game';

export type SeatKind = 'open' | 'human' | 'ai';

/** Öffentliche Infos zu einem Platz (ohne geheimes Kennzeichen) */
export interface SeatInfo {
  kind: SeatKind;
  name: string;
  level: AiLevel;
  /** Mensch ist gerade verbunden */
  connected: boolean;
  /** Mensch ist abwesend und die KI spielt für ihn */
  aiPlaying: boolean;
}

export interface RoomInfo {
  code: string;
  /** Platz des Gastgebers */
  host: number;
  /** Anzahl der Plätze (2–4) */
  count: number;
  seats: SeatInfo[];
  started: boolean;
  /** Zahlenchips ganz zufällig verteilen */
  randomNumbers: boolean;
  /** Dürfen Spieler das Spiel pausieren? */
  pausesAllowed: boolean;
  /** Läuft gerade eine Pause? */
  pause: PauseInfo | null;
}

export interface PauseInfo {
  /** Platz des Spielers, der pausiert hat; null = automatisch, weil alle Menschen weg waren */
  by: number | null;
  /** Countdown läuft: Millisekunden bis zum Weiterspielen (sonst null) */
  resumeIn: number | null;
}

export type ClientMsg =
  | { t: 'join'; name: string; token?: string }
  | { t: 'config'; count: number; seats: { kind: 'open' | 'ai'; level: AiLevel }[]; randomNumbers?: boolean; pausesAllowed?: boolean }
  | { t: 'start' }
  | { t: 'action'; action: Action }
  | { t: 'pause' }
  /** `without`: nicht auf fehlende Menschen warten, die KI übernimmt sie */
  | { t: 'resume'; without?: boolean }
  | { t: 'ping' };

export type ServerMsg =
  | { t: 'welcome'; token: string; seat: number }
  | { t: 'room'; room: RoomInfo; game: GameState | null }
  | { t: 'error'; message: string }
  | { t: 'pong' };

/** Raumcodes: ohne leicht verwechselbare Zeichen (0/O, 1/I/L) */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
export const isRoomCode = (c: string) => new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(c);

/** Nach so langer Abwesenheit übernimmt die KI einen Platz */
export const AWAY_TAKEOVER_MS = 60_000;
/** Räume ohne Aktivität werden nach dieser Zeit gelöscht */
export const ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Pausierte Spiele bleiben länger gespeichert */
export const PAUSED_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** Countdown vor dem Weiterspielen */
export const RESUME_COUNTDOWN_MS = 3_000;
/** Nach einer kürzeren automatischen Pause (Verbindungsaussetzer) geht es ohne Countdown weiter */
export const SHORT_BREAK_MS = 10_000;
