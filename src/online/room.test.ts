import { describe, expect, it } from 'vitest';
import { newMemo } from '../engine/ai';
import { actor, legalSetupOutposts } from '../engine/game';
import { viewFor } from '../engine/view';
import { AWAY_TAKEOVER_MS } from './protocol';
import {
  act, aiControls, configure, connected, createRoom, disconnected, join, nextWake, RoomError, start, tick,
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
    configure(d, 0, 2, [{ kind: 'open', level: 'medium' }, { kind: 'ai', level: 'easy' }]);
    start(d, 0, 0);
    const memo = newMemo();
    // Anna geht – nach 60 s spielt die KI für sie, das Spiel läuft weiter
    disconnected(d, 0, 0);
    expect(nextWake(d)).toBeLessThanOrEqual(AWAY_TAKEOVER_MS);
    let now = 0;
    for (let i = 0; i < 5000 && d.game!.phase.kind !== 'ended'; i++) {
      now = Math.max(now + 1, nextWake(d));
      tick(d, now, memo);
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
});
