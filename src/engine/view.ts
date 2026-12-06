// Sicht eines Spielers auf den Spielstand: alles Geheime der anderen wird verdeckt.
// Der Server schickt jedem Spieler nur diese Sicht, damit niemand fremde Karten,
// den Kartenstapel oder den Zufallsgenerator (→ künftige Würfe) auslesen kann.
import { emptyResources, totalCards, type DevCardType, type GameState } from './game';

/** Platzhalter für verdeckte Karten im Stapel – nur die Anzahl zählt */
const HIDDEN_CARD: DevCardType = 'knight';

export function viewFor(s: GameState, seat: number): GameState {
  // Nach Spielende ist alles offen (Gewinnübersicht mit Artefakten)
  if (s.phase.kind === 'ended') return s;
  return {
    ...s,
    rngState: 0,
    deck: s.deck.map(() => HIDDEN_CARD),
    players: s.players.map((p) =>
      p.id === seat
        ? p
        : {
            ...p,
            resources: emptyResources(),
            handCount: totalCards(p.resources),
            devCards: [],
            devCount: p.devCards.length,
          },
    ),
    logMeta: s.logMeta.map((m) => {
      const own = m.you?.[seat];
      const { you: _you, ...rest } = m;
      return own !== undefined ? { ...rest, you: { [seat]: own } } : rest;
    }),
  };
}
