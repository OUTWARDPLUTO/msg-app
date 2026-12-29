import { useState, useEffect } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import { useIsDesktop } from '../shared/useIsDesktop.js';
import {
  CheckCircleIcon,
  DumbbellIcon,
  ShieldLockIcon,
  SmartphoneIcon,
  WarningIcon,
  AnimatedSpinner,
} from '../components/visuals/index.js';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';
export const NFC_START_STORAGE_KEY = 'msg_nfc_start';

function persistNfcContext(code, gymName) {
  const payload = JSON.stringify({
    expectedGymCode: String(code || '').trim().toUpperCase(),
    gymName: String(gymName || '').trim(),
    startedAt: Date.now(),
  });
  try { sessionStorage.setItem(NFC_START_STORAGE_KEY, payload); } catch {}
  try { localStorage.setItem(NFC_START_STORAGE_KEY, payload); } catch {}
}

export default function StartOnboardingPage({ code, onContinue }) {
  const isDesktop = useIsDesktop();
  const cleanCode = String(code || '').trim().toUpperCase();

  const [loading, setLoading] = useState(true);
  const [gym, setGym] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [installedNow, setInstalledNow] = useState(false);

  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isInAppBrowser = /Instagram|FBAN|FBAV|WhatsApp|Line/i.test(ua);
  const isStandalone = typeof window !== 'undefined' && (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator?.standalone === true ||
    installedNow
  );

  useEffect(() => {
    persistNfcContext(cleanCode, '');
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    fetch(`${API_URL}/api/public/gym/${encodeURIComponent(cleanCode)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Gym not found for this NFC tag or QR code.');
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setGym(data);
        persistNfcContext(cleanCode, data?.name || '');
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message || 'Unable to load gym details.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [cleanCode]);

  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const onInstalled = () => {
      setInstalledNow(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleAndroidInstall = async () => {
    if (!deferredPrompt) return;
    try {
      deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice?.outcome === 'accepted') setInstalledNow(true);
    } catch {}
    setDeferredPrompt(null);
  };

  const handleContinue = () => {
    persistNfcContext(cleanCode, gym?.name || '');
    try {
      window.history.replaceState(null, '', '/');
    } catch {}
    onContinue?.({ code: cleanCode, gymName: gym?.name || '' });
  };

  const gymTitle = gym?.name || 'Your Gym';
  const initials = gymTitle.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'G';

  return (
    <div style={{
      minHeight: '100dvh',
      background: C.bg || '#080808',
      color: C.text || '#fff',
      fontFamily: fn || 'system-ui, sans-serif',
      display: 'flex',
      justifyContent: 'center',
      alignItems: isDesktop ? 'center' : 'flex-start',
      padding: isDesktop ? '40px 24px' : 'max(28px, env(safe-area-inset-top, 28px)) 18px max(32px, env(safe-area-inset-bottom, 28px))',
      boxSizing: 'border-box',
    }}>
      <div style={{ width: '100%', maxWidth: isDesktop ? 520 : 420 }}>
        {loading ? (
          <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
            <AnimatedSpinner size={36} color={C.accent} />
            <div style={{ fontSize: 14, color: C.sub }}>Preparing your gym app…</div>
          </div>
        ) : loadError ? (
          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 22, padding: '32px 24px', textAlign: 'center', marginTop: 40 }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
              <WarningIcon size={40} color={C.red} />
            </div>
            <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 800, marginBottom: 8 }}>Invalid Gym Tag</div>
            <div style={{ fontSize: 13, color: C.sub, lineHeight: 1.5 }}>{loadError}</div>
          </div>
        ) : (
          <div style={{
            background: C.s1,
            border: `1px solid ${C.border}`,
            borderRadius: 24,
            padding: isDesktop ? '32px 28px' : '26px 20px',
            boxShadow: isDesktop ? C.elevShadow : 'none',
          }}>
            {/* Brand Header */}
            <div style={{ textAlign: 'center', marginBottom: 24 }}>
              <div style={{
                width: 64, height: 64, borderRadius: 18, margin: '0 auto 14px',
                background: C.accent, color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 24,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: C.accentShadow,
              }}>
                {initials}
              </div>
              <div style={{ fontFamily: fb, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', color: C.text }}>
                {gymTitle}
              </div>
              <div style={{ fontSize: 13, color: C.sub, marginTop: 4 }}>
                Tap-to-Join Member Setup
              </div>
            </div>

            {/* Step 1: Add App to Home Screen */}
            <div style={{
              background: C.bg, border: `1px solid ${isStandalone ? C.green + '55' : C.border}`,
              borderRadius: 16, padding: 16, marginBottom: 18,
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                {isStandalone ? (
                  <CheckCircleIcon size={20} color={C.green} />
                ) : (
                  <SmartphoneIcon size={20} color={C.accent} />
                )}
                <div style={{ fontFamily: fb, fontSize: 14, fontWeight: 700, color: C.text }}>
                  {isStandalone ? 'App installed on Home Screen' : 'Step 1: Add App to Home Screen'}
                </div>
              </div>

              {isStandalone ? (
                <div style={{ fontSize: 12.5, color: C.green, lineHeight: 1.5 }}>
                  You are all set! Continue below to sign in and unlock your member dashboard.
                </div>
              ) : isAndroid && deferredPrompt ? (
                <>
                  <div style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.5, marginBottom: 12 }}>
                    Install {gymTitle} directly on your phone for instant one-tap check-ins and workout tracking.
                  </div>
                  <button
                    type="button"
                    onClick={handleAndroidInstall}
                    style={{
                      width: '100%', padding: '12px 14px', borderRadius: 12, border: 'none',
                      background: C.s2, color: C.text, fontFamily: fb, fontWeight: 700, fontSize: 13.5,
                      cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                    }}
                  >
                    <SmartphoneIcon size={16} color={C.accent} />
                    Add to Home Screen
                  </button>
                </>
              ) : isAndroid ? (
                <div style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.6 }}>
                  1. Tap the <strong>3-dot menu (⋮)</strong> in Chrome.<br />
                  2. Tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.
                </div>
              ) : isIOS && isInAppBrowser ? (
                <div style={{
                  fontSize: 12.5, color: C.orange, lineHeight: 1.55,
                  background: C.orange + '14', border: `1px solid ${C.orange}44`,
                  borderRadius: 12, padding: '10px 12px',
                }}>
                  Open this page in <strong>Safari</strong> first (tap <strong>···</strong> → <strong>Open in Safari</strong>) to add the app to your Home Screen.
                </div>
              ) : isIOS ? (
                <div style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.65 }}>
                  1. Tap the <strong>Share</strong> button at the bottom of Safari.<br />
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.<br />
                  3. Tap <strong>Add</strong>, then open the app from your Home Screen.
                </div>
              ) : (
                <div style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.55 }}>
                  You can use this full web app right in your browser, or install it from your browser address bar.
                </div>
              )}
            </div>

            {/* Steps Preview */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 22 }}>
              {[
                { icon: <SmartphoneIcon size={15} color={C.accent} />, title: '1. Add to Home Screen', desc: 'Fast app-like access on Android & iPhone' },
                { icon: <ShieldLockIcon size={15} color={C.accent} />, title: '2. Sign In & Verify Gym Code', desc: 'Double-auth check with reception code' },
                { icon: <DumbbellIcon size={15} color={C.accent} />, title: '3. Setup Your Dashboard', desc: 'Enter details & start tracking instantly' },
              ].map((s) => (
                <div key={s.title} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{
                    width: 32, height: 32, borderRadius: 10, flexShrink: 0,
                    background: C.accent + '18', border: `1px solid ${C.accent}33`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {s.icon}
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontFamily: fb, fontWeight: 700, color: C.text }}>{s.title}</div>
                    <div style={{ fontSize: 11.5, color: C.sub }}>{s.desc}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Primary CTA */}
            <button
              type="button"
              onClick={handleContinue}
              style={{
                width: '100%', padding: '15px 18px', borderRadius: 14, border: 'none',
                background: C.accent, color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 15,
                cursor: 'pointer', boxShadow: C.accentShadow,
              }}
            >
              Continue to Sign Up / Log In →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
