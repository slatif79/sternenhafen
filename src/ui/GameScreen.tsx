import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  actor, canBuild, canBuyDevCard, cardCount, COSTS, LARGEST_FLEET_MIN, legalOutposts,
  legalPirateHexes, legalRoutes, legalSetupOutposts, legalSetupRoutes, legalStations, LONGEST_ROUTE_MIN,
  longestRouteLength, piecesLeft, publicVictoryPoints, victoryBreakdown,
  DEV_CARD_INFO, type Action, type BuildKind, type DevCardType, type GameState, type ResourceCount,
} from '../engine/game';
import { RESOURCES, type Resource } from '../engine/types';
import { BoardView, type Preview } from './BoardView';
import { Dice3D } from './Dice3D';
import { StartRollOverlay } from './StartRoll';
import { atVeryStart } from '../engine/pacing';
import { isSoundOn, setSoundEnabled } from './sound';
import {
  DevCardsDialog, DiscardDialog, StealDialog, TradeDialog, TradeRespondDialog, TradeResultDialog, type TradeDraft,
} from './Dialogs';
import { InfoCard } from './InfoCard';
import { LogDialog, RulesDialog } from './Rules';
import { LEVEL_LABEL } from './SetupScreen';
import { RESOURCE_STYLE } from './theme';

const BUILD_LABEL: Record<BuildKind, string> = { route: 'Straße', outpost: 'Siedlung', station: 'Stadt' };

function Cost({ cost }: { cost: Partial<ResourceCount> }) {
  return (
    <span className="cost">
      {RESOURCES.flatMap((r) => Array.from({ length: cost[r] ?? 0 }, (_, i) => <span key={r + i}>{RESOURCE_STYLE[r].icon}</span>))}
    </span>
  );
}

/** Sonderkarten „Längste Straße“ und „Größte Flotte“ mit Inhaber und eigenem Stand */
function Awards({ game, viewer }: { game: GameState; viewer: number | null }) {
  const cards = [
    {
      key: 'route',
      icon: '🛣️',
      title: 'Längste Straße',
      holder: game.longestRoute,
      rule: `mind. ${LONGEST_ROUTE_MIN} zusammenhängende Straßen`,
      mine: viewer !== null ? `Deine längste Straße: ${longestRouteLength(game, viewer)}` : null,
      best: game.longestRoute !== null ? `Länge ${longestRouteLength(game, game.longestRoute)}` : null,
    },
    {
      key: 'fleet',
      icon: '🛡️',
      title: 'Größte Flotte',
      holder: game.largestFleet,
      rule: `mind. ${LARGEST_FLEET_MIN} gespielte Raumjäger`,
      mine: viewer !== null ? `Deine Raumjäger: ${game.players[viewer].knightsPlayed}` : null,
      best: game.largestFleet !== null ? `${game.players[game.largestFleet].knightsPlayed} Raumjäger` : null,
    },
  ];
  return (
    <div className="awards">
      {cards.map((c) => {
        const holder = c.holder !== null ? game.players[c.holder] : null;
        return (
          <div key={c.key} className={`award-card ${holder ? 'held' : ''}`} style={holder ? { borderColor: holder.color } : undefined}>
            <div className="award-head">
              <span className="award-icon">{c.icon}</span>
              <strong>{c.title}</strong>
              <span className="award-vp">+2 ★</span>
            </div>
            <div className="award-holder">
              {holder ? (
                <>
                  <span className="dot" style={{ background: holder.color }} /> {c.holder === viewer ? 'Du' : holder.name}
                  <span className="muted small"> · {c.best}</span>
                </>
              ) : (
                <span className="muted">Noch frei – {c.rule}</span>
              )}
            </div>
            {c.mine && <div className="muted small">{c.mine}</div>}
          </div>
        );
      })}
    </div>
  );
}

/** Zeiten der Karten-Flug-Animation in ms: Start erst, wenn die Würfel liegen und die Summe steht */
const FLY = { start: 1600, gap: 160, duration: 850 };
let flyerId = 0;

interface Flyer {
  id: number;
  res: Resource;
  mine: boolean;
  x: number;
  y: number;
  dx: number;
  dy: number;
  delay: number;
}

/** Kleine Rohstoffkarten unter den Würfeln (Stapel der Bank mit Restbestand) */
function BankCards({ bank }: { bank: ResourceCount }) {
  return (
    <div className="bank-cards" aria-label="Rohstoffstapel der Bank">
      {RESOURCES.map((r) => (
        <div key={r} className="mini-card" data-bank={r} style={{ borderColor: RESOURCE_STYLE[r].color }} title={`${RESOURCE_STYLE[r].name}: ${bank[r]} im Stapel`}>
          <span>{RESOURCE_STYLE[r].icon}</span>
          <small>{bank[r]}</small>
        </div>
      ))}
    </div>
  );
}

/** Großer Schriftzug beim Spielerwechsel; per `key` bei jedem Wechsel neu eingehängt */
function TurnBanner({ name, color, hidden, you }: { name: string; color: string; hidden: boolean; you?: boolean }) {
  if (hidden) return null;
  return (
    <div className="turn-banner" aria-live="polite">
      {you ? <><span style={{ color }}>Du</span> bist am Zug</> : <><span style={{ color }}>{name}</span> ist am Zug</>}
    </div>
  );
}

export interface GameScreenProps {
  game: GameState;
  /** Aktion ausführen; liefert sofort eine Fehlermeldung oder null (online kommen Fehler über `serverError`) */
  send: (action: Action) => string | null;
  /** Online: der eigene Platz. Lokal nicht gesetzt → Spiel an einem Gerät (mit Übergabe bei mehreren Menschen) */
  seat?: number;
  /** Online: Plätze, die gerade die KI spielt (abwesende Menschen) */
  aiSeats?: number[];
  /** Online: Plätze von Menschen, die gerade nicht verbunden sind */
  offlineSeats?: number[];
  /** Online: Fehlermeldung des Servers, `key` ändert sich bei jeder neuen Meldung */
  serverError?: { key: number; message: string } | null;
  /** Lokal: Umschalter für schnelle Computergegner */
  fast?: { on: boolean; toggle: () => void };
  /** Zusätzliche Anzeige in der Kopfzeile (z. B. Verbindungsstatus) */
  status?: ReactNode;
  onQuit: (force?: boolean) => void;
}

export function GameScreen({ game, send, seat, aiSeats = [], offlineSeats = [], serverError, fast, status, onQuit }: GameScreenProps) {
  const online = seat !== undefined;
  const [mode, setMode] = useState<BuildKind | null>(null);
  const [revealedFor, setRevealedFor] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLog, setShowLog] = useState(false);
  const [showRules, setShowRules] = useState(false);
  // Startwurf nur ganz zu Beginn zeigen (nicht nach einem Wiedereinstieg mitten im Spiel)
  const [startShown, setStartShown] = useState(() => !(game.startRoll && atVeryStart(game)));
  const [dialog, setDialog] = useState<'trade' | 'dev' | null>(null);
  /** Abgelehntes Angebot, das im Handelsfenster weiterbearbeitet wird */
  const [tradeDraft, setTradeDraft] = useState<TradeDraft | null>(null);
  const [soundOn, setSoundOn] = useState(() => isSoundOn());
  const toggleSound = () => setSoundOn((on) => (setSoundEnabled(!on), !on));
  const prevGame = useRef(game);
  const [devShow, setDevShow] = useState<{ key: number; logIdx: number; player: number; card: DevCardType }>();
  const [flyers, setFlyers] = useState<Flyer[]>([]);
  /** Zählt Landungen pro Rohstoff, damit die Handkarte kurz aufleuchtet */
  const [landed, setLanded] = useState<{ key: number; res: Resource[]; at: number }>({ key: 0, res: [], at: 0 });
  const viewerRef = useRef<number | null>(null);
  /**
   * Karten, die noch unterwegs sind: Sie zählen erst, wenn sie gelandet sind (bei der Hand bzw. dem Spieler),
   * und verlassen den Bankstapel erst, wenn sie losfliegen.
   */
  const [unlanded, setUnlanded] = useState<{ id: number; player: number; res: Resource }[]>([]);
  const [undeparted, setUndeparted] = useState<{ id: number; res: Resource }[]>([]);
  /** Gewählter Bauplatz, der noch bestätigt werden muss */
  const [pick, setPick] = useState<{ action: Action; preview: Omit<Preview, 'color'> } | null>(null);

  /** Startet die Flug-Animation: Karte vom Stapel zur eigenen Hand bzw. zum Spielerchip */
  const launchFlyers = (gains: Resource[][]) => {
    const list: Flyer[] = [];
    let n = 0;
    gains.forEach((rs, player) => {
      const mine = player === viewerRef.current;
      const target = mine ? null : document.querySelector(`[data-chip="${player}"]`);
      rs.forEach((r) => {
        const id = ++flyerId;
        const delay = FLY.start + n++ * FLY.gap;
        // Zähler erst ändern, wenn die Karte losfliegt bzw. ankommt
        setUndeparted((u) => [...u, { id, res: r }]);
        setUnlanded((u) => [...u, { id, player, res: r }]);
        setTimeout(() => setUndeparted((u) => u.filter((x) => x.id !== id)), delay);
        setTimeout(() => setUnlanded((u) => u.filter((x) => x.id !== id)), delay + FLY.duration);
        const from = document.querySelector(`[data-bank="${r}"]`)?.getBoundingClientRect();
        const to = (mine ? document.querySelector(`[data-hand="${r}"]`) : target)?.getBoundingClientRect();
        if (!from || !to) return;
        list.push({
          id,
          res: r,
          mine,
          x: from.left,
          y: from.top,
          dx: to.left + to.width / 2 - (from.left + from.width / 2),
          dy: to.top + to.height / 2 - (from.top + from.height / 2),
          delay,
        });
      });
    });
    if (!list.length) return;
    setFlyers((f) => [...f, ...list]);
    const mineRes = list.filter((f) => f.mine).map((f) => f.res);
    if (mineRes.length) setLanded((l) => ({ key: l.key + 1, res: mineRes, at: FLY.start + FLY.duration }));
    const ids = new Set(list.map((f) => f.id));
    const total = FLY.start + n * FLY.gap + FLY.duration + 100;
    setTimeout(() => setFlyers((f) => f.filter((x) => !ids.has(x.id))), total);
  };

  const [flash, setFlash] = useState<{ key: number; vertices: number[]; edges: number[]; hexes: number[]; color: string }>();

  // Änderungen gegenüber dem vorherigen Zustand finden und kurz aufleuchten lassen
  useEffect(() => {
    const prev = prevGame.current;
    prevGame.current = game;
    if (prev === game) return;
    // Neuer Spielstand → eine offene Bau-Auswahl gilt nicht mehr
    setPick(null);
    // Ausgespielte Entwicklungskarte → großer Schriftzug
    for (let i = game.log.length - 1; i >= prev.log.length; i--) {
      const dev = game.logMeta[i]?.devCard;
      if (dev) {
        setDevShow((d) => ({ key: (d?.key ?? 0) + 1, logIdx: i, ...dev }));
        break;
      }
    }
    // Nach Zugwechsel: Bau-Modus und offene Dialoge schließen
    if (prev.current !== game.current || prev.turn !== game.turn) {
      setMode(null);
      setDialog(null);
    }
    // Erträge nach dem Würfeln: Karten fliegen von den Stapeln zu den Spielern
    const added = game.log.length - prev.log.length;
    if (added > 0 && added < 30) {
      const gains: Resource[][] = game.players.map(() => []);
      for (let i = prev.log.length; i < game.log.length; i++) {
        const m = game.logMeta[i];
        if (m?.gain) RESOURCES.forEach((r) => gains[m.who[0]].push(...Array<Resource>(m.gain![r] ?? 0).fill(r)));
      }
      if (gains.some((g) => g.length)) launchFlyers(gains);
    }
    const vertices = game.buildings.flatMap((b, v) =>
      b && (prev.buildings[v]?.owner !== b.owner || prev.buildings[v]?.type !== b.type) ? [v] : []);
    const edges = game.routes.flatMap((o, e) => (o !== null && prev.routes[e] !== o ? [e] : []));
    const hexes = game.board.pirateHex !== prev.board.pirateHex ? [game.board.pirateHex] : [];
    if (vertices.length + edges.length + hexes.length === 0) return;
    const owner = vertices.length ? game.buildings[vertices[0]]!.owner : edges.length ? game.routes[edges[0]]! : prev.current;
    setFlash((f) => ({ key: (f?.key ?? 0) + 1, vertices, edges, hexes, color: game.players[owner].color }));
  }, [game]);

  const acting = actor(game);
  const me = game.players[acting];
  const humanIds = game.players.filter((p) => p.kind === 'human').map((p) => p.id);
  const humans = humanIds.length;
  /** Spielt gerade ein Mensch (und nicht die KI für einen Abwesenden)? */
  const actingHuman = me.kind === 'human' && !aiSeats.includes(acting);
  const ended = game.phase.kind === 'ended';
  const needsHandover = !online && !ended && actingHuman && humans > 1 && revealedFor !== acting;
  /** Darf der Mensch am Gerät gerade etwas tun? */
  const canAct = online ? acting === seat && actingHuman && !ended : actingHuman && !needsHandover && !ended;
  /** Wessen Karten werden unten angezeigt? */
  const viewer = online ? seat : actingHuman ? acting : humans === 1 ? humanIds[0] : revealedFor;
  /** Rohstoffe, wie sie gerade angezeigt werden: noch fliegende Karten zählen noch nicht */
  const shownRes = (p: number): ResourceCount => {
    const res = { ...game.players[p].resources };
    unlanded.forEach((u) => u.player === p && (res[u.res] = Math.max(0, res[u.res] - 1)));
    return res;
  };
  const shownCount = (p: number) => Math.max(0, cardCount(game.players[p]) - unlanded.filter((u) => u.player === p).length);
  const shownBank = { ...game.bank };
  undeparted.forEach((u) => (shownBank[u.res] += 1));
  const viewerRes = viewer === null || needsHandover ? null : shownRes(viewer);
  viewerRef.current = viewerRes ? viewer : null;
  const colors = game.players.map((p) => p.color);
  const ph = game.phase;
  const pending = ph.kind === 'main' ? ph.pending : null;
  const idle = ph.kind === 'main' && ph.pending.kind === 'none';

  const dispatch = (action: Action) => {
    const err = send(action);
    setError(err);
    if (!err && action.type === 'proposeTrade') setDialog(null);
  };

  // Vorbelegung gilt nur für das nächste Öffnen des Handelsfensters
  useEffect(() => {
    if (dialog !== 'trade') setTradeDraft(null);
  }, [dialog]);

  // Bau-Modus beenden, sobald nichts mehr davon gebaut werden kann
  useEffect(() => {
    if (mode && !canBuild(game, mode)) setMode(null);
  }, [game, mode]);

  // Fehlermeldungen des Servers anzeigen
  useEffect(() => {
    if (serverError) setError(serverError.message);
  }, [serverError]);

  // Welche Plätze sind gerade antippbar?
  const targets = useMemo(() => {
    const none = { v: [] as number[], e: [] as number[], h: [] as number[] };
    if (!canAct) return none;
    if (ph.kind === 'setup') {
      return ph.awaiting === 'outpost' ? { ...none, v: legalSetupOutposts(game) } : { ...none, e: legalSetupRoutes(game) };
    }
    if (ph.kind !== 'main') return none;
    if (ph.pending.kind === 'movePirate') return { ...none, h: legalPirateHexes(game) };
    if (ph.pending.kind === 'freeRoutes') return { ...none, e: legalRoutes(game, game.current) };
    if (ph.pending.kind === 'none' && mode && canBuild(game, mode)) {
      if (mode === 'route') return { ...none, e: legalRoutes(game, game.current) };
      return { ...none, v: mode === 'outpost' ? legalOutposts(game, game.current) : legalStations(game, game.current) };
    }
    return none;
  }, [game, ph, mode, canAct]);

  // Schutz vor versehentlichem Verlassen/Neuladen während eines laufenden Spiels (online kann man wieder einsteigen)
  useEffect(() => {
    if (ended || online) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [ended, online]);

  // Bauplatz antippen wählt ihn nur aus; gebaut wird erst nach Bestätigung (oder zweitem Antippen)
  const choose = (action: Action, preview: Omit<Preview, 'color'>) => {
    const same = pick && pick.preview.vertex === preview.vertex && pick.preview.edge === preview.edge;
    if (same) confirmPick();
    else setPick({ action, preview });
  };
  const confirmPick = () => {
    if (!pick) return;
    setPick(null);
    dispatch(pick.action);
  };
  const onVertexTap = (v: number) => {
    if (ph.kind === 'setup') choose({ type: 'placeSetupOutpost', vertex: v }, { type: 'outpost', vertex: v });
    else if (mode === 'outpost' || mode === 'station') choose({ type: 'build', kind: mode, vertex: v }, { type: mode, vertex: v });
  };
  const onEdgeTap = (e: number) => {
    if (ph.kind === 'setup') choose({ type: 'placeSetupRoute', edge: e }, { type: 'route', edge: e });
    else choose({ type: 'build', kind: 'route', edge: e }, { type: 'route', edge: e });
  };
  // Bau-Modus gewechselt → Auswahl verwerfen
  useEffect(() => setPick(null), [mode]);
  const onHexTap = (h: number) => dispatch({ type: 'movePirate', hex: h });

  const hint = (() => {
    if (!canAct && !ended) {
      const bot = actingHuman ? '' : ' 🤖';
      if (pending?.kind === 'discard') return `wirft Karten ab …${bot}`;
      if (pending?.kind === 'trade') return (acting === pending.from ? 'wählt einen Handel …' : 'prüft das Angebot …') + bot;
      return `ist am Zug …${bot}`;
    }
    if (ph.kind === 'setup') {
      const round = ph.step < game.players.length ? 'erste' : 'zweite';
      return ph.awaiting === 'outpost'
        ? `Setze deine ${round} Siedlung.`
        : 'Setze eine Straße an die neue Siedlung.';
    }
    if (!pending) return '';
    switch (pending.kind) {
      case 'discard': return `Wirf ${pending.amounts[acting]} Karten ab.`;
      case 'movePirate': return 'Tippe auf ein Feld, um das Piratenschiff 🏴‍☠️ zu versetzen.';
      case 'steal': return 'Wähle, wen du beraubst.';
      case 'freeRoutes': return `Baue noch ${pending.left} kostenlose Straße${pending.left > 1 ? 'n' : ''}.`;
      case 'trade':
        return acting === pending.from
          ? 'Alle haben geantwortet – wähle einen Handel.'
          : `Antworte auf das Angebot von ${game.players[pending.from].name}.`;
    }
    if (ph.kind === 'main' && !ph.rolled) return 'Würfle, um deinen Zug zu beginnen.';
    if (mode) return `Tippe auf einen markierten Platz für: ${BUILD_LABEL[mode]}.`;
    return 'Baue, handle oder beende deinen Zug.';
  })();

  // Verlauf: die letzten 3 Ereignisse, die den Spieler am Gerät betreffen, darunter die letzte Aktion
  const logText = (i: number) => (viewerRes && viewer !== null ? game.logMeta[i]?.you?.[viewer] : undefined) ?? game.log[i];
  const lastIdx = game.log.length - 1;
  const mineIdx: number[] = [];
  if (viewerRes && viewer !== null) {
    for (let i = lastIdx - 1; i >= 0 && mineIdx.length < 3; i--) {
      if (game.logMeta[i]?.who.includes(viewer)) mineIdx.unshift(i);
    }
  }
  const left = piecesLeft(game, game.current);
  const devCount = game.players[game.current].devCards.length;

  return (
    <div className="app">
      {/* Spielerleiste */}
      <header className="players">
        {game.players.map((p) => (
          <div key={p.id} data-chip={p.id} className={`player-chip ${p.id === game.current ? 'current' : ''}`} style={{ borderColor: p.color }}>
            <span className="dot" style={{ background: p.color }} />
            <span className="pname">{p.kind === 'ai' ? '🤖 ' : ''}{p.name}</span>
            {offlineSeats.includes(p.id) && (
              <span className="cards" title={aiSeats.includes(p.id) ? 'Nicht verbunden – die KI spielt solange' : 'Nicht verbunden'}>
                {aiSeats.includes(p.id) ? '📴🤖' : '📴'}
              </span>
            )}
            {p.kind === 'ai' && <span className="level-tag">{LEVEL_LABEL[p.level]}</span>}
            <span className="vp" title="Siegpunkte (sichtbar)">★ {publicVictoryPoints(game, p.id)}</span>
            <span className="cards" title="Rohstoffkarten">🂠 {shownCount(p.id)}</span>
            {p.knightsPlayed > 0 && <span className="cards" title="Gespielte Raumjäger">🚀 {p.knightsPlayed}</span>}
            {game.longestRoute === p.id && <span className="award" title={`Längste Straße (ab ${LONGEST_ROUTE_MIN}) +2`}>🛣️</span>}
            {game.largestFleet === p.id && <span className="award" title={`Größte Flotte (ab ${LARGEST_FLEET_MIN}) +2`}>🛡️</span>}
          </div>
        ))}
        <button className={`icon-btn ${soundOn ? '' : 'off'}`} onClick={toggleSound} title={soundOn ? 'Ton aus' : 'Ton an'} aria-label={soundOn ? 'Ton aus' : 'Ton an'}>
          {soundOn ? '🔊' : '🔇'}
        </button>
        {status}
        {fast && humans < game.players.length && (
          <button className={`icon-btn ${fast.on ? 'active' : ''}`} onClick={fast.toggle} title="KI-Tempo" aria-label="KI-Tempo umschalten">
            {fast.on ? '⏩' : '▶︎'}
          </button>
        )}
        <button className="icon-btn" onClick={() => setShowRules(true)} title="Spielregeln" aria-label="Spielregeln">?</button>
        <button className="icon-btn" onClick={() => onQuit()} aria-label="Spiel verlassen" title="Spiel verlassen">✕</button>
      </header>

      <main className="main">
        <InfoCard resources={viewerRes} />
        <div className="board-area">
        <BoardView
          board={game.board}
          buildings={game.buildings}
          routes={game.routes}
          colors={colors}
          targetVertices={targets.v}
          targetEdges={targets.e}
          targetHexes={targets.h}
          activeColor={me.color}
          onVertexTap={onVertexTap}
          onEdgeTap={onEdgeTap}
          onHexTap={onHexTap}
          flash={flash}
          preview={pick && canAct ? { ...pick.preview, color: me.color } : null}
        />
        {pick && canAct && (
          <div className="confirm-bar">
            <span>
              {pick.preview.type === 'route' ? 'Straße' : pick.preview.type === 'station' ? 'Stadt' : 'Siedlung'} hier{' '}
              {ph.kind === 'setup' ? 'setzen' : 'bauen'}?
            </span>
            <button className="primary" onClick={confirmPick}>✓ {ph.kind === 'setup' ? 'Setzen' : 'Bauen'}</button>
            <button onClick={() => setPick(null)} aria-label="Auswahl verwerfen">✕</button>
          </div>
        )}
        <div className="dice-corner">
          {game.dice && <Dice3D key={game.turn} dice={game.dice} rollKey={game.turn} />}
          <BankCards bank={shownBank} />
        </div>
        {devShow && (
          <div key={devShow.key} className="dev-banner" style={{ borderColor: game.players[devShow.player].color }} aria-live="polite">
            <div className="dev-banner-title">
              <span className="dev-banner-icon">{DEV_CARD_INFO[devShow.card].icon}</span> {DEV_CARD_INFO[devShow.card].name}
            </div>
            <div className="dev-banner-text">{logText(devShow.logIdx)}</div>
          </div>
        )}
        <TurnBanner key={`${ph.kind}-${game.turn}-${game.current}`} name={game.players[game.current].name} color={game.players[game.current].color} hidden={ended} you={online && game.current === seat} />
        </div>
      </main>

      {/* Aktionsleiste */}
      <footer className="panel">
        <div className="status-line">
          <span className="dot" style={{ background: me.color }} />
          <strong>{me.name}:</strong>&nbsp;<span className={error ? 'error' : ''}>{error ?? hint}</span>
        </div>
        <button className="log-box" onClick={() => setShowLog((v) => !v)} title="Ganzen Verlauf anzeigen">
          {mineIdx.length > 0 && (
            <span className="log-mine">
              {mineIdx.map((i) => <span key={i}>{logText(i)}</span>)}
            </span>
          )}
          <span className="log-last">
            {logText(lastIdx)} <span className="muted">· Verlauf</span>
          </span>
        </button>

        {viewerRes && (
          <div className="hand">
            {RESOURCES.map((r) => (
              <div
                key={landed.res.includes(r) ? `${r}-${landed.key}` : r}
                data-hand={r}
                className={`card ${viewerRes[r] === 0 ? 'empty' : ''} ${landed.res.includes(r) ? 'got' : ''}`}
                style={{ borderColor: RESOURCE_STYLE[r].color, animationDelay: `${landed.at}ms` }}
              >
                <span className="card-icon">{RESOURCE_STYLE[r].icon}</span>
                <span className="card-count">{viewerRes[r]}</span>
                <span className="card-name">{RESOURCE_STYLE[r].name}</span>
              </div>
            ))}
          </div>
        )}

        {ph.kind === 'main' && idle && canAct && (
          <div className="actions">
            {!ph.rolled ? (
              <>
                <button className="primary span3" onClick={() => dispatch({ type: 'roll' })}>🎲 Würfeln</button>
                <button onClick={() => setDialog('dev')}>🃏 {devCount}</button>
              </>
            ) : (
              <>
                {(['route', 'outpost', 'station'] as BuildKind[]).map((k) => (
                  <button
                    key={k}
                    className={`build-btn ${mode === k ? 'active' : ''}`}
                    disabled={!canBuild(game, k)}
                    onClick={() => setMode((m) => (m === k ? null : k))}
                  >
                    <span>{BUILD_LABEL[k]} <span className="muted small">({left[k]})</span></span>
                    <Cost cost={COSTS[k]} />
                  </button>
                ))}
                <button className="build-btn" disabled={!canBuyDevCard(game)} onClick={() => dispatch({ type: 'buyDevCard' })}>
                  <span>Karte <span className="muted small">({game.deck.length})</span></span>
                  <Cost cost={COSTS.devCard} />
                </button>
                <button onClick={() => { setMode(null); setDialog('trade'); }}>⇄ Handel</button>
                <button onClick={() => { setMode(null); setDialog('dev'); }}>🃏 Karten ({devCount})</button>
                <button className="primary span2" onClick={() => dispatch({ type: 'endTurn' })}>Zug beenden</button>
              </>
            )}
          </div>
        )}

        <Awards game={game} viewer={viewerRes ? viewer : null} />
      </footer>

      {/* Fliegende Rohstoffkarten */}
      <div className="flyers" aria-hidden="true">
        {flyers.map((f) => (
          <div
            key={f.id}
            className={`mini-card flyer ${f.mine ? 'mine' : ''}`}
            style={{
              left: f.x,
              top: f.y,
              borderColor: RESOURCE_STYLE[f.res].color,
              animationDelay: `${f.delay}ms`,
              animationDuration: `${FLY.duration}ms`,
              '--dx': `${f.dx}px`,
              '--dy': `${f.dy}px`,
            } as React.CSSProperties}
          >
            <span>{RESOURCE_STYLE[f.res].icon}</span>
          </div>
        ))}
      </div>

      {/* Dialoge */}
      {canAct && pending?.kind === 'discard' && (
        <DiscardDialog key={acting} game={game} player={acting} need={pending.amounts[acting]} dispatch={dispatch} />
      )}
      {canAct && pending?.kind === 'steal' && (
        <StealDialog game={game} victims={pending.victims} dispatch={dispatch} />
      )}
      {canAct && pending?.kind === 'trade' && acting !== pending.from && (
        <TradeRespondDialog key={acting} game={game} offer={pending} player={acting} dispatch={dispatch} />
      )}
      {canAct && pending?.kind === 'trade' && acting === pending.from && (
        <TradeResultDialog
          game={game}
          offer={pending}
          dispatch={dispatch}
          onAdjust={(draft) => {
            setTradeDraft(draft);
            setDialog('trade');
            dispatch({ type: 'cancelTrade' });
          }}
        />
      )}
      {canAct && idle && dialog === 'trade' && (
        <TradeDialog key={tradeDraft ? JSON.stringify(tradeDraft) : 'neu'} game={game} dispatch={dispatch} draft={tradeDraft} onClose={() => setDialog(null)} />
      )}
      {canAct && idle && dialog === 'dev' && (
        <DevCardsDialog game={game} dispatch={dispatch} onClose={() => setDialog(null)} />
      )}

      {showLog && <LogDialog game={game} onClose={() => setShowLog(false)} />}
      {showRules && <RulesDialog onClose={() => setShowRules(false)} />}

      {!startShown && game.startRoll && atVeryStart(game) && (
        <StartRollOverlay game={game} viewer={online ? seat : humans === 1 ? humanIds[0] : null} onDone={() => setStartShown(true)} />
      )}

      {startShown && needsHandover && (
        <div className="overlay">
          <div className="overlay-card">
            <span className="big-dot" style={{ background: me.color }} />
            <h2>{me.name} ist dran</h2>
            <p className="muted">
              {pending?.kind === 'discard'
                ? `${me.name} muss wegen der 7 Karten abwerfen. Gib das Gerät weiter.`
                : pending?.kind === 'trade' && acting !== pending.from
                  ? `${game.players[pending.from].name} hat ein Handelsangebot für ${me.name}. Gib das Gerät weiter.`
                  : pending?.kind === 'trade'
                    ? `Alle haben geantwortet. Gib das Gerät zurück an ${me.name}.`
                    : `Gib das Gerät an ${me.name} weiter. Die Karten werden erst danach angezeigt.`}
            </p>
            <button className="primary wide" onClick={() => setRevealedFor(acting)}>
              Ich bin {me.name}
            </button>
          </div>
        </div>
      )}

      {ph.kind === 'ended' && (
        <div className="overlay">
          <div className="overlay-card">
            <div className="trophy">🏆</div>
            <h2>{game.players[ph.winner].name} gewinnt!</h2>
            <p className="muted">In Zug {game.turn}. So setzen sich die Punkte zusammen:</p>
            <table className="results-table">
              <thead>
                <tr>
                  <th />
                  <th title="Siedlungen (je 1 ★)">🏠<small>Siedl.</small></th>
                  <th title="Städte (je 2 ★)">🏙️<small>Städte</small></th>
                  <th title="Längste Straße (2 ★)">🛣️<small>Straße</small></th>
                  <th title="Größte Flotte (2 ★)">🛡️<small>Flotte</small></th>
                  <th title="Artefakte (je 1 ★)">🏺<small>Artef.</small></th>
                  <th title="Summe">★</th>
                </tr>
              </thead>
              <tbody>
                {[...game.players]
                  .map((p) => ({ p, b: victoryBreakdown(game, p.id) }))
                  .sort((x, y) => y.b.total - x.b.total)
                  .map(({ p, b }) => (
                    <tr key={p.id} className={p.id === ph.winner ? 'winner' : ''}>
                      <th scope="row">
                        <span className="dot" style={{ background: p.color }} /> {p.name}
                      </th>
                      <td title={`${b.settlements} Siedlungen`}>{b.settlements || '–'}</td>
                      <td title={`${b.cities} Städte × 2`}>{b.cities ? b.cities * 2 : '–'}{b.cities > 0 && <small> ({b.cities})</small>}</td>
                      <td>{b.longestRoute || '–'}</td>
                      <td>{b.largestFleet || '–'}</td>
                      <td>{b.artifacts || '–'}</td>
                      <td className="total">{b.total}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <button className="primary wide" onClick={() => onQuit(true)}>Neues Spiel</button>
          </div>
        </div>
      )}
    </div>
  );
}
