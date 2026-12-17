import { useState } from 'react';
import { createGame, type GameState } from './engine/game';
import { randomSeed } from './engine/rng';
import { LocalGame } from './ui/LocalGame';
import { codeFromHash, OnlineScreen, setHash } from './ui/OnlineScreen';
import { SetupScreen } from './ui/SetupScreen';

type Screen = { kind: 'setup' } | { kind: 'local'; game: GameState; id: number } | { kind: 'online' };

export function App() {
  // Ein Link mit #raum=CODE öffnet direkt den Online-Raum
  const [screen, setScreen] = useState<Screen>(() => (codeFromHash() ? { kind: 'online' } : { kind: 'setup' }));

  if (screen.kind === 'online') return <OnlineScreen onBack={() => setScreen({ kind: 'setup' })} />;

  if (screen.kind === 'local') {
    return (
      <LocalGame
        key={screen.id}
        initial={screen.game}
        onQuit={(force?: boolean) => {
          if (force || window.confirm('Spiel wirklich verlassen? Der Spielstand geht verloren.')) setScreen({ kind: 'setup' });
        }}
      />
    );
  }

  return (
    <SetupScreen
      onStart={(players, opts) => setScreen({ kind: 'local', game: createGame(players, randomSeed(), opts), id: Date.now() })}
      onOnline={() => setScreen({ kind: 'online' })}
      onContinue={(code) => {
        setHash(code);
        setScreen({ kind: 'online' });
      }}
    />
  );
}
