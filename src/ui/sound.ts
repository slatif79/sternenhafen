/** Soundeffekte (Würfeln). Ein/Aus wird im Browser gespeichert. */
const KEY = 'sternenhafen.sound';
let enabled = localStorage.getItem(KEY) !== '0';
/** Vorab geladen, damit der Ton ohne Verzögerung startet */
const dice = new Audio('sounds/wuerfel.mp3');
dice.preload = 'auto';

export const isSoundOn = () => enabled;

export function setSoundEnabled(on: boolean) {
  enabled = on;
  localStorage.setItem(KEY, on ? '1' : '0');
}

export function playDiceSound() {
  if (!enabled) return;
  dice.currentTime = 0;
  // Browser blockieren Ton ohne vorherige Nutzeraktion – dann eben still
  dice.play().catch(() => {});
}
