import { useEffect, type CSSProperties } from 'react';
import { playDiceSound } from './sound';

/** Augen-Positionen im 3×3-Raster (Index 0–8, zeilenweise) */
const PIPS: Record<number, number[]> = {
  1: [4],
  2: [2, 6],
  3: [2, 4, 6],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/** Welche Seite liegt wo am Würfel (Gegenseiten ergeben 7) */
const FACES: { value: number; cls: string }[] = [
  { value: 1, cls: 'front' },
  { value: 6, cls: 'back' },
  { value: 3, cls: 'right' },
  { value: 4, cls: 'left' },
  { value: 2, cls: 'top' },
  { value: 5, cls: 'bottom' },
];

/** Drehung, die die Seite mit `value` nach vorne bringt: [x, y] in Grad */
const SHOW: Record<number, [number, number]> = {
  1: [0, 0],
  6: [0, 180],
  3: [0, -90],
  4: [0, 90],
  2: [-90, 0],
  5: [90, 0],
};

function Die({ value, spin, delay }: { value: number; spin: [number, number, number]; delay: number }) {
  const [x, y] = SHOW[value];
  const style = {
    '--final': `rotateX(${x + spin[0] * 360}deg) rotateY(${y + spin[1] * 360}deg) rotateZ(${spin[2] * 360}deg)`,
    animationDelay: `${delay}ms`,
  } as CSSProperties;
  return (
    <div className="die3d-wrap" style={{ animationDelay: `${delay}ms` }}>
      <div className="die3d" style={style}>
        {FACES.map((f) => (
          <div key={f.cls} className={`die3d-face ${f.cls}`}>
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className={PIPS[f.value].includes(i) ? 'pip on' : 'pip'} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Zwei rollende Würfel in CSS-3D. Über `rollKey` neu einhängen, damit die
 * Animation bei jedem Wurf von vorn beginnt.
 */
export function Dice3D({ dice, rollKey }: { dice: [number, number]; rollKey: number }) {
  // Drehungen aus dem Schlüssel ableiten: zufällig wirkend, aber stabil beim Neu-Rendern
  const a = (rollKey * 7) % 3;
  const b = (rollKey * 5) % 2;
  const sum = dice[0] + dice[1];
  useEffect(() => playDiceSound(), []);
  return (
    <div className={`dice ${sum === 7 ? 'seven' : ''}`} aria-label={`Wurf: ${dice[0]} + ${dice[1]} = ${sum}`}>
      <Die value={dice[0]} spin={[2 + a, 2 + b, 0]} delay={0} />
      <Die value={dice[1]} spin={[2 + b, 3 - a, 1]} delay={90} />
      <strong className="dice-sum">{sum}</strong>
    </div>
  );
}
