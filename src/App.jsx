import { useState, useEffect, useRef, lazy, Suspense, Component } from 'react';
import { flushSync } from 'react-dom';
import { THEMES, C, fn, applyThemeVars } from './shared/theme.js';
import { getBrandConfig, applyBrandOverrides, clearDemoPreview } from './shared/brand.js';
import {
  AnimatedWarning,
  AnimatedSignal,
  AnimatedSearch,
  AnimatedLock,
  ZapIcon,
  RefreshIcon,
  SparklesIcon,
} from './components/visuals';
import {
  getFBAuth,
  getFBFirestore,
  getUserDoc,
  setUserDoc,
  serverTimestamp,
  findGymByOwnerUid,
  findMemberRecordsByUid,
  getGymByCode,
  createMemberDoc,
  loadMemberCloudState,
  saveMemberCloudState,
} from './shared/firebase.js';
import { App as CapApp } from '@capacitor/app';
import { SocialLogin } from '@capgo/capacitor-social-login';
import {
  setNotifSessionContext,
  clearNotifSessionContext,
  updateLastActive,
  ensureNotifChannels,
  attachPushListeners,
} from './shared/NotificationService.js';

// ────────────────────────────────────────────────────────────────────────────
// Error Boundary — catches MemberApp crashes, shows recovery UI (no blank screen)
// ────────────────────────────────────────────────────────────────────────────
export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(err, info) { console.error('[MSG] ErrorBoundary caught:', err, info); }
  render() {
    if (!this.state.hasError) return this.props.children;
    const { C: colors, fn: fontName, onRetry } = this.props;
    return (
      <div style={{
        background: colors?.bg || '#111', color: colors?.text || '#fff',
        height: '100dvh', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', padding: '32px 24px',
        fontFamily: fontName || 'sans-serif', textAlign: 'center',
      }}>
        <div style={{ marginBottom: 16 }}><AnimatedWarning size={52} color={colors?.accent || '#E53935'} /></div>
        <div style={{ fontSize: 20, fontWeight: 800, marginBottom: 8 }}>Something went wrong</div>
        <div style={{ fontSize: 13, color: colors?.sub || '#aaa', marginBottom: 28, lineHeight: 1.6 }}>
          {this.state.error?.message || 'An unexpected error occurred.'}
        </div>
        <button onClick={() => { this.setState({ hasError: false, error: null }); onRetry?.(); }}
          style={{ background: colors?.accent || '#D99A2B', border: 'none', borderRadius: 14,
            padding: '14px 32px', color: '#111', fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>
          Try Again
        </button>
      </div>
    );
  }
}

// ── Auth screens
import LoginScreen      from './auth/LoginScreen.jsx';
import ProfileSetupScreen from './auth/ProfileSetupScreen.jsx';
import GymOnboarding    from './auth/GymOnboarding.jsx';

// ── Role UIs
import OwnerDashboard   from './owner/OwnerDashboard.jsx';
import TrainerView      from './owner/TrainerView.jsx';

// ── Member App (static — no lazy-load/dynamic fetch issues in Capacitor)
import MemberApp from './MemberApp.jsx';
import WalkInJoinPage from './public/WalkInJoinPage.jsx';
import StartOnboardingPage, { NFC_START_STORAGE_KEY } from './public/StartOnboardingPage.jsx';
import { LegalPage, matchLegalPath } from './public/LegalPages.jsx';
import { Spinner, Skeleton } from './shared/primitives.jsx';

function getPendingNfcStart() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(NFC_START_STORAGE_KEY) || window.localStorage.getItem(NFC_START_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const maxAgeMs = 2 * 60 * 60 * 1000; // 2 hours
    if (!data?.expectedGymCode || !data?.startedAt || (Date.now() - Number(data.startedAt)) > maxAgeMs) {
      window.sessionStorage.removeItem(NFC_START_STORAGE_KEY);
      window.localStorage.removeItem(NFC_START_STORAGE_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

// ────────────────────────────────────────────────────────────────────────────
// Persistence helpers
// ────────────────────────────────────────────────────────────────────────────
const load = (key, fallback) => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const save = (key, val) => { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} };

// ────────────────────────────────────────────────────────────────────────────
// Root: MSG – role-based router
// ────────────────────────────────────────────────────────────────────────────
export default function MSG() {
  const brand = getBrandConfig();
  // ── Theme ──────────────────────────────────────────────────────────────────
  const [darkMode, setDarkMode] = useState(() => load('msg_dark', true));

  const toggleTheme = () => {
    const next = !darkMode;
    const nextTheme = THEMES[next ? 'dark' : 'light'];

    if (typeof document !== 'undefined' && 'startViewTransition' in document) {
      // View Transition API: snapshots old frame, runs synchronous render,
      // then compositor cross-fades old → new at 60/120fps.
      document.startViewTransition(() => {
        Object.assign(C, nextTheme);
        applyBrandOverrides(C);
        applyThemeVars(C);
        save('msg_dark', next);
        flushSync(() => {
          setDarkMode(next);
        });
      });
    } else {
      Object.assign(C, nextTheme);
      applyBrandOverrides(C);
      applyThemeVars(C);
      save('msg_dark', next);
      setDarkMode(next);
    }
  };

  // Sync body background and theme-color meta on mount + theme change
  useEffect(() => {
    applyBrandOverrides(C);
    applyThemeVars(C);
    document.body.style.background = C.bg;
    document.documentElement.style.background = C.bg;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', C.bg);
  }, [darkMode]);

  // ── Auth & Profile Resolution ──────────────────────────────────────────────
  const [user, setUser]         = useState(() => load('msg_user', null));
  const [gymId, setGymId]       = useState(() => load('msg_gym_id', null));
  const [gymName, setGymName]   = useState(() => load('msg_gym_name', ''));
  const [role, setRole]         = useState(() => load('msg_role', 'member'));
  // authStatus: 'initializing' | 'unauthenticated' | 'resolving_profile' | 'ready' | 'needs_onboarding' | 'profile_missing' | 'resolution_error'
  const [authStatus, setAuthStatus] = useState(() => {
    const cachedUser = load('msg_user', null);
    const cachedGymId = load('msg_gym_id', null);
    if (cachedUser && cachedGymId) return 'ready';
    if (!cachedUser) return 'unauthenticated';
    return 'resolving_profile';
  });
  const [resolutionError, setResolutionError] = useState(null);
  const [gymSubscriptionExpired, setGymSubscriptionExpired] = useState(false);
  const [showProfileSetup, setShowProfileSetup] = useState(false);
  const [nfcBypassed, setNfcBypassed] = useState(false);
  const [legalPageRoute, setLegalPageRoute] = useState(() => (
    typeof window !== 'undefined' ? matchLegalPath(window.location.pathname) : null
  ));
  const profileResolvingRef = useRef(false);
  const lastResolvedUidRef = useRef(null);

  useEffect(() => {
    const onPopState = () => {
      setLegalPageRoute(matchLegalPath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // ── Network status listener & offline awareness ────────────────────────────
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (user?.uid) {
        resolveUserProfile(user, false);
      }
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [user]);

  // ── Member state (persisted) ────────────────────────────────────────────────
  const [dietGoal, setDietGoalRaw]       = useState(() => load('msg_diet_goal', null));
  const [mealLog, setMealLogRaw]         = useState(() => load('msg_meal_log', []));
  const [weekPlan, setWeekPlanRaw]       = useState(() => load('msg_week_plan', null));
  const [progressLogs, setProgressLogsRaw] = useState(() => load('msg_progress', []));

  const setDietGoal     = v  => { setDietGoalRaw(v); save('msg_diet_goal', v); };
  const setMealLog      = upd => setMealLogRaw(prev => { const n = typeof upd === 'function' ? upd(prev) : upd; save('msg_meal_log', n); return n; });
  const setWeekPlan     = v   => { setWeekPlanRaw(v); save('msg_week_plan', v); };
  const setProgressLogs = upd => setProgressLogsRaw(prev => { const n = typeof upd === 'function' ? upd(prev) : upd; save('msg_progress', n); return n; });

  // ── Member Cloud Sync (hydrate on ready, debounced merge save) ──────────────
  const cloudHydratedRef = useRef(false);
  const skipNextCloudSaveRef = useRef(false);
  const cloudSyncTimerRef = useRef(null);

  useEffect(() => {
    const isMemberReady = Boolean(user?.uid && user.uid !== 'demo' && role === 'member' && authStatus === 'ready');
    if (!isMemberReady) {
      cloudHydratedRef.current = false;
      return;
    }
    let cancelled = false;
    (async () => {
      const cloud = await loadMemberCloudState(user.uid);
      if (cancelled) return;
      if (cloud) {
        const cloudUpdatedMs = cloud.updatedAt?.toMillis
          ? cloud.updatedAt.toMillis()
          : (cloud.updatedAt?.toDate ? cloud.updatedAt.toDate().getTime() : Number(cloud.updatedAt) || 0);
        const localSyncedMs = Number(load('msg_cloud_synced_at', 0)) || 0;
        const cloudNewer = cloudUpdatedMs > localSyncedMs;
        let appliedAny = false;

        if (cloud.dietGoal && (!load('msg_diet_goal', null) || cloudNewer)) {
          setDietGoalRaw(cloud.dietGoal); save('msg_diet_goal', cloud.dietGoal); appliedAny = true;
        }
        if (Array.isArray(cloud.mealLog) && cloud.mealLog.length > 0 && ((load('msg_meal_log', []) || []).length === 0 || cloudNewer)) {
          setMealLogRaw(cloud.mealLog); save('msg_meal_log', cloud.mealLog); appliedAny = true;
        }
        if (cloud.weekPlan && (!load('msg_week_plan', null) || cloudNewer)) {
          setWeekPlanRaw(cloud.weekPlan); save('msg_week_plan', cloud.weekPlan); appliedAny = true;
        }
        if (Array.isArray(cloud.progressLogs) && cloud.progressLogs.length > 0 && ((load('msg_progress', []) || []).length === 0 || cloudNewer)) {
          setProgressLogsRaw(cloud.progressLogs); save('msg_progress', cloud.progressLogs); appliedAny = true;
        }
        if (cloudUpdatedMs > 0) save('msg_cloud_synced_at', cloudUpdatedMs);
        if (appliedAny) skipNextCloudSaveRef.current = true;
      }
      cloudHydratedRef.current = true;
    })();
    return () => { cancelled = true; };
  }, [user?.uid, role, authStatus]); // eslint-disable-line

  useEffect(() => {
    if (!cloudHydratedRef.current) return;
    if (!user?.uid || user.uid === 'demo' || role !== 'member' || authStatus !== 'ready') return;
    if (skipNextCloudSaveRef.current) {
      skipNextCloudSaveRef.current = false;
      return;
    }
    if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
    cloudSyncTimerRef.current = setTimeout(async () => {
      const ok = await saveMemberCloudState(user.uid, {
        dietGoal,
        mealLog: Array.isArray(mealLog) ? mealLog.slice(0, 100) : [],
        weekPlan,
        progressLogs: Array.isArray(progressLogs) ? progressLogs.slice(-100) : [],
      });
      if (ok) save('msg_cloud_synced_at', Date.now());
    }, 1200);
    return () => {
      if (cloudSyncTimerRef.current) clearTimeout(cloudSyncTimerRef.current);
    };
  }, [dietGoal, mealLog, weekPlan, progressLogs, user?.uid, role, authStatus]); // eslint-disable-line

  // ── Global CSS + fonts + animations ───────────────────────────────────────
  useEffect(() => {
    if (!document.getElementById('msg-gf')) {
      const link = document.createElement('link');
      link.id = 'msg-gf'; link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap';
      document.head.appendChild(link);
    }
    if (!document.getElementById('msg-global-css')) {
      const style = document.createElement('style');
      style.id = 'msg-global-css';
      style.textContent = `
        html { height: -webkit-fill-available; }
        body { min-height: -webkit-fill-available; overscroll-behavior: none; }
        * { -webkit-tap-highlight-color: transparent; box-sizing: border-box; }
        .msg-scroll { overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; }
        @supports (height: 100dvh) { .msg-root { height: 100dvh !important; } }
        @supports not (height: 100dvh) { .msg-root { height: 100vh !important; height: -webkit-fill-available !important; } }
        /* Theme color transitions are handled by CSS custom properties (--msg-bg etc.) and View Transition API */
        .msg-scroll::-webkit-scrollbar { display: none; }

        /* ── CSS variable transitions — this is the primary smooth-theme mechanism ── */
        /* Any element can use var(--msg-bg), var(--msg-text) etc. and get free transitions. */
        :root {
          transition:
            --msg-bg      0s,
            background-color 0.42s cubic-bezier(0.25, 1, 0.5, 1),
            color            0.35s cubic-bezier(0.25, 1, 0.5, 1);
        }
        html, body, #root {
          background-color: var(--msg-bg, #080808) !important;
          color: var(--msg-text, #fff);
          transition:
            background-color 0.42s cubic-bezier(0.25, 1, 0.5, 1),
            color            0.35s cubic-bezier(0.25, 1, 0.5, 1);
        }

        /* ── Premium spring animation keyframes ── */
        @keyframes msgFadeSlideUp {
          from { opacity: 0; transform: translateY(12px) scale(0.99); filter: blur(2px); }
          to   { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
        }
        @keyframes msgFadeIn {
          from { opacity: 0; filter: blur(2px); }
          to   { opacity: 1; filter: blur(0); }
        }
        @keyframes msgScaleIn {
          from { opacity: 0; transform: scale(0.96); filter: blur(4px); }
          to   { opacity: 1; transform: scale(1); filter: blur(0); }
        }
        @keyframes msgSlideLeft {
          from { opacity: 0; transform: translateX(20px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        @keyframes msgSlideRight {
          from { opacity: 0; transform: translateX(-20px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        @keyframes msgPulse {
          0%, 100% { transform: scale(1); }
          50%      { transform: scale(1.02); }
        }
        @keyframes msgShimmer {
          0%   { background-position: -200% 0; }
          100% { background-position:  200% 0; }
        }
        @keyframes msgBounceIn {
          0%   { opacity: 0; transform: scale(0.94); }
          100% { opacity: 1; transform: scale(1); }
        }
        @keyframes msgDotBounce {
          0%, 80%, 100% { transform: translateY(0); opacity: 0.4; }
          40%            { transform: translateY(-4px); opacity: 1; }
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        /* ── Utility animation classes using Apple spring-like easings ── */
        .msg-anim-fadeup  { animation: msgFadeSlideUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) both; }
        .msg-anim-fadein  { animation: msgFadeIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) both; }
        .msg-anim-scalein { animation: msgScaleIn 0.6s cubic-bezier(0.16, 1, 0.3, 1) both; }
        .msg-anim-slide-l { animation: msgSlideLeft 0.5s cubic-bezier(0.16, 1, 0.3, 1) both; }
        .msg-anim-slide-r { animation: msgSlideRight 0.5s cubic-bezier(0.16, 1, 0.3, 1) both; }
        .msg-anim-bounce  { animation: msgBounceIn 0.6s cubic-bezier(0.16, 1, 0.3, 1) both; }

        /* ── Stagger delays ── */
        .msg-d2 { animation-delay: 0.10s; }
        .msg-d3 { animation-delay: 0.15s; }
        .msg-d4 { animation-delay: 0.20s; }
        .msg-d5 { animation-delay: 0.25s; }
        .msg-d6 { animation-delay: 0.30s; }

        /* ── Button interactions ── */
        button { transition: transform 0.15s, box-shadow 0.15s, opacity 0.15s, background 0.18s, border-color 0.18s !important; }
        button:active:not(:disabled) { transform: scale(0.96) !important; }

        /* ── Ripple shimmer on loading ── */
        .msg-shimmer {
          background: linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.06) 50%, transparent 100%);
          background-size: 200% 100%;
          animation: msgShimmer 1.5s infinite;
        }

        /* ── Nav dot bounce ── */
        .msg-nav-dot { animation: msgDotBounce 0.5s cubic-bezier(.22,.68,0,1.2) both; }

        /* ── Card hover lift ── */
        .msg-card-hover { transition: transform 0.2s, box-shadow 0.2s !important; }
        .msg-card-hover:hover { transform: translateY(-2px); }
      `;
      document.head.appendChild(style);
    }
  }, []);

  // ── Notification channels (idempotent — safe on every launch) ────────────
  useEffect(() => {
    ensureNotifChannels();
  }, []);

  // ── App foreground → update lastActiveAt (rate-limited) ─────────────────
  useEffect(() => {
    let handler;
    CapApp.addListener('appStateChange', (state) => {
      if (state.isActive && user?.uid) {
        updateLastActive(user.uid, gymId || null);
      }
    }).then(h => { handler = h; });
    return () => { handler?.remove(); };
  }, [user?.uid, gymId]); // eslint-disable-line

  // ── Android back button handler ────────────────────────────────────────────
  // Active screens register window.__msgGoBack() which returns true if handled.
  // We only call exitApp() when at root dashboard or root login with no in-app state.
  useEffect(() => {
    let handler;
    CapApp.addListener('backButton', () => {
      const handled = typeof window.__msgGoBack === 'function' && window.__msgGoBack();
      if (handled) return;

      // If user is on an error/recovery screen, back returns to login screen
      if (authStatus === 'resolution_error' || authStatus === 'profile_missing') {
        handleLogout();
        return;
      }

      // Nothing left in the in-app stack — exit
      CapApp.exitApp();
    }).then(h => { handler = h; });
    return () => { handler?.remove(); };
  }, [authStatus]);

  // ── Firebase Auth state sync (session restore on launch) ───────────────────
  useEffect(() => {
    let unsubscribeAuth = null;
    getFBAuth().then(auth => {
      unsubscribeAuth = auth.onAuthStateChanged(fbUser => {
        if (fbUser) {
          const u = {
            uid: fbUser.uid,
            name: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
            email: fbUser.email || '',
            photo: fbUser.photoURL || null,
          };
          setUser(u);
          save('msg_user', u);
          // Only trigger if not already resolved/resolving for this UID
          if (lastResolvedUidRef.current !== fbUser.uid) {
            resolveUserProfile(u, false);
          }
        } else {
          // Firebase reports no active user
          lastResolvedUidRef.current = null;
          const cachedUser = load('msg_user', null);
          const cachedGymId = load('msg_gym_id', null);

          // If offline and we have a valid cached session, preserve it!
          if (typeof navigator !== 'undefined' && !navigator.onLine && cachedUser && cachedGymId) {
            console.log('[MSG Auth] Device is offline, preserving active session.');
            setAuthStatus('ready');
            return;
          }

          if (!profileResolvingRef.current) {
            setUser(null);          save('msg_user', null);
            setGymId(null);         save('msg_gym_id', null);
            setRole('member');      save('msg_role', 'member');
            setGymName('');         save('msg_gym_name', '');
            setAuthStatus('unauthenticated');
          }
        }
      });
    }).catch(err => {
      console.warn('[MSG Auth] getFBAuth initialization issue:', err.message);
      const cachedUser = load('msg_user', null);
      const cachedGymId = load('msg_gym_id', null);
      if (cachedUser && cachedGymId) {
        setAuthStatus('ready');
      } else {
        setAuthStatus('unauthenticated');
      }
    });

    return () => {
      if (typeof unsubscribeAuth === 'function') unsubscribeAuth();
    };
  }, []); // eslint-disable-line

  // ── Resolve user profile & gym association from Firestore ──────────────────
  async function resolveUserProfile(userObj, isFreshLogin = false) {
    if (!userObj?.uid) {
      setAuthStatus('unauthenticated');
      return;
    }
    const uid = userObj.uid;
    lastResolvedUidRef.current = uid;
    profileResolvingRef.current = true;

    const cachedUser = load('msg_user', null);
    const cachedGymId = load('msg_gym_id', null);
    const hasValidSession = cachedUser?.uid === uid && !!cachedGymId;

    // Only show blocking loader if no valid cached session or user just submitted login form
    if (!hasValidSession || isFreshLogin) {
      setAuthStatus('resolving_profile');
    }
    setResolutionError(null);

    console.log(`[MSG Auth] Resolving profile for UID: ${uid} (freshLogin=${isFreshLogin}, hasValidSession=${hasValidSession})`);

    try {
      const userDoc = await getUserDoc(uid);

      if (userDoc) {
        console.log(`[MSG Auth] Profile confirmed for ${uid}: gymId=${userDoc.gymId}, role=${userDoc.role}`);
        const updatedUser = {
          uid,
          name: userDoc.name || userObj.name || userDoc.email?.split('@')[0] || 'User',
          email: userDoc.email || userObj.email || '',
          photo: userDoc.photo || userObj.photo || null,
          profile: userDoc.profile || null,
        };
        setUser(updatedUser);
        save('msg_user', updatedUser);
        if (userDoc.profile) {
          try { localStorage.setItem('msg_profile_details', JSON.stringify(userDoc.profile)); } catch {}
        }
        if (userDoc.photo) {
          try { localStorage.setItem('msg_profile_photo', userDoc.photo); } catch {}
        }

        if (userDoc.gymId) {
          const resolvedGymId = userDoc.gymId;
          const resolvedRole = userDoc.role || 'member';
          setGymId(resolvedGymId);
          save('msg_gym_id', resolvedGymId);
          setRole(resolvedRole);
          save('msg_role', resolvedRole);

          // Fast path: Immediately transition to ready state
          setAuthStatus('ready');
          profileResolvingRef.current = false;

          // Non-blocking background sync of gym metadata
          getFBFirestore().then(async (db) => {
            try {
              const gymSnap = await db.doc(`gyms/${resolvedGymId}`).get();
              if (gymSnap.exists) {
                const gymData = gymSnap.data();
                if (gymData.name) {
                  setGymName(gymData.name);
                  save('msg_gym_name', gymData.name);
                }
                // Subscription check for gym owner
                if (resolvedRole === 'owner') {
                  const subData = userDoc.subscription;
                  const isExpired = Boolean(
                    subData && (
                      subData.status === 'expired' ||
                      (typeof subData.expiresAt === 'number' && subData.expiresAt < Date.now())
                    )
                  );
                  setGymSubscriptionExpired(isExpired);
                } else {
                  setGymSubscriptionExpired(false);
                }
              }
            } catch (gymErr) {
              console.warn('[MSG Auth] Failed to fetch gym details (proceeding with known gymId):', gymErr.message);
            }
          }).catch(() => {});

          return;
        }

        // userDoc exists but gymId is null: Self-healing lookup in parallel
        const [ownedGym, memberRecord] = await Promise.all([
          findGymByOwnerUid(uid),
          findMemberRecordsByUid(uid),
        ]);

        if (ownedGym) {
          console.log(`[MSG Auth] Self-healed missing gymId from owned gym: ${ownedGym.id}`);
          setUserDoc(uid, { gymId: ownedGym.id, role: 'owner' }, true).catch(() => {});
          setGymId(ownedGym.id); save('msg_gym_id', ownedGym.id);
          setRole('owner'); save('msg_role', 'owner');
          setGymName(ownedGym.name || ''); save('msg_gym_name', ownedGym.name || '');
          setAuthStatus('ready');
          profileResolvingRef.current = false;
          return;
        }

        if (memberRecord && memberRecord.gymId) {
          console.log(`[MSG Auth] Self-healed missing gymId from member record: ${memberRecord.gymId}`);
          const memRole = memberRecord.role || 'member';
          setUserDoc(uid, { gymId: memberRecord.gymId, role: memRole }, true).catch(() => {});
          setGymId(memberRecord.gymId); save('msg_gym_id', memberRecord.gymId);
          setRole(memRole); save('msg_role', memRole);
          setAuthStatus('ready');
          profileResolvingRef.current = false;
          return;
        }

        // Confirmed: user doc exists in Firestore, but definitely has no gym
        const activeBrand = getBrandConfig();
        const pendingNfcJoin = getPendingNfcStart();
        if (activeBrand.lockedGymCode && !activeBrand.isDemoPreview && !pendingNfcJoin?.expectedGymCode) {
          try {
            const targetGym = await getGymByCode(activeBrand.lockedGymCode);
            if (targetGym?.id) {
              const db = await getFBFirestore();
              await setUserDoc(uid, {
                uid,
                name: updatedUser.name || '',
                email: updatedUser.email || '',
                photo: updatedUser.photo || null,
                role: 'member',
                gymId: targetGym.id,
                joinCode: activeBrand.lockedGymCode,
                joinedAt: serverTimestamp(),
                lastActiveAt: serverTimestamp(),
              }, true);
              await Promise.all([
                createMemberDoc(targetGym.id, uid, {
                  name: updatedUser.name || '',
                  email: updatedUser.email || '',
                  phone: '',
                  role: 'member',
                }),
                db.doc(`gyms/${targetGym.id}/member_codes/${uid.slice(0, 6).toUpperCase()}`).set({ uid }),
              ]);
              setGymId(targetGym.id); save('msg_gym_id', targetGym.id);
              setRole('member'); save('msg_role', 'member');
              setGymName(targetGym.name || activeBrand.appName || '');
              save('msg_gym_name', targetGym.name || activeBrand.appName || '');
              setAuthStatus('ready');
              profileResolvingRef.current = false;
              return;
            }
          } catch (autoJoinErr) {
            console.warn('[MSG Brand] Locked gym auto-join failed:', autoJoinErr?.message || autoJoinErr);
          }
        }
        setGymId(null); save('msg_gym_id', null);
        setGymName(''); save('msg_gym_name', '');
        setAuthStatus('needs_onboarding');
        profileResolvingRef.current = false;
        return;
      }

      // userDoc is NOT in Firestore
      if (typeof navigator !== 'undefined' && !navigator.onLine && cachedGymId) {
        console.log('[MSG Auth] Offline and user doc not in Firestore cache, preserving local session.');
        setAuthStatus('ready');
        profileResolvingRef.current = false;
        return;
      }

      console.warn(`[MSG Auth] No user doc at users/${uid}. Performing self-healing check...`);
      const [ownedGym, memberRecord] = await Promise.all([
        findGymByOwnerUid(uid),
        findMemberRecordsByUid(uid),
      ]);

      if (ownedGym) {
        console.log(`[MSG Auth] Self-healed user doc: user owns gym ${ownedGym.id}`);
        await setUserDoc(uid, {
          uid,
          name: userObj.name || 'Gym Owner',
          email: userObj.email || '',
          photo: userObj.photo || null,
          role: 'owner',
          gymId: ownedGym.id,
          createdAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
        });
        setGymId(ownedGym.id); save('msg_gym_id', ownedGym.id);
        setRole('owner'); save('msg_role', 'owner');
        setGymName(ownedGym.name || ''); save('msg_gym_name', ownedGym.name || '');
        setAuthStatus('ready');
        profileResolvingRef.current = false;
        return;
      }

      if (memberRecord && memberRecord.gymId) {
        console.log(`[MSG Auth] Self-healed user doc: member record in gym ${memberRecord.gymId}`);
        const memRole = memberRecord.role || 'member';
        await setUserDoc(uid, {
          uid,
          name: userObj.name || memberRecord.name || 'Member',
          email: userObj.email || memberRecord.email || '',
          photo: userObj.photo || null,
          role: memRole,
          gymId: memberRecord.gymId,
          createdAt: serverTimestamp(),
          lastActiveAt: serverTimestamp(),
        });
        setGymId(memberRecord.gymId); save('msg_gym_id', memberRecord.gymId);
        setRole(memRole); save('msg_role', memRole);
        setAuthStatus('ready');
        profileResolvingRef.current = false;
        return;
      }

      // Automatically initialize new member profile & proceed directly to onboarding (or auto-join locked white-label gym)
      console.log(`[MSG Auth] Initializing new member profile for ${uid}`);
      const activeBrandNew = getBrandConfig();
      const pendingNfcNew = getPendingNfcStart();
      if (activeBrandNew.lockedGymCode && !activeBrandNew.isDemoPreview && !pendingNfcNew?.expectedGymCode) {
        try {
          const targetGym = await getGymByCode(activeBrandNew.lockedGymCode);
          if (targetGym?.id) {
            const db = await getFBFirestore();
            await setUserDoc(uid, {
              uid,
              name: userObj.name || userObj.email?.split('@')[0] || 'Member',
              email: userObj.email || '',
              photo: userObj.photo || null,
              role: 'member',
              gymId: targetGym.id,
              joinCode: activeBrandNew.lockedGymCode,
              joinedAt: serverTimestamp(),
              createdAt: serverTimestamp(),
              lastActiveAt: serverTimestamp(),
            }, true);
            await Promise.all([
              createMemberDoc(targetGym.id, uid, {
                name: userObj.name || userObj.email?.split('@')[0] || 'Member',
                email: userObj.email || '',
                phone: '',
                role: 'member',
              }),
              db.doc(`gyms/${targetGym.id}/member_codes/${uid.slice(0, 6).toUpperCase()}`).set({ uid }),
            ]);
            setGymId(targetGym.id); save('msg_gym_id', targetGym.id);
            setRole('member'); save('msg_role', 'member');
            setGymName(targetGym.name || activeBrandNew.appName || '');
            save('msg_gym_name', targetGym.name || activeBrandNew.appName || '');
            setAuthStatus('ready');
            profileResolvingRef.current = false;
            return;
          }
        } catch (autoJoinErr) {
          console.warn('[MSG Brand] Locked gym auto-join failed:', autoJoinErr?.message || autoJoinErr);
        }
      }
      await setUserDoc(uid, {
        uid,
        name: userObj.name || userObj.email?.split('@')[0] || 'Member',
        email: userObj.email || '',
        photo: userObj.photo || null,
        role: 'member',
        createdAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
      });
      setGymId(null); save('msg_gym_id', null);
      setRole('member'); save('msg_role', 'member');
      setAuthStatus('needs_onboarding');
      profileResolvingRef.current = false;
    } catch (err) {
      console.error(`[MSG Auth] Profile resolution error for ${uid}:`, err);
      // Fallback: Check if cached session matches this UID
      const currentCachedUser = load('msg_user', null);
      const currentCachedGymId = load('msg_gym_id', null);
      if (currentCachedUser && currentCachedUser.uid === uid && currentCachedGymId) {
        console.log('[MSG Auth] Network error during resolution. Using cached session as temporary fallback.');
        setAuthStatus('ready');
        profileResolvingRef.current = false;
        return;
      }
      setResolutionError(err?.message || 'Unable to connect to database. Please check your connection.');
      setAuthStatus('resolution_error');
      profileResolvingRef.current = false;
    }
  }

  // ── Login handler ──────────────────────────────────────────────────────────
  const handleLogin = (u) => {
    const prevUser = load('msg_user', null);
    if (!prevUser || prevUser.uid !== u.uid) {
      setDietGoal(null); setMealLog([]); setWeekPlan(null); setProgressLogs([]);
      setGymId(null); setRole('member');
      save('msg_gym_id', null); save('msg_role', 'member');
      localStorage.removeItem('msg_setup_done');
      localStorage.removeItem('msg_profile_details');
      localStorage.removeItem('msg_profile_photo');
    }
    const safeUser = { ...u, name: u.name || u.email?.split('@')[0] || 'User' };
    setUser(safeUser); save('msg_user', safeUser);
    resolveUserProfile(safeUser, true);
  };

  // ── Setup new account handler (explicit user confirmation from recovery) ──
  const handleSetupNewAccount = async () => {
    if (!user?.uid) return;
    setAuthStatus('resolving_profile');
    try {
      await setUserDoc(user.uid, {
        uid: user.uid,
        name: user.name || '',
        email: user.email || '',
        photo: user.photo || null,
        role: 'member',
        createdAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
      });
      setAuthStatus('needs_onboarding');
    } catch (err) {
      console.error('[MSG Auth] Failed to initialize user document:', err);
      setResolutionError(err?.message || 'Failed to initialize account.');
      setAuthStatus('resolution_error');
    }
  };

  // ── Sync NotificationService session context whenever user/gymId/role change
  useEffect(() => {
    if (user?.uid && gymId) {
      setNotifSessionContext(user.uid, gymId, role);
      // Update lastActiveAt on fresh login / cold-start restore
      updateLastActive(user.uid, gymId);
      // Attach persistent push listeners (once per session; handlers are idempotent)
      attachPushListeners({
        // Route navigation callback: navigate member to tab, owner to nav section
        onNavigate: (route) => {
          // Store pending route; each role's UI reads this on mount
          try { localStorage.setItem('msg_pending_route', route); } catch {}
          // Trigger custom event for in-app subscribers to react immediately
          window.dispatchEvent(new CustomEvent('msg_notif_route', { detail: route }));
        },
      });
    } else if (!user) {
      clearNotifSessionContext();
    }
  }, [user?.uid, gymId, role]); // eslint-disable-line

  // ── Logout handler ─────────────────────────────────────────────────────────
  const handleLogout = () => {
    // Clear React state FIRST so the UI returns to LoginScreen immediately.
    // Auth cleanup runs in the background — a hanging Firebase/network call
    // must never block the UI from updating.
    setUser(null);          save('msg_user', null);
    setGymId(null);         save('msg_gym_id', null);
    setRole('member');      save('msg_role', 'member');
    setGymName('');         save('msg_gym_name', '');
    setMealLog([]);         setProgressLogs([]);  setDietGoal(null);  setWeekPlan(null);
    localStorage.removeItem('msg_setup_done');
    localStorage.removeItem('msg_profile_details');
    localStorage.removeItem('msg_profile_photo');
    localStorage.removeItem('msg_pending_route');
    localStorage.removeItem('msg_diet_goal');
    localStorage.removeItem('msg_meal_log');
    localStorage.removeItem('msg_week_plan');
    localStorage.removeItem('msg_progress');
    localStorage.removeItem('msg_cloud_synced_at');
    localStorage.removeItem('msg_owner_tutorial_done');
    localStorage.removeItem('msg_tutorial_done');
    cloudHydratedRef.current = false;
    skipNextCloudSaveRef.current = false;
    if (cloudSyncTimerRef.current) {
      clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }
    try {
      const toClear = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith('msg_water_') || k.startsWith('msg_workout_'))) {
          toClear.push(k);
        }
      }
      toClear.forEach(k => localStorage.removeItem(k));
    } catch {}
    setGymSubscriptionExpired(false);
    clearNotifSessionContext();
    profileResolvingRef.current = false;
    lastResolvedUidRef.current = null;
    setShowProfileSetup(false);
    setResolutionError(null);
    setAuthStatus('unauthenticated');
    // Background cleanup (fire-and-forget — errors are swallowed intentionally)
    try {
      getFBAuth().then(auth => {
        try {
          auth.signOut().catch(e => console.warn('Firebase signOut promise error:', e));
        } catch (e) {
          console.warn('Firebase signOut throw error:', e);
        }
      }).catch(e => console.warn('getFBAuth error during signOut:', e));
    } catch (e) {
      console.warn('Firebase signOut failed to initiate:', e);
    }
    try {
      SocialLogin.logout({ provider: 'google' }).catch(e => {
        console.warn('SocialLogin.logout promise error:', e);
      });
    } catch (e) {
      console.warn('SocialLogin logout failed to initiate:', e);
    }
  };

  // ── Gym joined callback ────────────────────────────────────────────────────
  const handleGymJoined = (gId, gRole, gName) => {
    setGymId(gId);     save('msg_gym_id', gId);
    setRole(gRole);    save('msg_role', gRole);
    setGymName(gName); save('msg_gym_name', gName);
    setAuthStatus('ready');
  };

  // Sync state between tabs if another tab changes it
  useEffect(() => {
    const handleStorage = (e) => {
      if (e.key === 'msg_gym_name') setGymName(e.newValue || '');
    };
    const handleCustom = (e) => {
      setGymName(e.detail);
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener('msg_gym_name_changed', handleCustom);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('msg_gym_name_changed', handleCustom);
    };
  }, []);

  // ── One-time data migration ────────────────────────────────────────────────
  useEffect(() => {
    if (load('msg_data_version', 1) < 2) {
      setMealLog([]); setProgressLogs([]); setDietGoal(null); setWeekPlan(null);
      save('msg_data_version', 2);
    }
  }, []); // eslint-disable-line

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER DECISION TREE
  // ─────────────────────────────────────────────────────────────────────────

  const fullPageLoader = (
    <div style={{ background: C.bg, height: '100dvh', width: '100%', padding: 'env(safe-area-inset-top) 20px 20px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center' }}>
      <div style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 24, alignItems: 'center' }}>
        <div className="msg-shimmer" style={{ width: 68, height: 68, borderRadius: '50%', background: C.s2, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
          <ZapIcon size={32} color={C.accent} fill />
        </div>
        <div style={{ fontFamily: fn, fontSize: 18, fontWeight: 700, color: C.text }}>
          Verifying Account…
        </div>
        <div style={{ fontSize: 13, color: C.sub, textAlign: 'center', maxWidth: 280, lineHeight: 1.5 }}>
          Checking your profile and gym access. Please hold on.
        </div>
      </div>
    </div>
  );

  // 0a. Public legal & policy routes (/terms, /privacy, /refund, /shipping, /contact) — no login required
  if (legalPageRoute) {
    return (
      <LegalPage
        initialPage={legalPageRoute}
        syncUrl
        onClose={() => {
          try { window.history.pushState(null, '', '/'); } catch {}
          setLegalPageRoute(null);
        }}
      />
    );
  }

  // 0. Public counter QR walk-in registration route (/join/:gymCode) — no login required
  const walkInMatch = typeof window !== 'undefined'
    ? window.location.pathname.match(/^\/join\/([A-Za-z0-9]{4,12})\/?$/)
    : null;
  if (walkInMatch) {
    return <WalkInJoinPage code={walkInMatch[1].toUpperCase()} />;
  }

  // 0b. Public NFC / QR tap-to-join onboarding route (/start/:gymCode)
  const startMatch = typeof window !== 'undefined'
    ? window.location.pathname.match(/^\/start\/([A-Za-z0-9]{4,12})\/?$/)
    : null;
  if (startMatch && !nfcBypassed) {
    return (
      <StartOnboardingPage
        code={startMatch[1].toUpperCase()}
        onContinue={() => setNfcBypassed(true)}
      />
    );
  }

  // 1. Loading / verifying profile
  if (authStatus === 'initializing' || authStatus === 'resolving_profile') {
    return fullPageLoader;
  }

  // 2. Unauthenticated
  if (authStatus === 'unauthenticated' || !user) {
    return <LoginScreen onLogin={handleLogin} darkMode={darkMode} />;
  }

  // 3. Connection / resolution error state
  if (authStatus === 'resolution_error') {
    return (
      <div style={{ background: C.bg, height: '100dvh', width: '100%', padding: '32px 24px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', fontFamily: fn }}>
        <div style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div style={{ marginBottom: 16 }}><AnimatedSignal size={56} color={C.accent} /></div>
        <div style={{ fontSize: 20, fontWeight: 800, color: C.text, marginBottom: 8 }}>Connection Problem</div>
        <div style={{ fontSize: 13, color: C.sub, marginBottom: 20, lineHeight: 1.6, maxWidth: 320 }}>
          {resolutionError || 'Unable to connect to the database to verify your gym profile.'}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
          <button
            onClick={() => resolveUserProfile(user, true)}
            style={{
              background: C.accent, border: 'none', borderRadius: 14, padding: '14px',
              color: '#111', fontWeight: 800, fontSize: 14, cursor: 'pointer',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <RefreshIcon size={16} color="#111" /> Retry Connection
            </span>
          </button>
          {load('msg_gym_id', null) && (
            <button
              onClick={() => setAuthStatus('ready')}
              style={{
                background: C.s2, border: `1px solid ${C.border}`, borderRadius: 14, padding: '13px',
                color: C.text, fontWeight: 700, fontSize: 13, cursor: 'pointer',
              }}
            >
              Continue Offline
            </button>
          )}
          <button
            onClick={handleLogout}
            style={{
              background: 'none', border: 'none', color: C.muted, padding: '10px',
              fontWeight: 600, fontSize: 12, cursor: 'pointer',
            }}
          >
            Sign Out / Return to Login
          </button>
        </div>
        </div>
      </div>
    );
  }

  // 4. Missing profile recovery state (explicit choice to prevent duplicate accounts)
  if (authStatus === 'profile_missing') {
    return (
      <div style={{ background: C.bg, height: '100dvh', width: '100%', padding: '32px 24px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', textAlign: 'center', fontFamily: fn }}>
        <div style={{ width: '100%', maxWidth: 400, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div style={{ marginBottom: 16 }}><AnimatedSearch size={52} color={C.accent} /></div>
        <div style={{ fontSize: 20, fontWeight: 800, color: C.text, marginBottom: 8 }}>Profile Recovery</div>
        <div style={{ fontSize: 13, color: C.sub, marginBottom: 24, lineHeight: 1.6, maxWidth: 320 }}>
          We authenticated <strong style={{ color: C.text }}>{user?.email || 'your account'}</strong>, but did not find an active gym profile.
          <br/><br/>
          To prevent duplicate records, please confirm:
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%' }}>
          <button
            onClick={() => resolveUserProfile(user, true)}
            style={{
              background: C.s2, border: `1px solid ${C.border}`, borderRadius: 14, padding: '14px',
              color: C.text, fontWeight: 700, fontSize: 14, cursor: 'pointer',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <RefreshIcon size={16} color={C.text} /> Re-check Database
            </span>
          </button>
          <button
            onClick={handleSetupNewAccount}
            style={{
              background: C.accent, border: 'none', borderRadius: 14, padding: '14px',
              color: '#111', fontWeight: 800, fontSize: 14, cursor: 'pointer',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <SparklesIcon size={16} color="#111" /> Set Up Account As New
            </span>
          </button>
          <button
            onClick={handleLogout}
            style={{
              background: 'none', border: 'none', color: C.muted, padding: '10px',
              fontWeight: 600, fontSize: 12, cursor: 'pointer',
            }}
          >
            Sign Out / Switch Account
          </button>
        </div>
        </div>
      </div>
    );
  }

  // 5. Profile setup for new signups
  if (showProfileSetup) return (
    <ProfileSetupScreen
      user={user}
      onComplete={u => {
        setUser(u); save('msg_user', u);
        setShowProfileSetup(false);
      }}
      onBackToLogin={handleLogout}
    />
  );

  // 6. Confirmed needs onboarding
  const pendingNfc = getPendingNfcStart();
  if (authStatus === 'needs_onboarding' || !gymId) return (
    <GymOnboarding
      user={user}
      onGymJoined={handleGymJoined}
      darkMode={darkMode}
      onBackToLogin={handleLogout}
      expectedGymCode={pendingNfc?.expectedGymCode || ''}
      expectedGymName={pendingNfc?.gymName || ''}
    />
  );

  // 5. Subscription check (hard lock for non-owners; owners get an in-dashboard renewal banner)
  if (gymSubscriptionExpired && role !== 'owner') return (
    <div style={{ background: C.bg, height: '100dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '0 24px', textAlign: 'center' }}>
      <div style={{ marginBottom: 16 }}><AnimatedLock size={56} color={C.accent} /></div>
      <div style={{ fontFamily: fn, fontSize: 24, fontWeight: 800, color: C.text, marginBottom: 12 }}>Gym Subscription Inactive</div>
      <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.6, marginBottom: 32 }}>
        Your gym owner's MSG subscription has expired. <br/>
        Please contact them to renew it so you can continue training.
      </div>
      <button onClick={handleLogout} style={{
        background: C.s2, border: `1px solid ${C.border}`, borderRadius: 12,
        padding: '12px 24px', color: C.text, fontFamily: fn, fontWeight: 700, fontSize: 13, cursor: 'pointer'
      }}>Logout</button>
    </div>
  );

  // 6. Role-based routing
  const effectiveGymName = brand.isDemoPreview && brand.appName ? brand.appName : gymName;

  const appContent = (() => {
    if (role === 'owner') return (
      <ErrorBoundary C={C} fn={fn} onRetry={() => { /* just reset error state — don't clear gymId */ }}>
        <OwnerDashboard
          gymId={gymId}
          gymName={effectiveGymName}
          user={user}
          onLogout={handleLogout}
          darkMode={darkMode}
          onToggleTheme={toggleTheme}
          subscriptionExpired={gymSubscriptionExpired}
        />
      </ErrorBoundary>
    );

    if (role === 'trainer') return (
      <TrainerView
        gymId={gymId}
        user={user}
        onLogout={handleLogout}
      />
    );

    // Default: member app
    return (
      <ErrorBoundary C={C} fn={fn} onRetry={() => { /* just reset error state — don't clear gymId */ }}>
        <MemberApp
          user={user}
          gymId={gymId}
          gymName={effectiveGymName}
          darkMode={darkMode}
          onToggleTheme={toggleTheme}
          onLogout={handleLogout}
          dietGoal={dietGoal}       setDietGoal={setDietGoal}
          mealLog={mealLog}         setMealLog={setMealLog}
          weekPlan={weekPlan}       setWeekPlan={setWeekPlan}
          progressLogs={progressLogs} setProgressLogs={setProgressLogs}
        />
      </ErrorBoundary>
    );
  })();

  return (
    <>
      {brand.isDemoPreview && (
        <div style={{
          position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
          left: '50%', transform: 'translateX(-50%)', zIndex: 9998,
          background: 'rgba(18, 18, 22, 0.94)', border: `1px solid ${C.accent}66`,
          backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
          borderRadius: 20, padding: '5px 10px 5px 12px', display: 'flex', alignItems: 'center', gap: 8,
          boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
        }}>
          <span style={{ fontFamily: fn, fontSize: 11, fontWeight: 700, color: '#fff', whiteSpace: 'nowrap' }}>
            Demo Preview: {brand.appName || effectiveGymName || 'Gym'}
          </span>
          <button
            type="button"
            onClick={clearDemoPreview}
            style={{
              background: C.accent, color: '#111', border: 'none', borderRadius: 12,
              padding: '2px 8px', fontSize: 10, fontWeight: 800, cursor: 'pointer',
            }}
          >
            Exit
          </button>
        </div>
      )}
      {!isOnline && (
        <div style={{
          position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 8px)',
          left: '50%', transform: 'translateX(-50%)', zIndex: 9999,
          background: 'rgba(26, 26, 30, 0.94)', border: '1px solid rgba(255, 255, 255, 0.15)',
          backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
          borderRadius: 20, padding: '5px 12px', display: 'flex', alignItems: 'center', gap: 6,
          boxShadow: '0 4px 16px rgba(0,0,0,0.35)', pointerEvents: 'none',
        }}>
          <AnimatedSignal size={13} color="#f59e0b" />
          <span style={{ fontFamily: fn, fontSize: 11, fontWeight: 700, color: '#f59e0b', letterSpacing: '0.02em' }}>
            Offline Mode
          </span>
          <span style={{ fontSize: 10, color: '#888' }}>· local data</span>
        </div>
      )}
      {appContent}
    </>
  );
}
