// Tempo der Computergegner – gemeinsam für das lokale Spiel und den Online-Server.
import { aiAction, type AiMemo } from './ai';
import { applyAction, type Action, type GameState } from './game';

/** Wartezeiten der Computergegner in ms */
export const AI_DELAY = {
  /** vor der ersten Aktion eines Zuges – Zeit für den Schriftzug „… ist am Zug“ */
  turnStart: 2200,
  /** nach dem Ausspielen einer Entwicklungskarte – Schriftzug lesen */
  afterDevCard: 3000,
  /** nach dem Würfeln – Würfel ausrollen lassen, Erträge ansehen */
  afterRoll: 2000,
  /** zwischen zwei Aktionen im Zug */
  step: 1500,
  /** Abwerfen und Antworten auf Handelsangebote */
  quick: 1000,
};

/** Anzeige des Startwurfs: ein Wurf nach dem anderen, danach kurz das Ergebnis */
export const START_ROLL_TIMING = { first: 400, each: 900, result: 2600 };

/** Wie lange die Startwurf-Anzeige dauert (0, wenn es keine gibt) */
export function startRollDuration(g: GameState): number {
  const sr = g.startRoll;
  if (!sr) return 0;
  const rolls = sr.rounds.reduce((n, round) => n + round.filter(Boolean).length, 0);
  return START_ROLL_TIMING.first + rolls * START_ROLL_TIMING.each + START_ROLL_TIMING.result;
}

/** Steht das Spiel noch ganz am Anfang (noch nichts gesetzt)? */
export const atVeryStart = (g: GameState) =>
  g.phase.kind === 'setup' && g.phase.step === 0 && g.phase.awaiting === 'outpost';

/** Was sich das Tempo zwischen zwei KI-Aktionen merkt */
export interface AiPace {
  turnKey: string;
  lastWasRoll: boolean;
}

export const newPace = (): AiPace => ({ turnKey: '', lastWasRoll: false });

const turnKeyOf = (g: GameState) => `${g.phase.kind}-${g.turn}-${g.current}`;

/** Wie lange die KI vor ihrer nächsten Aktion wartet */
export function aiDelay(g: GameState, pace: AiPace): number {
  const pending = g.phase.kind === 'main' ? g.phase.pending : null;
  const quick = pending && (pending.kind === 'discard' || pending.kind === 'trade');
  const newTurn = pace.turnKey !== turnKeyOf(g);
  const justRolled = g.phase.kind === 'main' && g.phase.rolled && pace.lastWasRoll;
  const devPlayed = !!g.logMeta[g.log.length - 1]?.devCard;
  // Beginnt die KI, wartet sie, bis alle den Startwurf gesehen haben
  if (atVeryStart(g) && newTurn) return startRollDuration(g) + AI_DELAY.turnStart;
  return newTurn ? AI_DELAY.turnStart
    : devPlayed ? AI_DELAY.afterDevCard
    : justRolled ? AI_DELAY.afterRoll
    : quick ? AI_DELAY.quick : AI_DELAY.step;
}

/**
 * Eine KI-Aktion für den Spieler ausführen, der gerade dran ist.
 * Bei einem KI-Fehler wird notfalls der Zug beendet bzw. das Angebot geschlossen,
 * damit das Spiel nie hängen bleibt.
 */
export function aiStep(g: GameState, memo: AiMemo, pace: AiPace): GameState {
  pace.turnKey = turnKeyOf(g);
  try {
    const action = aiAction(g, memo);
    pace.lastWasRoll = action.type === 'roll';
    return applyAction(g, action);
  } catch (e) {
    console.error('KI-Fehler', e);
    for (const fallback of [{ type: 'endTurn' }, { type: 'cancelTrade' }, { type: 'roll' }] as Action[]) {
      try { return applyAction(g, fallback); } catch { /* nächster Versuch */ }
    }
    return g;
  }
}
