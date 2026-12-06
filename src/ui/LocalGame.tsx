import { useEffect, useRef, useState } from 'react';
import { newMemo } from '../engine/ai';
import { actor, applyAction, GameError, type Action, type GameState } from '../engine/game';
import { aiDelay, aiStep, newPace } from '../engine/pacing';
import { GameScreen } from './GameScreen';

/** Spiel an einem Gerät: Spielstand und Computergegner laufen im Browser. */
export function LocalGame({ initial, onQuit }: { initial: GameState; onQuit: (force?: boolean) => void }) {
  const [game, setGame] = useState(initial);
  const [fast, setFast] = useState(false);
  const memo = useRef(newMemo());
  const pace = useRef(newPace());

  const send = (action: Action): string | null => {
    try {
      setGame(applyAction(game, action));
      return null;
    } catch (e) {
      if (e instanceof GameError) return e.message;
      throw e;
    }
  };

  // Computergegner: führt nach einer Pause (im Schnellmodus ein Viertel davon) eine Aktion aus
  const aiTurn = game.phase.kind !== 'ended' && game.players[actor(game)].kind === 'ai';
  useEffect(() => {
    if (!aiTurn) return;
    const base = aiDelay(game, pace.current);
    const t = setTimeout(() => setGame(aiStep(game, memo.current, pace.current)), fast ? Math.round(base * 0.25) : base);
    return () => clearTimeout(t);
  }, [game, aiTurn, fast]);

  return <GameScreen game={game} send={send} fast={{ on: fast, toggle: () => setFast((f) => !f) }} onQuit={onQuit} />;
}
