import { useEffect, useState } from 'react';
import { findOpenGames, type OpenGame } from '../online/useRoom';
import { RulesDialog } from './Rules';
import { COLOR_NAMES, PLAYER_COLORS, type AiLevel, type CreateOptions, type PlayerConfig, type PlayerKind } from '../engine/game';

/** Computergegner heißen wie ihre Farbe */
const DEFAULT_NAMES = ['Spieler 1', ...COLOR_NAMES.slice(1)];
export const LEVEL_LABEL: Record<AiLevel, string> = { easy: 'Leicht', medium: 'Mittel', hard: 'Schwer', ruthless: 'Gottlos' };
export const AI_LEVELS: AiLevel[] = ['easy', 'medium', 'hard', 'ruthless'];
/** Kurze Erklärung der Stufe „Gottlos“ */
export const RUTHLESS_HINT = 'Gottlos: spielt wie Schwer, aber alles gegen die Menschen – Räuber, Handel, Plätze wegschnappen. Ohne zu schummeln.';

interface Seat {
  name: string;
  kind: PlayerKind;
  level: AiLevel;
}

const INITIAL: Seat[] = DEFAULT_NAMES.map((name, i) => ({ name, kind: i === 0 ? 'human' : 'ai', level: 'medium' }));

export function SetupScreen({ onStart, onOnline, onContinue }: {
  onStart: (players: PlayerConfig[], opts: CreateOptions) => void;
  onOnline: () => void;
  /** Laufendes Online-Spiel wieder öffnen */
  onContinue: (code: string) => void;
}) {
  const [openGames, setOpenGames] = useState<OpenGame[]>([]);
  useEffect(() => {
    let current = true;
    findOpenGames().then((g) => current && setOpenGames(g));
    return () => {
      current = false;
    };
  }, []);
  const [count, setCount] = useState(4);
  const [seats, setSeats] = useState<Seat[]>(INITIAL);
  const [showRules, setShowRules] = useState(false);
  const [randomNumbers, setRandomNumbers] = useState(false);
  const active = seats.slice(0, count);
  const humans = active.filter((s) => s.kind === 'human').length;

  const update = (i: number, patch: Partial<Seat>) => setSeats((ss) => ss.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const start = () =>
    onStart(
      active.map((s, i) => ({
        name: s.name.trim() || (s.kind === 'ai' ? COLOR_NAMES[i] : `Spieler ${i + 1}`),
        kind: s.kind,
        level: s.level,
      })),
      { randomNumbers },
    );

  return (
    <div className="setup">
      <div className="setup-card">
        <h1>✦ Siedler der Insel</h1>
        <p className="muted">Baue Straßen, Siedlungen und Städte. Wer zuerst 10 Siegpunkte hat, gewinnt.</p>

        {openGames.length > 0 && (
          <>
            <h2>Laufendes Spiel fortsetzen</h2>
            {openGames.map((g) => (
              <button key={g.code} className="wide open-game" onClick={() => onContinue(g.code)}>
                <span>{g.paused ? '⏸' : '▶'} {g.partners.length ? `Mit ${g.partners.join(', ')}` : 'Gegen Computer'}</span>
                <span className="muted small">Raum {g.code}</span>
              </button>
            ))}
          </>
        )}

        <h2>Anzahl Spieler</h2>
        <div className="segmented">
          {[2, 3, 4].map((n) => (
            <button key={n} className={n === count ? 'active' : ''} onClick={() => setCount(n)}>
              {n}
            </button>
          ))}
        </div>

        <h2>Spieler</h2>
        {active.map((seat, i) => (
          <div key={i} className="seat">
            <div className="player-row">
              <span className="dot" style={{ background: PLAYER_COLORS[i] }} />
              <input
                value={seat.name}
                maxLength={16}
                aria-label={`Name Spieler ${i + 1}`}
                onChange={(e) => update(i, { name: e.target.value })}
                onFocus={(e) => e.target.select()}
              />
              <div className="segmented mini kind-toggle">
                <button className={seat.kind === 'human' ? 'active' : ''} onClick={() => update(i, { kind: 'human' })} title="Mensch" aria-label="Mensch">
                  👤
                </button>
                <button className={seat.kind === 'ai' ? 'active' : ''} onClick={() => update(i, { kind: 'ai' })} title="Computergegner" aria-label="Computergegner">
                  🤖
                </button>
              </div>
            </div>
            {seat.kind === 'ai' && (
              <div className="segmented mini level-row">
                {AI_LEVELS.map((l) => (
                  <button key={l} className={seat.level === l ? 'active' : ''} onClick={() => update(i, { level: l })}>
                    {LEVEL_LABEL[l]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}

        <h2>Zahlen auf den Feldern</h2>
        <div className="segmented">
          <button className={!randomNumbers ? 'active' : ''} onClick={() => setRandomNumbers(false)}>Ausgewogen</button>
          <button className={randomNumbers ? 'active' : ''} onClick={() => setRandomNumbers(true)}>Ganz zufällig</button>
        </div>
        <p className="muted small">
          {randomNumbers ? 'Alles ist möglich – z. B. zwei 8er nebeneinander.' : 'Die roten 6er und 8er liegen nie nebeneinander.'}
        </p>

        {active.some((s) => s.kind === 'ai' && s.level === 'ruthless') && <p className="muted small">😈 {RUTHLESS_HINT}</p>}
        {humans === 0 && <p className="error small">Mindestens ein Mensch muss mitspielen.</p>}
        {humans > 1 && <p className="muted small">Mehrere Menschen spielen abwechselnd an diesem Gerät.</p>}

        <button className="primary wide" disabled={humans === 0} onClick={start}>
          Spiel an diesem Gerät starten
        </button>
        <button className="wide" onClick={onOnline}>🌐 Online spielen</button>
        <button className="wide link-btn" onClick={() => setShowRules(true)}>📖 Spielregeln</button>
      </div>
      {showRules && <RulesDialog onClose={() => setShowRules(false)} />}
    </div>
  );
}
