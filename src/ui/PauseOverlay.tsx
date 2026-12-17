import { useEffect, useState } from 'react';
import { PLAYER_COLORS } from '../engine/game';
import type { RoomInfo } from '../online/protocol';

/** „Ben“, „Ben und Cleo“, „Ben, Cleo und Dora“ */
const listNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} und ${names[names.length - 1]}`;

/** Zählt ab dem Eintreffen der Servermeldung herunter (unabhängig von der Uhr des Geräts) */
function Countdown({ ms }: { ms: number }) {
  const [left, setLeft] = useState(ms);
  useEffect(() => {
    const end = Date.now() + ms;
    const t = setInterval(() => setLeft(Math.max(0, end - Date.now())), 100);
    return () => clearInterval(t);
  }, [ms]);
  return <div className="pause-count" aria-live="polite">{Math.max(1, Math.ceil(left / 1000))}</div>;
}

/** Liegt während einer Pause über dem (weiter sichtbaren) Spielfeld */
export function PauseOverlay({ room, seat, connected, onPause, onResume, onLeave }: {
  room: RoomInfo;
  seat: number;
  /** Steht die eigene Verbindung zum Server? */
  connected: boolean;
  onPause: () => void;
  onResume: (without: boolean) => void;
  onLeave: () => void;
}) {
  const pause = room.pause;
  if (!pause) return null;
  const humans = room.seats.map((s, i) => ({ ...s, i })).filter((s) => s.i < room.count && s.kind === 'human');
  const missing = humans.filter((s) => !s.connected && !s.aiPlaying && s.i !== seat);
  const names = listNames(missing.map((s) => s.name));

  return (
    <div className="overlay pause-overlay">
      <div className="overlay-card" role="dialog" aria-label="Spielpause">
        {pause.resumeIn !== null ? (
          <>
            <h2>Gleich geht es weiter</h2>
            <Countdown ms={pause.resumeIn} />
            {room.pausesAllowed && <button className="wide" disabled={!connected} onClick={onPause}>⏸ Doch noch warten</button>}
          </>
        ) : (
          <>
            <div className="pause-icon">⏸</div>
            <h2>
              {pause.by === null ? 'Das Spiel ist pausiert' : pause.by === seat ? 'Du hast das Spiel pausiert' : `${room.seats[pause.by].name} hat das Spiel pausiert`}
            </h2>
            <p className="muted small">
              {pause.by === null && 'Es waren alle Spieler weg. '}
              Der Spielstand ist gespeichert. Du kannst die Seite schließen und später wiederkommen.
            </p>
            <ul className="pause-players">
              {humans.map((s) => (
                <li key={s.i}>
                  <span className="dot" style={{ background: PLAYER_COLORS[s.i] }} />
                  <span className="pause-name">{s.name}{s.i === seat && <span className="muted"> (du)</span>}</span>
                  {s.connected || s.i === seat ? <span className="ok">da</span> : <span className="muted">{s.aiPlaying ? 'KI spielt' : 'nicht da'}</span>}
                </li>
              ))}
            </ul>
            <button className="primary wide" disabled={!connected || missing.length > 0} onClick={() => onResume(false)}>
              {missing.length ? `Warte auf ${names} …` : '▶ Weiterspielen'}
            </button>
            {missing.length > 0 && (
              <>
                <button className="wide" disabled={!connected} onClick={() => onResume(true)}>Ohne {names} weiterspielen</button>
                <p className="muted small">Dann spielt die KI für {names}, bis {missing.length > 1 ? 'sie zurück sind' : `${names} zurück ist`}.</p>
              </>
            )}
            <button className="wide link-btn" onClick={onLeave}>← Zur Startseite</button>
          </>
        )}
        {!connected && <p className="error small">Verbindung unterbrochen – verbinde neu …</p>}
      </div>
    </div>
  );
}
