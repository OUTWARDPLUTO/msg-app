import { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { C, fn, fb } from '../shared/theme.js';
import { getFBAuth, setUserDoc, serverTimestamp } from '../shared/firebase.js';
import { getBrandConfig } from '../shared/brand.js';
import { useIsDesktop } from '../shared/useIsDesktop.js';
import { SocialLogin } from '@capgo/capacitor-social-login';
import msgLogoExact from '../assets/msg_logo_exact.svg';
import msgLogoWhite from '../assets/msg_logo_white.svg';
import { WarningIcon, AnimatedSpinner, CheckCircleIcon, DumbbellIcon, ShieldLockIcon } from '../components/visuals';
import { LegalModal, LegalFooterLinks } from '../public/LegalPages.jsx';

const getSocialLoginConfig = () => {
  const webClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || '924373588150-g5hhp1hiu6db6tduir3fr9ekfqkavhir.apps.googleusercontent.com';
  return {
    google: {
      webClientId,
      iOSClientId: '924373588150-oprq2d3hmurp0ab08tfshh0ctcqent5u.apps.googleusercontent.com',
      iOSServerClientId: webClientId,
      mode: 'online',
    },
  };
};

export default function LoginScreen({ onLogin, darkMode }) {
  const brand = getBrandConfig();
  const isDesktop = useIsDesktop();
  const [mode, setMode]       = useState('login');
  const [email, setEmail]     = useState('');
  const [pass, setPass]       = useState('');
  const [name, setName]       = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError]     = useState('');
  const [resetMsg, setResetMsg] = useState('');
  const [legalPage, setLegalPage] = useState(null);
  const [fbStatus, setFbStatus] = useState('ready'); // Bundled locally — ready immediately

  useEffect(() => {
    // Pre-initialize Firebase Auth (so web Google popup runs in the synchronous click gesture)
    // and handle any signInWithRedirect result on web.
    getFBAuth().then(async (auth) => {
      if (!Capacitor.isNativePlatform()) {
        try {
          const res = await auth.getRedirectResult();
          if (res?.user) {
            onLogin({
              uid: res.user.uid,
              name: res.user.displayName || res.user.email?.split('@')[0] || '',
              email: res.user.email || '',
              photo: res.user.photoURL || null,
            });
          }
        } catch (err) {
          console.warn('[MSG] Redirect sign-in error:', err);
        }
      }
    }).catch(() => {});

    // Pre-initialize native SocialLogin only on iOS/Android
    if (Capacitor.isNativePlatform()) {
      try {
        SocialLogin.initialize(getSocialLoginConfig()).catch(e => {
          console.warn('[MSG] SocialLogin init error:', e);
        });
      } catch {}
    }
  }, []); // eslint-disable-line

  // Android back button: return to login if on signup tab
  useEffect(() => {
    window.__msgGoBack = () => {
      if (mode === 'signup') {
        setMode('login');
        setError('');
        return true;
      }
      return false;
    };
    return () => {
      window.__msgGoBack = null;
    };
  }, [mode]);

  const checkRateLimit = () => {
    try {
      const now = Date.now();
      let attempts = JSON.parse(localStorage.getItem('msg_login_attempts') || '[]');
      attempts = attempts.filter(t => now - t < 15 * 60 * 1000); // last 15 mins
      if (attempts.length >= 10) {
        return false;
      }
      attempts.push(now);
      localStorage.setItem('msg_login_attempts', JSON.stringify(attempts));
      return true;
    } catch { return true; }
  };

  const handleEmail = async () => {
    if (!email.trim() || !pass.trim()) { setError('Please fill in all fields'); return; }
    
    const emailRegex = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(email.trim())) { setError('Please enter a valid email address'); return; }
    
    if (mode === 'signup' && !name.trim()) { setError('Please enter your name'); return; }
    if (fbStatus !== 'ready') { setError('Firebase not loaded. Check your connection.'); return; }
    if (!checkRateLimit()) { setError('Too many attempts. Try again in 15 minutes.'); return; }
    setLoading(true); setError('');
    try {
      const auth = await getFBAuth();
      let cred;
      if (mode === 'login') {
        cred = await auth.signInWithEmailAndPassword(email.trim(), pass);
      } else {
        cred = await auth.createUserWithEmailAndPassword(email.trim(), pass);
        await cred.user.updateProfile({ displayName: name.trim() });
        // Initialize basic user profile doc for new email signup
        try {
          await setUserDoc(cred.user.uid, {
            uid: cred.user.uid,
            name: name.trim(),
            email: email.trim(),
            role: 'member',
            createdAt: serverTimestamp(),
            lastActiveAt: serverTimestamp(),
          });
        } catch (err) {
          console.warn('[MSG Auth] Failed to create initial user doc:', err);
        }
      }
      onLogin({
        uid: cred.user.uid,
        name: cred.user.displayName || name || email.split('@')[0],
        email: cred.user.email,
        photo: cred.user.photoURL,
      });
    } catch (e) {
      const msgs = {
        'auth/user-not-found':      'No account found with this email',
        'auth/invalid-credential':  'Incorrect email or password',
        'auth/wrong-password':      'Incorrect password',
        'auth/email-already-in-use':'This email is already registered — log in instead',
        'auth/weak-password':       'Password must be at least 6 characters',
        'auth/invalid-email':       'Invalid email address',
        'auth/network-request-failed': 'Network error — check your connection',
        'auth/too-many-requests':   'Too many attempts — try again in a few minutes',
      };
      setError(msgs[e.code] || `Error: ${e.message}`);
    }
    setLoading(false);
  };

  const handleForgotPassword = async () => {
    setError('');
    setResetMsg('');
    const targetEmail = email.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(targetEmail)) {
      setError('Enter your email address above first, then tap Forgot password.');
      return;
    }
    if (!checkRateLimit()) {
      setError('Too many attempts. Try again in 15 minutes.');
      return;
    }
    setLoading(true);
    try {
      const auth = await getFBAuth();
      await auth.sendPasswordResetEmail(targetEmail);
      // Enumeration-safe confirmation
      setResetMsg('If an account exists for that email, a password reset link has been sent.');
    } catch (e) {
      if (e?.code === 'auth/too-many-requests') {
        setError('Too many attempts — try again in a few minutes.');
      } else {
        // Avoid disclosing whether an email is registered
        setResetMsg('If an account exists for that email, a password reset link has been sent.');
      }
    }
    setLoading(false);
  };

  const handleGoogle = async () => {
    if (fbStatus !== 'ready') { setError('Firebase not loaded yet.'); return; }
    if (!checkRateLimit()) { setError('Too many attempts. Try again in 15 minutes.'); return; }
    setLoading(true); setError('');
    try {
      if (!Capacitor.isNativePlatform()) {
        // On Web, use Firebase's Google popup synchronously inside the click gesture
        // (avoids browser popup-blocker errors caused by awaiting SocialLogin.initialize first).
        const fbGlobal = window.firebase;
        const auth = (fbGlobal?.apps?.length) ? fbGlobal.auth() : await getFBAuth();
        const provider = new fbGlobal.auth.GoogleAuthProvider();
        provider.addScope('email');
        provider.addScope('profile');
        try {
          const cred = await auth.signInWithPopup(provider);
          onLogin({
            uid: cred.user.uid,
            name: cred.user.displayName || '',
            email: cred.user.email || '',
            photo: cred.user.photoURL || null,
          });
        } catch (popupErr) {
          if (popupErr?.code === 'auth/popup-blocked') {
            await auth.signInWithRedirect(provider);
            return;
          }
          throw popupErr;
        }
      } else {
        // Native iOS / Android: keep @capgo/capacitor-social-login flow
        await SocialLogin.initialize(getSocialLoginConfig()).catch(() => {});
        const res = await SocialLogin.login({
          provider: 'google',
          options: {
            scopes: ['email', 'profile'],
          },
        });
        const idToken = res?.result?.idToken || res?.result?.accessToken?.token;
        if (!idToken) throw new Error('Google sign-in did not return an ID token.');
        const auth = await getFBAuth();
        const credential = window.firebase.auth.GoogleAuthProvider.credential(idToken);
        const cred = await auth.signInWithCredential(credential);
        onLogin({
          uid: cred.user.uid,
          name: cred.user.displayName || res?.result?.profile?.name || '',
          email: cred.user.email || res?.result?.profile?.email || '',
          photo: cred.user.photoURL || res?.result?.profile?.imageUrl || null,
        });
      }
    } catch (e) {
      const cancelled = e?.code === 'USER_CANCELLED'
        || e?.code === 'auth/popup-closed-by-user'
        || e?.code === 'auth/cancelled-popup-request'
        || e?.message === 'The user canceled the sign-in flow.'
        || e?.message === 'The user canceled the Google sign-in flow.'
        || (e?.message && /cancel/i.test(e.message));
      if (!cancelled) {
        console.error('[MSG] Google sign-in error:', e);
        if (e?.code === 'auth/unauthorized-domain') {
          setError('This domain is not authorized in Firebase Auth. Add it under Authentication → Settings → Authorized domains.');
        } else {
          setError(e.message || 'Google sign-in failed. Please try again.');
        }
      }
    }
    setLoading(false);
  };

  const inp = (val, set, type = 'text', placeholder = '', autoComplete = 'off') => (
    <input
      type={type} value={val} onChange={e => set(e.target.value)}
      onKeyDown={e => e.key === 'Enter' && handleEmail()}
      placeholder={placeholder}
      autoComplete={autoComplete}
      style={{
        width: '100%', boxSizing: 'border-box', background: C.s3,
        border: `1px solid ${C.border}`, borderRadius: 14, padding: '14px 16px',
        color: C.text, fontSize: 15, fontFamily: fn, outline: 'none', marginBottom: 12,
        backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
        transition: 'border-color 0.2s',
      }}
      onFocus={e => e.target.style.borderColor = C.accent}
      onBlur={e => e.target.style.borderColor = C.border}
    />
  );

  const logoBlock = (
      <div style={{ textAlign: isDesktop ? 'left' : 'center', marginBottom: isDesktop ? 24 : 32, zIndex: 1 }} className="msg-anim-scalein">
        {(brand.isWhiteLabel || brand.isDemoPreview) ? (
          <>
            {brand.isDemoPreview && (
              <div style={{
                display: 'inline-block', padding: '4px 10px', borderRadius: 20,
                background: C.accent + '22', border: `1px solid ${C.accent}55`,
                color: C.accent, fontSize: 10, fontWeight: 700, letterSpacing: '0.06em',
                textTransform: 'uppercase', marginBottom: 12,
              }}>
                Live Demo Preview
              </div>
            )}
            {brand.logoUrl ? (
              <img
                src={brand.logoUrl}
                alt={brand.appName || 'Gym Logo'}
                style={{ height: 72, width: 'auto', maxWidth: 180, objectFit: 'contain', display: 'block', margin: isDesktop ? '0' : '0 auto', borderRadius: 14 }}
              />
            ) : (
              <div style={{
                width: 68, height: 68, borderRadius: 20, margin: isDesktop ? '0' : '0 auto',
                background: C.accent, color: '#111', fontWeight: 800, fontSize: 28,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: C.accentShadow,
              }}>
                {(brand.appName || 'G').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase()}
              </div>
            )}
            <div style={{ color: C.text, fontSize: isDesktop ? 32 : 24, fontWeight: 800, marginTop: 14, letterSpacing: '-0.02em' }}>
              {brand.appName || 'Your Gym'}
            </div>
            <div style={{ color: C.sub, fontSize: 14, marginTop: 6, lineHeight: 1.6 }}>
              {brand.tagline || 'Member & Gym Portal'}
            </div>
          </>
        ) : (
          <>
            <img
              src={darkMode ? msgLogoWhite : msgLogoExact}
              alt="MSG"
              style={{ height: isDesktop ? 64 : 72, width: 'auto', objectFit: 'contain', display: 'block', margin: isDesktop ? '0' : '0 auto' }}
            />
            {!isDesktop && <div style={{ color: C.sub, fontSize: 13, marginTop: 14, lineHeight: 1.6 }}>Train smart. Eat right. Track everything.</div>}
          </>
        )}
      </div>
  );

  const authCard = (
      <div className="msg-anim-fadeup msg-d1" style={{
        width: '100%', maxWidth: 420, margin: '0 auto', boxSizing: 'border-box',
        background: C.s2, border: `1px solid ${C.border}`,
        borderRadius: 24, padding: '22px 20px', boxShadow: C.elevShadow,
        backdropFilter: 'blur(24px)', WebkitBackdropFilter: 'blur(24px)',
        zIndex: 1,
      }}>
        {/* Tabs */}
        <div style={{ display: 'flex', background: C.s3, borderRadius: 12, padding: 3, marginBottom: 18 }}>
          {['login', 'signup'].map(m => (
            <button key={m} onClick={() => { setMode(m); setError(''); }} style={{
              flex: 1, padding: '9px', borderRadius: 10,
              background: mode === m ? C.bg : 'transparent',
              color: mode === m ? C.text : C.muted,
              border: 'none', fontFamily: fn, fontWeight: 700, fontSize: 13, cursor: 'pointer',
              boxShadow: mode === m ? C.cardShadow : 'none', transition: 'all 0.25s cubic-bezier(0.16, 1, 0.3, 1)',
            }}>{m === 'login' ? 'Log In' : 'Sign Up'}</button>
          ))}
        </div>

        {mode === 'signup' && inp(name, setName, 'text', 'Full name', 'name')}
        {inp(email, setEmail, 'email', 'Email address', 'off')}
        {inp(pass, setPass, 'password', '••••••••', 'new-password')}

        {mode === 'login' && (
          <div style={{ textAlign: 'right', marginTop: -4, marginBottom: 10 }}>
            <button
              type="button"
              onClick={handleForgotPassword}
              disabled={loading}
              style={{
                background: 'none', border: 'none', color: C.accent,
                fontSize: 12, fontFamily: fn, fontWeight: 600, cursor: 'pointer', padding: '2px 0',
              }}
            >
              Forgot password?
            </button>
          </div>
        )}

        {resetMsg && (
          <div style={{ fontSize: 12, color: C.green, marginBottom: 12, padding: '9px 12px', background: C.green + '18', borderRadius: 10, lineHeight: 1.5 }} className="msg-anim-fadein">
            {resetMsg}
          </div>
        )}

        {error && (
          <div style={{ fontSize: 12, color: C.red, marginBottom: 12, padding: '9px 12px', background: C.red + '18', borderRadius: 10, lineHeight: 1.5, display: 'flex', alignItems: 'center', gap: 6 }} className="msg-anim-fadein">
            <WarningIcon size={14} color={C.red} /> <span>{error}</span>
          </div>
        )}
        {fbStatus === 'loading' && (
          <div style={{ fontSize: 11, color: C.muted, marginBottom: 10, textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <AnimatedSpinner size={12} color={C.muted} /> Loading Firebase…
          </div>
        )}

        <button onClick={handleEmail} disabled={loading || fbStatus === 'loading'} style={{
          width: '100%', background: fbStatus === 'ready' ? C.accent : C.s4,
          border: 'none', borderRadius: 14, padding: '15px', color: fbStatus === 'ready' ? '#111' : C.muted,
          fontFamily: fn, fontWeight: 800, fontSize: 14,
          cursor: loading || fbStatus === 'loading' ? 'wait' : 'pointer',
          boxShadow: fbStatus === 'ready' ? C.accentShadow : 'none',
          opacity: loading ? 0.7 : 1, marginBottom: 12, transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
        }}>
          {loading ? '...' : mode === 'login' ? 'Log In' : 'Create Account'}
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div style={{ flex: 1, height: 1, background: C.border }} />
          <span style={{ color: C.muted, fontSize: 11, fontWeight: 600 }}>OR</span>
          <div style={{ flex: 1, height: 1, background: C.border }} />
        </div>

        <button onClick={handleGoogle} disabled={loading || fbStatus !== 'ready'} style={{
          width: '100%', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 14,
          padding: '13px', color: C.text, fontFamily: fn, fontWeight: 700, fontSize: 13,
          cursor: loading || fbStatus !== 'ready' ? 'not-allowed' : 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
          boxShadow: C.cardShadow, opacity: fbStatus !== 'ready' ? 0.5 : 1,
          backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
        }}>
          <svg width="18" height="18" viewBox="0 0 18 18">
            <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" />
            <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" />
            <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
            <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 6.29C4.672 4.163 6.656 3.58 9 3.58z" />
          </svg>
          Continue with Google
        </button>
      </div>
  );

  if (isDesktop) {
    return (
      <div className="msg-motion-page" style={{
        position: 'relative', background: C.bg, color: C.text, fontFamily: fn,
        width: '100%', minHeight: '100dvh', display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '40px 48px', boxSizing: 'border-box', overflow: 'hidden',
      }}>
        <div style={{ position: 'absolute', top: '-10%', left: '-5%', width: 420, height: 420, borderRadius: '50%', background: 'radial-gradient(circle, rgba(229,57,53,0.14) 0%, transparent 70%)', filter: 'blur(60px)', pointerEvents: 'none', zIndex: 0 }} />
        <div style={{ position: 'absolute', bottom: '-10%', right: '-5%', width: 440, height: 440, borderRadius: '50%', background: 'radial-gradient(circle, rgba(78,159,255,0.12) 0%, transparent 70%)', filter: 'blur(65px)', pointerEvents: 'none', zIndex: 0 }} />

        <div style={{
          position: 'relative', zIndex: 1, width: '100%', maxWidth: 1020,
          display: 'grid', gridTemplateColumns: '1.1fr 0.9fr', gap: 56, alignItems: 'center',
        }}>
          <div>
            {logoBlock}
            <h1 style={{ fontSize: 38, fontWeight: 800, color: C.text, lineHeight: 1.15, letterSpacing: '-0.03em', margin: '0 0 14px' }}>
              Manage your gym, members &amp; renewals in one place.
            </h1>
            <p style={{ fontSize: 15, color: C.sub, lineHeight: 1.65, margin: '0 0 28px', maxWidth: 460 }}>
              Built for modern gyms — owner console on desktop, fast mobile companion on iOS &amp; Android.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {[
                { icon: <CheckCircleIcon size={20} color={C.accent} />, title: 'Automated Renewal Reminders', desc: 'Track fees due and send instant push or WhatsApp reminders.' },
                { icon: <DumbbellIcon size={20} color={C.accent} />, title: 'Google Form & Live CSV Sync', desc: 'Scan to join, auto-sync sheets, and export master registers.' },
                { icon: <ShieldLockIcon size={20} color={C.accent} />, title: 'Dedicated Member & Owner Portals', desc: 'Workouts, diet, attendance & staff roles isolated per gym.' },
              ].map(f => (
                <div key={f.title} style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                  <div style={{
                    width: 40, height: 40, borderRadius: 12, flexShrink: 0,
                    background: `${C.accent}18`, border: `1px solid ${C.accent}33`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {f.icon}
                  </div>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, color: C.text, marginBottom: 2 }}>{f.title}</div>
                    <div style={{ fontSize: 12.5, color: C.sub, lineHeight: 1.5 }}>{f.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            {authCard}
            <div style={{ color: C.muted, fontSize: 11, marginTop: 14, textAlign: 'center', lineHeight: 1.6 }}>
              By continuing you agree to our{' '}
              <a href="/terms" onClick={(e) => { e.preventDefault(); setLegalPage('terms'); }} style={{ color: C.sub, textDecoration: 'underline', textUnderlineOffset: 2 }}>Terms &amp; Conditions</a>
              {' '}and{' '}
              <a href="/privacy" onClick={(e) => { e.preventDefault(); setLegalPage('privacy'); }} style={{ color: C.sub, textDecoration: 'underline', textUnderlineOffset: 2 }}>Privacy Policy</a>.
            </div>
            <LegalFooterLinks onOpen={setLegalPage} compact style={{ marginTop: 8 }} keys={['refund', 'shipping', 'contact']} />
          </div>
        </div>
        <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
      </div>
    );
  }

  return (
    <div className="msg-motion-page" style={{
      position: 'relative', background: C.bg, color: C.text, fontFamily: fn,
      display: 'flex', flexDirection: 'column', height: '100dvh', width: '100%', maxWidth: 430,
      margin: '0 auto', alignItems: 'center', justifyContent: 'center',
      padding: 'max(24px, env(safe-area-inset-top, 24px)) 24px max(24px, env(safe-area-inset-bottom, 24px))',
      boxSizing: 'border-box', overflowY: 'auto',
    }}>
      {/* Decorative ambient glassmorphic background glow blobs */}
      <div style={{ position: 'absolute', top: '10%', left: '-15%', width: 280, height: 280, borderRadius: '50%', background: 'radial-gradient(circle, rgba(217,154,43,0.15) 0%, transparent 70%)', filter: 'blur(40px)', pointerEvents: 'none', zIndex: 0 }} />
      <div style={{ position: 'absolute', bottom: '10%', right: '-15%', width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle, rgba(78,159,255,0.12) 0%, transparent 70%)', filter: 'blur(45px)', pointerEvents: 'none', zIndex: 0 }} />
      {logoBlock}
      {authCard}
      <div style={{ color: C.muted, fontSize: 11, marginTop: 14, textAlign: 'center', lineHeight: 1.6, zIndex: 1 }}>
        By continuing you agree to our{' '}
        <a href="/terms" onClick={(e) => { e.preventDefault(); setLegalPage('terms'); }} style={{ color: C.sub, textDecoration: 'underline', textUnderlineOffset: 2 }}>Terms &amp; Conditions</a>
        {' '}and{' '}
        <a href="/privacy" onClick={(e) => { e.preventDefault(); setLegalPage('privacy'); }} style={{ color: C.sub, textDecoration: 'underline', textUnderlineOffset: 2 }}>Privacy Policy</a>.
      </div>
      <div style={{ position: 'relative', zIndex: 1, marginTop: 8 }}>
        <LegalFooterLinks onOpen={setLegalPage} compact keys={['refund', 'shipping', 'contact']} />
      </div>
      <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
    </div>
  );
}
