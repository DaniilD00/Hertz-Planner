import { describe, expect, it } from 'vitest';
import { describeCar, splitModel, tagText } from '../src/carinfo';
import { count, lang, listOf, tr } from '../src/i18n';
import { fmtWhen, fmtWhenMid, stockholmWallTime } from '../src/format';
import { isMyLocation } from '../src/plan';

describe('a car’s name and the rest of what the site says', () => {
  // model texts as the sites send them (Hertz cuts them at 30 characters)
  it.each([
    ['RENAULT AUSTRAL AUT TCE 160 TE', 'Renault Austral', 'TCE 160 TE'],
    ['VOLVO XC40 B3 FWD AUT PLUS DAR', 'Volvo XC40', 'B3 FWD PLUS DAR'],
    ['DACIA DUSTER AUT AWD', 'Dacia Duster', ''],
    ['HYUNDAI IONIQ6 74KWH AUT ELECT', 'Hyundai Ioniq6', '74 kWh'],
    ['LYNK & CO 08 AUT PHEV', 'Lynk & Co 08', ''],
    ['MG 4 5D AUT 62KWH AUT ELECTRIC', 'MG 4', '5D 62 kWh'],
    ['VW ID 3 AUT BEV 58KWH', 'VW ID 3', '58 kWh'],
    ['TOYOTA YARIS CR 5D AUT 4X4 HYB', 'Toyota Yaris Cross', '5D'],
    ['VOLVO V60 CC B4 AWD AUT ADVANC', 'Volvo V60 Cross Country', 'B4 ADVANC'],
    ['TOYOTA C-HR+ 4X4 72KWH AUT ELE', 'Toyota C-HR+', '72 kWh'],
    ['TOYOTA PROACE 6M3', 'Toyota Proace', '6 m³'],
    ['FORD TOURNEO AUT PHEV 9PAX', 'Ford Tourneo', ''],
    ['KIA SPORTAGE AUT PHEV GT LINE', 'Kia Sportage', 'GT LINE'],
    ['MERCEDES-BENZ VITO 111 CDI', 'Mercedes-Benz Vito', '111 CDI'],
    // DriveBack and Drive4Free write them by hand
    ['Toyota auris', 'Toyota Auris', ''],
    ['Volkswagen GOLF 1,4 TSI  (2012)', 'Volkswagen Golf', '1,4 TSI (2012)'],
    ['Volkswagen Caddy 4motion', 'Volkswagen Caddy', ''],
    ['Volvo XC60', 'Volvo XC60', ''],
  ])('%s', (model, name, trim) => {
    expect(splitModel(model)).toEqual({ name, trim });
  });

  it('has no name for a car the site doesn’t describe', () => {
    expect(describeCar('Personbil')).toMatchObject({ name: '', trim: '', modelLabel: 'Car model not specified' });
    expect(describeCar('')).toMatchObject({ name: '', trim: '' });
  });

  it('comes with the rest of the description', () => {
    expect(describeCar('VOLVO XC40 B3 FWD AUT PLUS DAR')).toMatchObject({ name: 'Volvo XC40', trim: 'B3 FWD PLUS DAR', transmission: 'Automatic', kind: 'fuel' });
  });
});

describe('wording', () => {
  // the tests run in English (no browser language to follow)
  it('uses English unless Swedish was asked for', () => {
    expect(lang).toBe('en');
    expect(tr('Available now', 'Tillgänglig nu')).toBe('Available now');
    expect(count(1, ['car', 'cars'], ['bil', 'bilar'])).toBe('1 car');
    expect(count(3, ['car', 'cars'], ['bil', 'bilar'])).toBe('3 cars');
    expect(listOf(['a'])).toBe('a');
    expect(listOf(['a', 'b', 'c'])).toBe('a, b and c');
    expect(tagText('Summer tyres')).toBe('Summer tyres');
  });

  it('writes a day mid-sentence without its capital', () => {
    const now = stockholmWallTime(2026, 11, 16, 9, 0);
    expect(fmtWhen(stockholmWallTime(2026, 11, 16, 14, 0), now)).toBe('Today 14:00');
    expect(fmtWhenMid(stockholmWallTime(2026, 11, 16, 14, 0), now)).toBe('today 14:00');
    expect(fmtWhenMid(stockholmWallTime(2026, 11, 17, 8, 0), now)).toBe('tomorrow 08:00');
    expect(fmtWhenMid(stockholmWallTime(2026, 11, 20, 8, 0), now)).toBe('Fri 20 Nov 08:00');
  });

  it('knows the place the location button fills in, in either language', () => {
    expect(isMyLocation('My location')).toBe(true);
    expect(isMyLocation('Min plats')).toBe(true);
    expect(isMyLocation('Stockholm')).toBe(false);
  });
});
