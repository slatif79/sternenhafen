# ✦ Siedler der Insel

Ein Aufbau- und Handelsspiel für 2–4 Spieler – im Browser, am Handy per Touch, gegen Computergegner, mit mehreren Menschen an einem Gerät oder online über das Internet.

**Spielen:** https://slatif79.github.io/sternenhafen/

## Spielprinzip

Baue Straßen, Siedlungen und Städte auf einer zufälligen Insel aus Wald, Lehmgruben, Weiden, Ackerland, Gebirge und Wüste. Würfle um Rohstoffe, handle mit Bank, Häfen und Mitspielern, nutze Entwicklungskarten und weiche dem Piratenschiff aus. Wer zuerst 10 Siegpunkte hat, gewinnt. Die vollständigen Regeln gibt es im Spiel unter „?“.

- 2–4 Spieler, beliebig gemischt aus Menschen und KI (Leicht / Mittel / Schwer)
- Mehrere Menschen spielen abwechselnd an einem Gerät (mit Übergabe-Bildschirm)
- Spielerhandel mit Angeboten, Gegenangeboten und Annahme
- Online-Modus: Raum mit Code/Link anlegen, Mitspieler treten über das Internet bei; freie Plätze und Abwesende übernimmt die KI

## Entwicklung

```bash
npm install
npm run dev      # Entwicklungsserver
npm test         # Regel- und KI-Tests (Vitest)
npm run build    # statischer Build nach dist/
npm run server:dev     # Online-Server lokal (Cloudflare Worker, Port 8787)
npm run server:deploy  # Online-Server bei Cloudflare veröffentlichen
```

Aufbau:

- `src/engine/` – Spiellogik ohne UI: Brett & Topologie, Regeln (`game.ts`, rein funktional über `applyAction`), Computergegner (`ai.ts`)
- `src/ui/` – React-Oberfläche (SVG-Brett mit Zoom/Pan, Dialoge, Startbildschirm, Online-Lobby)
- `src/online/` – Online-Modus: Nachrichtenformat, Raum-Logik (testbar), Verbindung im Browser
- `server/` – Cloudflare Worker mit einem Durable Object pro Spielraum

Jeder Push auf `main` wird per GitHub Actions getestet, gebaut und auf GitHub Pages veröffentlicht.
