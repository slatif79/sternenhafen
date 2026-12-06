import { useEffect, useRef, useState } from 'react';
import type { GameState } from '../engine/game';
import { START_ROLL_TIMING } from '../engine/pacing';
import { Dice3D } from './Dice3D';

/**
 * Zu Spielbeginn: Alle würfeln nacheinander, wer die höchste Summe hat, beginnt.
 * Bei Gleichstand wird gestochen. Schließt sich nach dem Ergebnis von selbst.
 */
export function StartRollOverlay({ game, viewer, onDone }: { game: GameState; viewer: number | null; onDone: () => void }) {
  const sr = game.startRoll!;
  const rolls = sr.rounds.flatMap((round, r) => round.flatMap((d, p) => (d ? [{ round: r, player: p, dice: d }] : [])));
  const [shown, setShown] = useState(0);
  const done = shown >= rolls.length;
  // onDone kommt bei jedem Rendern neu – nicht als Abhängigkeit, sonst starten die Zeitgeber ständig neu
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    if (done) {
      const t = setTimeout(() => doneRef.current(), START_ROLL_TIMING.result);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => setShown((n) => n + 1), shown === 0 ? START_ROLL_TIMING.first : START_ROLL_TIMING.each);
    return () => clearTimeout(t);
  }, [shown, done]);

  const starter = game.players[sr.starter];
  return (
    <div className="overlay start-roll" onClick={done ? onDone : undefined}>
      <div className="overlay-card">
        <h2>🎲 Wer fängt an?</h2>
        <p className="muted small">Die höchste Augensumme beginnt. Bei Gleichstand wird nochmal gewürfelt.</p>
        {sr.rounds.map((round, r) => {
          const visible = rolls.slice(0, shown).filter((x) => x.round === r);
          if (r > 0 && visible.length === 0) return null;
          return (
            <div key={r} className="start-round">
              {r > 0 && <div className="muted small start-round-title">Gleichstand – Stechen</div>}
              {round.map((d, p) =>
                d ? (
                  <div key={p} className={`start-row ${done && p === sr.starter && r === sr.rounds.length - 1 ? 'winner' : ''}`}>
                    <span className="dot" style={{ background: game.players[p].color }} />
                    <span className="start-name">{p === viewer ? 'Du' : game.players[p].name}</span>
                    {visible.some((x) => x.player === p) ? (
                      <Dice3D dice={d} rollKey={r * 10 + p + 1} />
                    ) : (
                      <span className="muted small start-wait">…</span>
                    )}
                  </div>
                ) : null,
              )}
            </div>
          );
        })}
        {done && (
          <>
            <h2 className="start-result">
              <span style={{ color: starter.color }}>{sr.starter === viewer ? 'Du' : starter.name}</span>{' '}
              {sr.starter === viewer ? 'beginnst!' : 'beginnt!'}
            </h2>
            <button className="primary wide" onClick={onDone}>Los geht's</button>
          </>
        )}
      </div>
    </div>
  );
}
