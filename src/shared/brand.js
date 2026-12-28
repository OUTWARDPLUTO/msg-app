// White-label single-gym branding & prospect demo preview helpers.
// Default MSG mode is untouched when no VITE_BRAND_* / VITE_LOCKED_GYM_CODE env vars
// and no URL query overrides are present.
import { THEMES, C, applyThemeVars } from './theme.js';

const STORAGE_KEY = 'msg_brand_override';
const HEX_RE = /^#([0-9a-fA-F]{6})$/;
const CODE_RE = /^[A-Z0-9]{4,12}$/;

function cleanHex(raw) {
  const s = String(raw || '').trim();
  return HEX_RE.test(s) ? s.toUpperCase() : '';
}

function cleanUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
  } catch {}
  return '';
}

function hexToRgba(hex, alpha) {
  const m = HEX_RE.exec(hex || '');
  if (!m) return `rgba(229,57,53,${alpha})`;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function darkenHex(hex, amount = 0.16) {
  const m = HEX_RE.exec(hex || '');
  if (!m) return '#C62828';
  const n = parseInt(m[1], 16);
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v * (1 - amount))));
  const r = clamp((n >> 16) & 255).toString(16).padStart(2, '0');
  const g = clamp((n >> 8) & 255).toString(16).padStart(2, '0');
  const b = clamp(n & 255).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`.toUpperCase();
}

function readStoredOverride() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch {
    return {};
  }
}

function readQueryOverride() {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search || '');
    if (params.get('resetBrand') === '1') {
      window.sessionStorage.removeItem(STORAGE_KEY);
      return {};
    }
    const rawGym = (params.get('gym') || '').trim().toUpperCase();
    const rawName = (params.get('demoName') || '').trim();
    const rawAccent = cleanHex(params.get('demoAccent'));
    const rawLogo = cleanUrl(params.get('demoLogo'));
    const rawTagline = (params.get('demoTagline') || '').trim();

    if (!rawGym && !rawName && !rawAccent && !rawLogo && !rawTagline) {
      return null;
    }

    const patch = {
      isDemoPreview: Boolean(rawName || rawAccent || rawLogo || rawTagline || rawGym),
    };
    if (CODE_RE.test(rawGym)) patch.lockedGymCode = rawGym;
    if (rawName) patch.appName = rawName.slice(0, 80);
    if (rawAccent) patch.accent = rawAccent;
    if (rawLogo) patch.logoUrl = rawLogo;
    if (rawTagline) patch.tagline = rawTagline.slice(0, 120);

    const merged = { ...readStoredOverride(), ...patch };
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    return merged;
  } catch {
    return null;
  }
}

export function getBrandConfig() {
  const envGymRaw = String(import.meta.env.VITE_LOCKED_GYM_CODE || '').trim().toUpperCase();
  const envLockedGymCode = CODE_RE.test(envGymRaw) ? envGymRaw : '';
  const envName = String(import.meta.env.VITE_BRAND_NAME || '').trim();
  const envTagline = String(import.meta.env.VITE_BRAND_TAGLINE || '').trim();
  const envAccent = cleanHex(import.meta.env.VITE_BRAND_ACCENT);
  const envLogo = cleanUrl(import.meta.env.VITE_BRAND_LOGO);

  const isEnvWhiteLabel = Boolean(envLockedGymCode || envName || envAccent || envLogo || envTagline);

  const fromQuery = readQueryOverride();
  const stored = fromQuery !== null ? fromQuery : readStoredOverride();

  const lockedGymCode = stored.lockedGymCode || envLockedGymCode || '';
  const appName = stored.appName || envName || '';
  const tagline = stored.tagline || envTagline || '';
  const accent = cleanHex(stored.accent) || envAccent || '';
  const logoUrl = cleanUrl(stored.logoUrl) || envLogo || '';
  const isDemoPreview = Boolean(stored.isDemoPreview);
  const isWhiteLabel = isEnvWhiteLabel || isDemoPreview;

  return {
    isWhiteLabel,
    isDemoPreview,
    lockedGymCode,
    appName,
    tagline,
    accent,
    logoUrl,
  };
}

export function clearDemoPreview() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
    const url = new URL(window.location.href);
    ['gym', 'demoName', 'demoAccent', 'demoLogo', 'demoTagline', 'resetBrand'].forEach(k => url.searchParams.delete(k));
    window.location.replace(url.pathname + (url.search ? url.search : '') + url.hash);
  } catch {
    window.location.href = '/';
  }
}

export function applyBrandOverrides(themeObj) {
  const brand = getBrandConfig();
  if (typeof document !== 'undefined' && brand.appName) {
    document.title = brand.appName;
  }
  if (!brand.accent) return brand;

  const darkAccent = darkenHex(brand.accent, 0.16);
  const accentDDark = hexToRgba(brand.accent, 0.15);
  const accentDLight = hexToRgba(brand.accent, 0.1);
  const shadowDark = `0 0 16px ${hexToRgba(brand.accent, 0.3)}`;
  const shadowLight = `0 4px 16px ${hexToRgba(brand.accent, 0.2)}`;

  THEMES.dark.accent = brand.accent;
  THEMES.dark.darkAccent = darkAccent;
  THEMES.dark.accentD = accentDDark;
  THEMES.dark.accentShadow = shadowDark;

  THEMES.light.accent = brand.accent;
  THEMES.light.darkAccent = darkAccent;
  THEMES.light.accentD = accentDLight;
  THEMES.light.accentShadow = shadowLight;

  const active = themeObj || C;
  const isLight = Boolean(active.isLight);
  C.accent = brand.accent;
  C.darkAccent = darkAccent;
  C.accentD = isLight ? accentDLight : accentDDark;
  C.accentShadow = isLight ? shadowLight : shadowDark;

  if (typeof document !== 'undefined') {
    applyThemeVars(C);
  }
  return brand;
}
