import { describe, expect, it } from 'vitest';
import { cardCount, createGame, totalCards } from './game';
import { finishSetup, players } from './testUtils';
import { viewFor } from './view';

describe('Spielersicht', () => {
  it('verdeckt fremde Karten, Stapel und Zufall, aber nicht die eigenen', () => {
    const s = finishSetup(createGame(players(3), 7));
    s.players[1].devCards.push({ type: 'point', boughtTurn: 0 });
    const v = viewFor(s, 0);

    expect(v.players[0].resources).toEqual(s.players[0].resources);
    expect(v.rngState).toBe(0);
    expect(v.deck.length).toBe(s.deck.length);
    expect(new Set(v.deck).size).toBeLessThanOrEqual(1);

    for (const q of [1, 2]) {
      expect(totalCards(v.players[q].resources)).toBe(0);
      expect(cardCount(v.players[q])).toBe(totalCards(s.players[q].resources));
      expect(v.players[q].devCards).toEqual([]);
      expect(v.players[q].devCount).toBe(s.players[q].devCards.length);
    }
    // Persönliche Verlaufstexte nur für den eigenen Platz
    v.logMeta.forEach((m) => Object.keys(m.you ?? {}).forEach((k) => expect(k).toBe('0')));
    // Das Original bleibt unverändert
    expect(s.rngState).not.toBe(0);
  });

  it('zeigt nach Spielende alles', () => {
    const s = finishSetup(createGame(players(2), 3));
    s.phase = { kind: 'ended', winner: 0 };
    expect(viewFor(s, 1)).toBe(s);
  });
});
