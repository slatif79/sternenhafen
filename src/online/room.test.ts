import { describe, expect, it } from 'vitest';
import { aiAction, newMemo } from '../engine/ai';
import { actor, applyAction, createGame, legalSetupOutposts, type GameState } from '../engine/game';
import { createRng } from '../engine/rng';
import { viewFor } from '../engine/view';
import { AWAY_TAKEOVER_MS, PAUSED_TTL_MS, RESUME_COUNTDOWN_MS, ROOM_TTL_MS } from './protocol';
import {
  act, aiControls, configure, connected, createRoom, disconnected, expired, join, missingSeats, nextWake, pause, resume, RoomError, start,
  tick, upgradeRoom,
  type RoomData,
} from './room';

let n = 0;
const tok = () => `t${++n}`;

describe('Online-Raum', () => {
  it('Beitreten, Gastgeber, Einstellungen und Start', () => {
    const d = createRoom('ABCDE', 0);
    const a = join(d, ' Anna ', undefined, tok);
    const b = join(d, 'Ben', undefined, tok);
    expect([a.seat, b.seat]).toEqual([0, 1]);
    expect(d.host).toBe(0);
    expect(d.seats[0].name).toBe('Anna');

    expect(() => configure(d, 1, 3, [])).toThrow(RoomError);
    configure(d, 0, 3, [{ kind: 'open', level: 'medium' }, { kind: 'open', level: 'medium' }, { kind: 'ai', level: 'hard' }]);
    expect(d.count).toBe(3);
    expect(d.seats[2]).toMatchObject({ kind: 'ai', level: 'hard' });
    expect(() => join(d, 'Cleo', undefined, tok)).toThrow('voll');

    // Wiedereinstieg mit Kennzeichen – auch ohne Namen
    expect(join(d, '', b.token, tok).seat).toBe(1);

    expect(() => start(d, 1, 0)).toThrow(RoomError);
    start(d, 0, 0);
    expect(d.game?.players.map((p) => p.kind)).toEqual(['human', 'human', 'ai']);
    expect(() => join(d, 'Dora', undefined, tok)).toThrow('läuft');
  });

  it('nur wer dran ist, darf handeln', () => {
    const d = createRoom('ABCDE', 0);
    join(d, 'Anna', undefined, tok);
    join(d, 'Ben', undefined, tok);
    configure(d, 0, 2, []);
    start(d, 0, 0);
    const g = d.game!;
    const other = actor(g) === 0 ? 1 : 0;
    expect(() => act(d, other, { type: 'placeSetupOutpost', vertex: legalSetupOutposts(g)[0] }, 1)).toThrow('nicht dran');
    act(d, actor(g), { type: 'placeSetupOutpost', vertex: legalSetupOutposts(g)[0] }, 1);
    expect(d.game).not.toBe(g);
  });

  it('KI spielt ihre Plätze, abwesende Menschen übernimmt sie nach 60 s', () => {
    const d = createRoom('ABCDE', 0);
    join(d, 'Anna', undefined, tok);
    join(d, 'Ben', undefined, tok);
    configure(d, 0, 2, []);
    start(d, 0, 0);
    const memo = newMemo();
    // Anna geht – nach 60 s spielt die KI für sie, das Spiel läuft weiter
    disconnected(d, 0, 0);
    expect(nextWake(d)).toBeLessThanOrEqual(AWAY_TAKEOVER_MS);
    let now = 0;
    for (let i = 0; i < 5000 && d.game!.phase.kind !== 'ended'; i++) {
      if (aiControls(d, 0) && actor(d.game!) === 1) act(d, 1, aiAction(d.game!, memo, createRng(i)), ++now);
      else {
        now = Math.max(now + 1, nextWake(d));
        tick(d, now, memo);
      }
    }
    expect(aiControls(d, 0)).toBe(true);
    expect(d.game!.phase.kind).toBe('ended');
  });

  it('Rückkehr beendet die Übernahme; Lobby-Abgang macht den Platz frei', () => {
    const d = createRoom('ABCDE', 0);
    join(d, 'Anna', undefined, tok);
    join(d, 'Ben', undefined, tok);
    disconnected(d, 0, 0);
    expect(d.seats[0].kind).toBe('open');
    expect(d.host).toBe(1);

    const a = join(d, 'Anna', undefined, tok);
    configure(d, 1, 2, []);
    start(d, 1, 0);
    disconnected(d, a.seat, 0);
    tick(d, AWAY_TAKEOVER_MS, newMemo());
    expect(aiControls(d, a.seat)).toBe(true);
    connected(d, a.seat, AWAY_TAKEOVER_MS + 5);
    expect(aiControls(d, a.seat)).toBe(false);
  });

  it('Sicht im Raum verrät keine fremden Karten', () => {
    const d = createRoom('ABCDE', 0);
    join(d, 'Anna', undefined, tok);
    configure(d, 0, 2, [{ kind: 'open', level: 'medium' }, { kind: 'ai', level: 'easy' }]);
    start(d, 0, 0);
    expect(JSON.stringify(viewFor(d.game!, 0))).not.toContain('"rngState":' + d.game!.rngState + ',');
  });

  it('Handelsangebot übersteht die Übertragung als JSON (wer antworten muss, bleibt gleich)', () => {
    let s: GameState = createGame(
      [{ name: 'Anna', kind: 'human' }, { name: 'Ben', kind: 'human' }, { name: 'Rot', kind: 'ai', level: 'medium' }],
      7,
      { starter: 0 },
    );
    const memo = newMemo();
    const rng = createRng(1);
    while (s.phase.kind === 'setup') s = applyAction(s, aiAction(s, memo, rng));
    s = applyAction(s, { type: 'roll' });
    while (s.phase.kind === 'main' && s.phase.pending.kind !== 'none') s = applyAction(s, aiAction(s, memo, rng));
    s.players[0].resources = { ore: 2, ice: 0, crystal: 0, food: 0, fuel: 0 };
    s = applyAction(s, { type: 'proposeTrade', give: { ore: 1 }, get: { ice: 1 }, to: [1, 2] });
    expect(actor(s)).toBe(1);

    const sent = JSON.parse(JSON.stringify(viewFor(s, 0))) as GameState;
    expect(actor(sent)).toBe(1);
    expect(actor(JSON.parse(JSON.stringify(viewFor(s, 1))) as GameState)).toBe(1);

    s = applyAction(s, { type: 'respondTrade', player: 1, response: { type: 'decline' } });
    expect(actor(s)).toBe(2);
    s = applyAction(s, aiAction(s, memo, rng));
    expect(actor(JSON.parse(JSON.stringify(s)) as GameState)).toBe(0);
  });

  it('passt gespeicherte Räume mit altem Handelsformat an', () => {
    const d = createRoom('ABCDE', 0);
    join(d, 'Anna', undefined, tok);
    configure(d, 0, 3, [{ kind: 'open', level: 'medium' }, { kind: 'ai', level: 'medium' }, { kind: 'ai', level: 'medium' }]);
    start(d, 0, 0);
    // altes Format: undefined = nicht gefragt, null = Antwort steht aus
    d.game!.phase = {
      kind: 'main', rolled: true, devPlayed: false,
      pending: { kind: 'trade', from: 0, give: { ore: 1 }, get: { ice: 1 }, responses: [undefined, null, { type: 'decline' }] as never },
    } as never;
    const up = upgradeRoom(d as RoomData);
    const ph = up.game!.phase;
    expect(ph.kind === 'main' && ph.pending.kind === 'trade' && ph.pending.responses).toEqual([null, 'open', { type: 'decline' }]);
  });
});

describe('Pause', () => {
  /** Zwei Menschen und eine KI, Spiel läuft */
  const room = (pausesAllowed = true) => {
    const d = createRoom('ABCDE', 0);
    join(d, 'Anna', undefined, tok);
    join(d, 'Ben', undefined, tok);
    configure(d, 0, 3, [{ kind: 'open', level: 'medium' }, { kind: 'open', level: 'medium' }, { kind: 'ai', level: 'easy' }], { pausesAllowed });
    start(d, 0, 0);
    return d;
  };
  const HOUR = 3_600_000;

  it('hält alles an: keine Züge, keine KI, keine Übernahme', () => {
    const d = room();
    pause(d, 1, 10);
    const g = d.game;
    expect(d.aiDueAt).toBeNull();
    const p = actor(g!);
    if (p < 2) expect(() => act(d, p, { type: 'placeSetupOutpost', vertex: legalSetupOutposts(g!)[0] }, 11)).toThrow('pausiert');
    disconnected(d, 1, 20);
    expect(tick(d, 5 * HOUR, newMemo())).toBe(false);
    expect(d.game).toBe(g);
    expect(d.takeover).toEqual([]);
  });

  it('weiter geht es erst, wenn alle zurück sind, mit Countdown', () => {
    const d = room();
    pause(d, 0, 10);
    disconnected(d, 1, 20);
    expect(() => resume(d, false, HOUR)).toThrow('noch nicht alle');
    connected(d, 1, HOUR);
    expect(d.pause).toMatchObject({ by: 0, resumeAt: null }); // bewusste Pause endet nicht von selbst
    resume(d, false, HOUR);
    expect(nextWake(d)).toBe(HOUR + RESUME_COUNTDOWN_MS);
    tick(d, HOUR + 1000, newMemo());
    expect(d.pause).toBeTruthy();
    tick(d, HOUR + RESUME_COUNTDOWN_MS, newMemo());
    expect(d.pause).toBeNull();
  });

  it('ohne Fehlende weiterspielen: die KI übernimmt, bis sie zurück sind', () => {
    const d = room();
    pause(d, 0, 10);
    disconnected(d, 1, 20);
    resume(d, true, 100);
    tick(d, 100 + RESUME_COUNTDOWN_MS, newMemo());
    expect(d.pause).toBeNull();
    expect(aiControls(d, 1)).toBe(true);
    connected(d, 1, 9000);
    expect(aiControls(d, 1)).toBe(false);
  });

  it('Countdown bricht ab, wenn jemand geht oder erneut pausiert', () => {
    const d = room();
    pause(d, 0, 0);
    resume(d, false, 100);
    disconnected(d, 1, 200);
    expect(d.pause?.resumeAt).toBeNull();
    connected(d, 1, 300);
    resume(d, false, 400);
    pause(d, 1, 500);
    expect(d.pause).toMatchObject({ by: 1, resumeAt: null });
  });

  it('pausiert von selbst, wenn alle weg sind, und läuft weiter, wenn alle zurück sind', () => {
    const d = room();
    disconnected(d, 0, 0);
    expect(d.pause ?? null).toBeNull();
    disconnected(d, 1, 10);
    expect(d.pause).toMatchObject({ by: null });
    const g = d.game;
    tick(d, HOUR, newMemo());
    expect(d.game).toBe(g);
    connected(d, 0, HOUR);
    expect(d.pause?.resumeAt).toBeNull();
    expect(missingSeats(d)).toEqual([1]);
    connected(d, 1, HOUR + 5);
    expect(d.pause?.resumeAt).toBe(HOUR + 5 + RESUME_COUNTDOWN_MS);
  });

  it('kurzer Aussetzer des letzten Menschen: geht ohne Countdown weiter, vertretene Plätze zählen nicht', () => {
    const d = room();
    disconnected(d, 1, 0);
    tick(d, AWAY_TAKEOVER_MS, newMemo());
    expect(d.takeover).toEqual([1]);
    disconnected(d, 0, AWAY_TAKEOVER_MS + 100);
    expect(d.pause).toBeTruthy();
    connected(d, 0, AWAY_TAKEOVER_MS + 2000);
    expect(d.pause).toBeNull();
    expect(aiControls(d, 1)).toBe(true);
  });

  it('nicht erlaubt: kein Pausieren, aber automatische Pause bis zum ersten Rückkehrer', () => {
    const d = room(false);
    expect(() => pause(d, 0, 0)).toThrow('nicht erlaubt');
    disconnected(d, 0, 0);
    disconnected(d, 1, 10);
    expect(d.pause).toBeTruthy();
    connected(d, 0, HOUR);
    const t = HOUR + RESUME_COUNTDOWN_MS;
    tick(d, t, newMemo());
    expect(d.pause).toBeNull();
    expect(aiControls(d, 1)).toBe(false); // für Ben läuft die Minute neu
    tick(d, t + AWAY_TAKEOVER_MS, newMemo());
    expect(aiControls(d, 1)).toBe(true);
  });

  it('pausierte Räume bleiben länger gespeichert', () => {
    const d = room();
    expect(expired(d, ROOM_TTL_MS)).toBe(true);
    pause(d, 0, 0);
    expect(expired(d, ROOM_TTL_MS)).toBe(false);
    expect(nextWake(d)).toBe(PAUSED_TTL_MS);
    expect(expired(d, PAUSED_TTL_MS)).toBe(true);
  });
});
