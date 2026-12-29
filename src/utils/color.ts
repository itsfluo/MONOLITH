/**
 * Color helpers for dynamic accent color replacement (#E6FF00 default -> any hex color).
 */
export function normalizeHexColor(input: string, fallback = '#E6FF00'): string {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[0] + cleaned[0];
    const g = cleaned[1] + cleaned[1];
    const b = cleaned[2] + cleaned[2];
    return `#${r}${g}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`.toUpperCase();
  }
  return fallback;
}

export function isFullHexColor(input: string): boolean {
  return /^[0-9a-fA-F]{6}$/.test(input.trim().replace(/^#/, ''));
}

export function isValidHexColor(input: string): boolean {
  const cleaned = input.trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{3}$/.test(cleaned) || /^[0-9a-fA-F]{6}$/.test(cleaned);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHexColor(hex);
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Picks readable black or white foreground text for buttons styled with the accent color. */
export function getContrastTextColor(hex: string): '#000000' | '#FFFFFF' {
  const { r, g, b } = hexToRgb(hex);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 135 ? '#000000' : '#FFFFFF';
}

/**
 * Slightly deepens ultra-bright neon hues (like #E6FF00) ONLY for halo/shadow glow
 * on a white #FFFFFF inverted background so the colored bloom remains richly visible.
 */
export function getGlowColorForTheme(hex: string, inverted: boolean): string {
  const norm = normalizeHexColor(hex);
  if (!inverted) return norm;
  const { r, g, b } = hexToRgb(norm);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum <= 0.72) return norm;
  const factor = 0.78;
  const dr = Math.round(r * factor);
  const dg = Math.round(g * factor);
  const db = Math.round(b * factor);
  return `rgb(${dr}, ${dg}, ${db})`;
}
