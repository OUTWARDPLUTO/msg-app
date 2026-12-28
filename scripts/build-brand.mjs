#!/usr/bin/env node
// White-label single-gym build script.
// Usage:
//   npm run build:brand -- <slug>
//   npm run build:brand -- <slug> --android
//
// Reads brands/<slug>.json, builds a branded web bundle into dist-brands/<slug>,
// and optionally runs `npx cap sync android` with a temporary capacitor.config.json
// (always restored in a finally block so the repo stays clean).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const slug = args.find(a => !a.startsWith('--'));
const withAndroid = args.includes('--android');

if (!slug) {
  console.error('Usage: npm run build:brand -- <slug> [--android]');
  process.exit(1);
}

const configPath = path.join(ROOT, 'brands', `${slug}.json`);
if (!fs.existsSync(configPath)) {
  console.error(`Brand config not found: ${configPath}`);
  process.exit(1);
}

const brand = JSON.parse(fs.readFileSync(configPath, 'utf8'));
for (const field of ['slug', 'gymCode', 'appName', 'appId']) {
  if (!brand[field] || typeof brand[field] !== 'string' || !brand[field].trim()) {
    console.error(`Invalid brand config: missing required field "${field}".`);
    process.exit(1);
  }
}

const safeSlug = brand.slug.trim();
const outDir = `dist-brands/${safeSlug}`;
const isWin = process.platform === 'win32';
const npxCmd = isWin ? 'npx.cmd' : 'npx';

console.log(`\n[build:brand] Building "${brand.appName}" (${safeSlug}) -> ${outDir}`);
const buildRes = spawnSync(
  npxCmd,
  ['vite', 'build', '--outDir', outDir],
  {
    cwd: ROOT,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      VITE_LOCKED_GYM_CODE: brand.gymCode.trim().toUpperCase(),
      VITE_BRAND_NAME: brand.appName.trim(),
      VITE_BRAND_ACCENT: (brand.accent || '').trim(),
      VITE_BRAND_TAGLINE: (brand.tagline || '').trim(),
      VITE_BRAND_LOGO: (brand.logo || '').trim(),
    },
  }
);

if (buildRes.status !== 0) {
  console.error(`[build:brand] Vite build failed (exit ${buildRes.status}).`);
  process.exit(buildRes.status || 1);
}

if (withAndroid) {
  const capPath = path.join(ROOT, 'capacitor.config.json');
  const originalCap = fs.readFileSync(capPath, 'utf8');
  try {
    const capCfg = JSON.parse(originalCap);
    capCfg.appId = brand.appId.trim();
    capCfg.appName = brand.appName.trim();
    capCfg.webDir = outDir;
    fs.writeFileSync(capPath, JSON.stringify(capCfg, null, 2) + '\n', 'utf8');
    console.log(`\n[build:brand] Syncing Android project for ${brand.appId}...`);
    const syncRes = spawnSync(npxCmd, ['cap', 'sync', 'android'], {
      cwd: ROOT,
      stdio: 'inherit',
      shell: isWin,
    });
    if (syncRes.status !== 0) {
      throw new Error(`cap sync android failed (exit ${syncRes.status})`);
    }
  } finally {
    fs.writeFileSync(capPath, originalCap, 'utf8');
    console.log('[build:brand] Restored original capacitor.config.json.');
  }
}

console.log(`\n[build:brand] Done!`);
console.log(`  Web bundle: ${outDir}/`);
console.log(`  Next steps:`);
console.log(`    - Web / PWA: Deploy "${outDir}" to Vercel (e.g. npx vercel --prod --cwd ${outDir})`);
if (withAndroid) {
  console.log(`    - Android APK: Open Android Studio (npm run cap:android) and build APK for ${brand.appId}`);
} else {
  console.log(`    - Android APK: Re-run with --android (npm run build:brand -- ${safeSlug} --android)`);
}
