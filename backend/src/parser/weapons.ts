import type { WeaponClass } from '../types';

// The parser keeps only the shots of these weapons, so a change here changes its output:
// bump MATCH_DATA_VERSION (parser/constants.ts) with it.
export const WEAPON_CLASSES: Record<WeaponClass, string[]> = {
  rifle: ['ak47', 'm4a1', 'm4a1_silencer', 'famas', 'galilar', 'aug', 'sg556'],
  sniper: ['awp', 'ssg08'],
  pistol: [
    'glock',
    'hkp2000',
    'usp_silencer',
    'p250',
    'fiveseven',
    'tec9',
    'cz75a',
    'deagle',
    'revolver',
    'elite',
  ],
  smg: ['mac10', 'mp9', 'mp7', 'mp5sd', 'ump45', 'p90', 'bizon'],
  other: ['nova', 'xm1014', 'sawedoff', 'mag7', 'negev', 'm249', 'g3sg1', 'scar20'],
};

/** Weapon class by name. Fire names and hurt names are both keys. */
export const WEAPON_CLASS: Record<string, WeaponClass> = Object.fromEntries(
  Object.entries(WEAPON_CLASSES).flatMap(([cls, names]) => names.map((n) => [n, cls as WeaponClass])),
);

/** Plain lookup. Knives, grenades, inferno, c4, taser, world and unknown return null. */
export function weaponClass(w: string): WeaponClass | null {
  return Object.prototype.hasOwnProperty.call(WEAPON_CLASS, w) ? WEAPON_CLASS[w] : null;
}
