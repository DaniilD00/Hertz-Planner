import { lang, tr } from './i18n';
import type { CarKind, Tag } from './types';

export interface CarInfo {
  /** the site's model text with only the brand re-cased: "Volvo XC40 B3 FWD AUT PLUS DAR" */
  modelLabel: string;
  /** brand and model as you'd say them: "Volvo XC40" ('' when the site doesn't name the car) */
  name: string;
  /** the rest of the site's text that isn't already shown as a chip: "B3 FWD PLUS DAR", "74 kWh" */
  trim: string;
  kind: CarKind;
  transmission: 'Automatic' | 'Manual' | null;
  awd: boolean;
  tags: Tag[];
  notes: string[];
}

const EV = /\bBEV\b|\bELECTRI|\d\s?KWH\b|\bEL-?BIL\b|\bELBIL\b|POLESTAR|XPENG|TESLA|\bEX\s?(30|40|90)\b|\bEC40\b|\bID\.?\s?[3457]\b|ENYAQ|IONIQ\s?[56]|\bEV[3569]\b|\bMG\s?4\b|E-TRON|\bEQ[ABCES]\b|\bBYD\b|\bZOE\b|\bLEAF\b|BZ4X|\bE-?(208|2008|C4)\b/;
const PLUGIN = /LADDHYBRID|\bPHEV\b|PLUG-?IN|RECHARGE|RECH\b|\bHYB\b/;
const HYBRID = /HYBRID|\bHEV\b/;
const FUEL = /TSI\b|TDI\b|TDCI\b|HDI\b|BLUEHDI\b|TCE\d*\b|DCI\b|\bB[345]\b|BENSIN|\bBEN\b|DIESEL|\bEB\b|ECOBOOST|\bT[2-5]\b|\bD[2-5]\b|\b\d,\d|GDI\b|CRDI\b|\bMHEV\b|TGI\b/;
const VAN = /KANGOO|TRANSIT\b|VIVARO|TRAFIC|SPRINTER|CRAFTER|TRANSPORTER|PROACE|\bVITO\b|\bVARE\b|\bEXPERT\b|BERLINGO|CADDY|\bPARTNER\b|\b\d+(,\d)?\s?M3\b|SKÅP/;
const SUMMER = /SOMMARD[ÄA]CK|SOMMERDEKK|SUMMER\s?TYRE/;
const SEATS = /\b(\d)\s?-?\s?SEATS?\b|\b(\d)\s?PAX\b|\b(\d)-?SITS/;
const WINTER = /VINTERD[ÄA]CK|VINTERDEKK|WINTER\s?TYRE|DUBBD[ÄA]CK|PIGGDEKK/;

const BRANDS: Record<string, string> = {
  VW: 'VW',
  'LYNK&CO': 'Lynk & Co',
  MG: 'MG',
  BMW: 'BMW',
  KIA: 'Kia',
  XPENG: 'XPeng',
  BYD: 'BYD',
  DS: 'DS',
  GWM: 'GWM',
};
// brands written as two words
const TWO_WORD_BRANDS = /^(ALFA ROMEO|LAND ROVER|ASTON MARTIN|MERCEDES BENZ)$/i;
// what follows the model's name and still belongs to it: "Yaris Cross", "V60 Cross Country", "bZ4X Touring"
const MODEL_SUFFIX: Record<string, string> = { CROSS: 'Cross', CR: 'Cross', CC: 'Cross Country', TOURING: 'Touring', SPORTBACK: 'Sportback', COUNTRY: 'Country' };
// words in the site's text that the chips already say (gearbox, drive, fuel, seats)
const SAID_BY_CHIPS = /^(AUT|AUTOMAT|AUTOMATIC|MAN|MANUELL|AWD|4X4|4WD|4MOTION|BEV|PHEV|HEV|HYB|HYBRID|LADDHYBRID|EL|ELE|ELEC|ELECT|ELECTRIC|ELBIL|EL-BIL|BENSIN|BENS|DIESEL|\d\s?PAX|\d-?SEATS?)$/i;

// Car size classes used by Swedish sites, in English
const CAR_TYPES: Record<string, string> = {
  kombi: 'Estate',
  halvkombi: 'Hatchback',
  sedan: 'Saloon',
  suv: 'SUV',
  'lätt lastbil': 'Light van',
  skåpbil: 'Van',
  minibuss: 'Minibus',
  pickup: 'Pickup',
};

export function carTypeLabel(carType: string | null | undefined): string | null {
  const t = (carType || '').trim();
  if (!t || /^personbil$/i.test(t)) return null;
  return CAR_TYPES[t.toLowerCase()] ?? t;
}

/**
 * Reads what kind of car it is from the model text and the provider's notes, e.g. "VOLVO XC40 B3 FWD AUT"
 * → petrol/diesel, automatic. A gearbox or car size the provider states outright wins over guessing.
 */
export function describeCar(
  model: string,
  notesIn: (string | null | undefined)[] = [],
  stated: { transmission?: 'Automatic' | 'Manual' | null; carType?: string | null } = {},
): CarInfo {
  const raw = (model || '').trim();
  const notes = notesIn
    .map((s) => (s || '').replace(/[*'´`]+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    // drop empty notes and notes that only repeat the model name
    .filter((s) => s.length > 0 && !raw.toUpperCase().includes(s.toUpperCase()));
  const typeLabel = carTypeLabel(stated.carType);
  const text = `${raw} ${notes.join(' ')} ${stated.carType || ''}`.toUpperCase();
  const generic = raw === '' || /^PERSONBIL$/i.test(raw);

  let kind: CarKind = 'unknown';
  if (EV.test(text)) kind = 'electric';
  else if (PLUGIN.test(text) || (/^VOLVO\b/.test(text) && /\bT[68]\b/.test(text))) kind = 'plugin';
  else if (HYBRID.test(text)) kind = 'hybrid';
  else if (FUEL.test(text)) kind = 'fuel';

  const transmission =
    stated.transmission ?? (/\bAUT\b|\bAUTOMAT\b|\bAUTOMATIC\b/.test(text) ? 'Automatic' : /\bMAN\b|\bMANUELL\b/.test(text) ? 'Manual' : null);
  const awd = /\bAWD\b|\b4X4\b|\b4WD\b|4MOTION|QUATTRO|XDRIVE/.test(text);

  const tags: Tag[] = [];
  if (SUMMER.test(text)) tags.push({ label: 'Summer tyres', tone: 'warn' });
  if (WINTER.test(text)) tags.push({ label: 'Winter tyres', tone: 'plain' });
  if (typeLabel) tags.push({ label: typeLabel, tone: 'plain' });
  else if (VAN.test(text)) tags.push({ label: 'Van', tone: 'plain' });
  const seats = SEATS.exec(text);
  if (seats) tags.push({ label: `${seats[1] || seats[2] || seats[3]} seats`, tone: 'plain' });

  const { name, trim } = generic ? { name: '', trim: '' } : splitModel(raw);
  return {
    modelLabel: generic ? 'Car model not specified' : prettyModel(raw),
    name,
    trim,
    kind,
    transmission,
    awd,
    tags,
    notes,
  };
}

/** "VOLVO XC40 B3 FWD AUT PLUS DAR" → "Volvo XC40 B3 FWD AUT PLUS DAR" (only the brand is re-cased). */
export function prettyModel(model: string): string {
  const [brand, ...rest] = model.trim().split(/\s+/);
  if (!brand) return model;
  const upper = brand.toUpperCase();
  const pretty = BRANDS[upper] ?? (upper.length <= 2 ? upper : upper.charAt(0) + upper.slice(1).toLowerCase());
  return [pretty, ...rest].join(' ');
}

/** A brand the way it's written: "MERCEDES-BENZ" → "Mercedes-Benz", "LYNK & CO" → "Lynk & Co"; "Volkswagen" stays. */
function prettyBrand(words: string[]): string {
  const joined = words.join(' ');
  const known = BRANDS[joined.toUpperCase().replace(/\s+/g, '')];
  if (known) return known;
  if (joined !== joined.toUpperCase()) return joined; // already mixed case
  if (joined.length <= 3) return joined;
  return joined.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** A model name calmed down: "AUSTRAL" → "Austral", "IONIQ6" → "Ioniq6", "auris" → "Auris"; codes like "XC40" stay. */
function prettyModelName(word: string): string {
  const letters = /^\p{L}+/u.exec(word)?.[0] ?? '';
  if (letters.length >= 4 && letters === letters.toUpperCase()) return letters.charAt(0) + letters.slice(1).toLowerCase() + word.slice(letters.length);
  if (word === word.toLowerCase() && letters.length >= 3) return word.charAt(0).toUpperCase() + word.slice(1);
  return word;
}

/**
 * The site's model text split into what you'd call the car and the rest:
 * "RENAULT AUSTRAL AUT TCE 160 TE" → { name: "Renault Austral", trim: "TCE 160 TE" }.
 * Words the chips already say (AUT, AWD, PHEV…) are left out of the rest, and battery sizes are spelled out.
 */
export function splitModel(model: string): { name: string; trim: string } {
  const words = model.trim().split(/\s+/).filter(Boolean);
  if (!words.length || /^car$/i.test(words[0])) return { name: '', trim: '' }; // "Car model not specified"
  const brandWords = words[1] === '&' && words[2] ? 3 : words[1] && TWO_WORD_BRANDS.test(`${words[0]} ${words[1]}`) ? 2 : 1;
  const name = [prettyBrand(words.slice(0, brandWords))];
  const rest = words.slice(brandWords);
  if (rest.length && !SAID_BY_CHIPS.test(rest[0])) {
    name.push(prettyModelName(rest.shift()!));
    // "ID 3", "Yaris Cross", "V60 CC": the model's name runs over two words
    if (rest.length && (/^\d{1,2}$/.test(rest[0]) || MODEL_SUFFIX[rest[0].toUpperCase()])) {
      const next = rest.shift()!;
      name.push(MODEL_SUFFIX[next.toUpperCase()] ?? next);
    }
  }
  const trim = rest
    .filter((w) => !SAID_BY_CHIPS.test(w))
    .map((w) => w.replace(/^(\d{2,3})KWH$/i, '$1 kWh').replace(/^(\d+)M3$/i, '$1 m³'))
    .join(' ');
  return { name: name.join(' '), trim };
}

/** Brand and model only, for tight spaces: "Renault AUSTRAL AUT TCE 160 TE" → "Renault Austral". */
export function shortModel(modelLabel: string): string {
  return splitModel(modelLabel).name;
}

export const KIND_LABEL: Record<CarKind, string> = {
  electric: tr('Electric', 'El'),
  plugin: tr('Plug-in hybrid', 'Laddhybrid'),
  hybrid: tr('Hybrid', 'Hybrid'),
  fuel: tr('Petrol / diesel', 'Bensin / diesel'),
  unknown: tr('Type not stated', 'Drivmedel anges inte'),
};

// What the chips say in Swedish. The labels themselves stay English: the filters look for 'Summer tyres'.
const TAG_SV: Record<string, string> = {
  'Summer tyres': 'Sommardäck',
  'Winter tyres': 'Vinterdäck',
  Van: 'Skåpbil',
  Estate: 'Kombi',
  Hatchback: 'Halvkombi',
  Saloon: 'Sedan',
  'Light van': 'Lätt lastbil',
  Minibus: 'Minibuss',
  Automatic: 'Automat',
  Manual: 'Manuell',
  AWD: 'Fyrhjulsdrift',
};

/** A chip's wording in the chosen language ("Summer tyres" → "Sommardäck", "7 seats" → "7 platser"). */
export function tagText(label: string): string {
  if (lang !== 'sv') return label;
  return TAG_SV[label] ?? label.replace(/^(\d+) seats$/, '$1 platser');
}
