// Zufällige Erzeugung des Spielbretts: Felder, Zahlenchips, Häfen.

import { buildTopology, type Topology } from './geometry';
import { createRng, shuffle } from './rng';
import type { Board, Harbor, HarborKind, Terrain, Tile } from './types';

export const TOPOLOGY: Topology = buildTopology(2);

const TERRAIN_POOL: Terrain[] = [
  ...Array<Terrain>(4).fill('biodome'),
  ...Array<Terrain>(4).fill('icefield'),
  ...Array<Terrain>(3).fill('gascloud'), // Lehm
  ...Array<Terrain>(3).fill('asteroid'), // Erz
  ...Array<Terrain>(4).fill('nebula'), // Holz
  'void',
];

const NUMBER_POOL = [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];

const HARBOR_POOL: HarborKind[] = ['any', 'any', 'any', 'any', 'ore', 'ice', 'crystal', 'food', 'fuel'];

/**
 * Küstenkanten nach dem Wasserfeld gruppiert, an dem sie liegen – reihum um die Insel.
 * Der Wasserring hat 18 Felder: 6 Ecken mit 1 Küstenkante, 12 Seiten mit 2.
 */
export function waterRing(topo: Topology = TOPOLOGY): number[][] {
  const groups = new Map<string, { angle: number; edges: number[] }>();
  for (const id of topo.coastEdges) {
    const e = topo.edges[id];
    const land = topo.hexes[e.hexes[0]];
    const a = topo.vertices[e.a];
    const b = topo.vertices[e.b];
    // Mittelpunkt des Wasserfelds: Landfeld an der Kante gespiegelt
    const wx = a.x + b.x - land.x;
    const wy = a.y + b.y - land.y;
    const key = `${wx.toFixed(2)},${wy.toFixed(2)}`;
    const g = groups.get(key) ?? { angle: Math.atan2(wy, wx), edges: [] };
    g.edges.push(id);
    groups.set(key, g);
  }
  return [...groups.values()].sort((p, q) => p.angle - q.angle).map((g) => g.edges);
}

const WATER_RING = waterRing();

const isHot = (n: number | null) => n === 6 || n === 8;

/** 6 und 8 dürfen nicht auf benachbarten Feldern liegen. */
export function hotNumbersSeparated(tiles: Tile[], topo: Topology = TOPOLOGY): boolean {
  return tiles.every(
    (t) => !isHot(t.number) || topo.hexes[t.hexId].neighbors.every((n) => !isHot(tiles[n].number)),
  );
}

export interface BoardOptions {
  /** Zahlenchips ganz zufällig verteilen (6 und 8 dürfen dann auch nebeneinander liegen) */
  randomNumbers?: boolean;
}

export function generateBoard(seed: number, opts: BoardOptions = {}): Board {
  const rng = createRng(seed);
  const topo = TOPOLOGY;

  let tiles: Tile[] = [];
  for (let attempt = 0; attempt < 1000; attempt++) {
    const terrains = shuffle(TERRAIN_POOL, rng);
    const numbers = shuffle(NUMBER_POOL, rng);
    let n = 0;
    tiles = terrains.map((terrain, hexId) => ({
      hexId,
      terrain,
      number: terrain === 'void' ? null : numbers[n++],
    }));
    if (opts.randomNumbers || hotNumbersSeparated(tiles, topo)) break;
  }

  const kinds = shuffle(HARBOR_POOL, rng);
  // Jedes zweite Wasserfeld bekommt einen Hafen – so liegt zwischen zwei Häfen immer ein freies Wasserfeld
  const parity = rng() < 0.5 ? 0 : 1;
  const harbors: Harbor[] = WATER_RING.filter((_, i) => i % 2 === parity).map((group, i) => ({
    edgeId: group[Math.floor(rng() * group.length)],
    kind: kinds[i],
  }));

  const pirateHex = tiles.find((t) => t.terrain === 'void')!.hexId;
  return { seed, tiles, harbors, pirateHex };
}

/** Wahrscheinlichkeitspunkte eines Zahlenchips (2/12 → 1 … 6/8 → 5). */
export function pips(n: number | null): number {
  return n === null ? 0 : 6 - Math.abs(7 - n);
}
