import type { HarborKind, Resource, Terrain } from '../engine/types';

/** Bilder liegen in public/tiles (erzeugt mit scripts/make-tiles.py). */
export const TERRAIN_STYLE: Record<Terrain, { name: string; color: string; icon: string; image: string }> = {
  asteroid: { name: 'Gebirge', color: '#8f9196', icon: '🪨', image: 'tiles/erz.webp' },
  icefield: { name: 'Weide', color: '#8bc34a', icon: '🐑', image: 'tiles/wolle.webp' },
  nebula: { name: 'Wald', color: '#3f8a3a', icon: '🪵', image: 'tiles/holz.webp' },
  biodome: { name: 'Ackerland', color: '#e5bd3a', icon: '🌾', image: 'tiles/getreide.webp' },
  gascloud: { name: 'Lehmgrube', color: '#b8582f', icon: '🧱', image: 'tiles/lehm.webp' },
  void: { name: 'Wüste', color: '#d9b36c', icon: '', image: 'tiles/wueste.webp' },
};

export const RESOURCE_STYLE: Record<Resource, { name: string; icon: string; color: string }> = {
  ore: { name: 'Erz', icon: '🪨', color: TERRAIN_STYLE.asteroid.color },
  ice: { name: 'Wolle', icon: '🐑', color: TERRAIN_STYLE.icefield.color },
  crystal: { name: 'Holz', icon: '🪵', color: TERRAIN_STYLE.nebula.color },
  food: { name: 'Getreide', icon: '🌾', color: TERRAIN_STYLE.biodome.color },
  fuel: { name: 'Lehm', icon: '🧱', color: TERRAIN_STYLE.gascloud.color },
};

export function harborLabel(kind: HarborKind): { ratio: string; icon: string } {
  return kind === 'any' ? { ratio: '3:1', icon: '' } : { ratio: '2:1', icon: RESOURCE_STYLE[kind].icon };
}
