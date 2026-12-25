import { describe, expect, it } from 'vitest';
import { PROVIDERS, PROVIDER_ORDER } from '../src/providers';
import { shadeColors, siteCss } from '../src/shades';
import { theme } from '../src/theme';

/** WCAG contrast between two colours, 1 (none) to 21 (black on white). */
function contrast(a: string, b: string): number {
  const luminance = (c: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const LAND = '#fafaf8'; // the light basemap's land
const WATER = '#d4dadc'; // …and its sea and lakes

describe('dark and light', () => {
  it('starts dark', () => {
    expect(theme()).toBe('dark');
  });

  it('keeps the dark colours the map has always had', () => {
    expect(shadeColors('hertz', 0, 'dark')).toEqual({ now: '#ffb547', soon: '#ffcf87', later: '#ce9c53' });
    expect(PROVIDERS.driveback.colors.dark.now).toBe('#a48dff');
    expect(PROVIDERS.drive4free.colors.dark.now).toBe('#35d0ba');
  });

  it.each(PROVIDER_ORDER)('%s has as many shades in light as in dark, so a route keeps its own', (id) => {
    expect(PROVIDERS[id].shades.light).toHaveLength(PROVIDERS[id].shades.dark.length);
    expect(PROVIDERS[id].shades.light[0]).toBe(PROVIDERS[id].colors.light.now);
  });

  it.each(PROVIDER_ORDER)('%s lines you can take now stand out on the light map', (id) => {
    for (const shade of PROVIDERS[id].shades.light) {
      expect(contrast(shade, LAND), `${shade} on land`).toBeGreaterThanOrEqual(3);
      expect(contrast(shade, WATER), `${shade} on water`).toBeGreaterThanOrEqual(2.2);
    }
  });

  it.each(PROVIDER_ORDER)('%s dashed lines stand out on the light map too', (id) => {
    PROVIDERS[id].shades.light.forEach((_, i) => {
      const { soon } = shadeColors(id, i, 'light');
      expect(contrast(soon, LAND), `${soon} on land`).toBeGreaterThanOrEqual(3);
    });
    expect(contrast(PROVIDERS[id].colors.light.soon, LAND)).toBeGreaterThanOrEqual(3);
  });

  it.each(PROVIDER_ORDER)('%s text is readable in light', (id) => {
    const c = PROVIDERS[id].colors.light;
    expect(contrast(c.text, '#ffffff'), 'text').toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.label, '#ffffff'), 'label').toBeGreaterThanOrEqual(4.5);
    expect(contrast(c.ink, c.now), 'text on a button').toBeGreaterThanOrEqual(4.5);
  });

  it('writes the page a rule for every site and shade in both themes', () => {
    const css = siteCss();
    for (const id of PROVIDER_ORDER) {
      expect(css).toContain(`\n[data-provider="${id}"]{--p:${PROVIDERS[id].colors.dark.now};`);
      expect(css).toContain(`:root[data-theme="light"] [data-provider="${id}"]{--p:${PROVIDERS[id].colors.light.now};`);
      PROVIDERS[id].shades.light.forEach((_, i) => {
        expect(css).toContain(`\n[data-line="${id}-${i}"]{--line:${shadeColors(id, i, 'dark').now};`);
        expect(css).toContain(`:root[data-theme="light"] [data-line="${id}-${i}"]{--line:${shadeColors(id, i, 'light').now};`);
      });
    }
  });
});
