// MemberApp.jsx — Lean orchestrator: imports all sections from src/member/
import { useState, useEffect, useRef, Component } from 'react';
import { THEMES, C, fn } from './shared/theme.js';
import { UserAvatar } from './shared/primitives.jsx';
import AmbientBackground from './shared/AmbientBackground.jsx';
import msgLogoExact from './assets/msg_logo_exact.svg';
import msgLogoWhite from './assets/msg_logo_white.svg';
import { trackActivity, updateUserDoc, getFBFirestore } from './shared/firebase.js';
import { useIsDesktop } from './shared/useIsDesktop.js';
import { getBrandConfig } from './shared/brand.js';
import { AnimatedWarning, StarBadge, SunIcon, MoonIcon, LogoutIcon, UserIcon, SettingsIcon } from './components/visuals';

// ── Per-section error boundary (keeps crashes isolated to one tab) ────────────
class SectionErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, error: null }; }
  static getDerivedStateFromError(error) { return { hasError: true, error }; }
  componentDidCatch(err, info) { console.error('[MSG] Section crash:', err, info); }
  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div style={{
        padding: '48px 24px', textAlign: 'center',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
      }}>
        <div style={{ marginBottom: 8 }}><AnimatedWarning size={42} color={C.accent} /></div>
        <div style={{ fontFamily: fn, fontSize: 17, fontWeight: 800, color: C.text }}>Something went wrong</div>
        <div style={{ fontSize: 12, color: C.sub, lineHeight: 1.6, maxWidth: 280 }}>
          {this.state.error?.message || 'An unexpected error occurred in this section.'}
        </div>
        <button
          onClick={() => this.setState({ hasError: false, error: null })}
          style={{
            background: C.accent, border: 'none', borderRadius: 12,
            padding: '12px 28px', color: '#111', fontWeight: 800, fontSize: 13,
            cursor: 'pointer', marginTop: 8,
          }}
        >
          Try Again
        </button>
      </div>
    );
  }
}

// ── Section imports ──────────────────────────────────────────────────────────
import HomeSection from './member/HomeSection.jsx';
import WorkoutSection from './member/WorkoutSection.jsx';
import DietSection from './member/DietSection.jsx';
import StoreSection from './member/StoreSection.jsx';
import ProgressSection from './member/ProgressSection.jsx';
import ProfileScreen from './member/ProfileScreen.jsx';
import SettingsScreen from './member/SettingsScreen.jsx';
import { LanguageScreen } from './member/SettingsScreen.jsx';
import { ProfileDropdown, LogProgressModal, BottomNavAnimated } from './member/Navigation.jsx';
import ProfileSetupScreen from './member/ProfileSetupScreen.jsx';
import { TutorialOverlay } from './member/ProfileSetupScreen.jsx';

export default function MemberApp({
  user, darkMode, onToggleTheme, onLogout,
  gymId, gymName,
  dietGoal, setDietGoal, mealLog, setMealLog, weekPlan, setWeekPlan,
  progressLogs, setProgressLogs,
}) {
  Object.assign(C, THEMES[darkMode ? 'dark' : 'light']);
  const isDesktop = useIsDesktop();
  const brand = getBrandConfig();

  const [tab, setTab] = useState('home');
  const [showProfile, setShowProfile] = useState(false);
  const [showLogModal, setShowLogModal] = useState(false);
  const [profileScreen, setProfileScreen] = useState(null);
  const [childBackHandler, setChildBackHandler] = useState(null);

  const [setupDone, setSetupDone] = useState(() => !!localStorage.getItem('msg_setup_done') || !!user?.profile);
  const [showTutorial, setShowTutorial] = useState(false);

  // Push listeners are now attached centrally in App.jsx via NotificationService.
  // Notification tap routing comes through the 'msg_notif_route' custom event.
  useEffect(() => {
    const handleNotifRoute = (e) => {
      const route = e.detail;
      if (route && views[route]) {
        navigate(route);
        try { localStorage.removeItem('msg_pending_route'); } catch {}
      } else if (route === 'home') {
        navigate('home');
        try { localStorage.removeItem('msg_pending_route'); } catch {}
      }
    };
    window.addEventListener('msg_notif_route', handleNotifRoute);
    // Also handle pending route set while app was closed
    try {
      const pending = localStorage.getItem('msg_pending_route');
      if (pending) {
        localStorage.removeItem('msg_pending_route');
        setTimeout(() => navigate(pending), 300); // after first render
      }
    } catch {}
    return () => window.removeEventListener('msg_notif_route', handleNotifRoute);
  }, []); // eslint-disable-line

  // ── Tab navigation history for Android back button ──────────────────────
  const tabHistoryRef = useRef(['home']);

  const navigate = (newTab) => {
    if (newTab !== tab) {
      tabHistoryRef.current = [...tabHistoryRef.current, newTab];
    }
    setTab(newTab);
  };

  useEffect(() => {
    window.__msgGoBack = () => {
      if (!setupDone) return true;
      if (showTutorial) return true;
      if (profileScreen) { setProfileScreen(null); return true; }
      if (childBackHandler) {
        const handled = childBackHandler();
        if (handled) return true;
      }
      if (showLogModal) { setShowLogModal(false); return true; }
      if (showProfile) { setShowProfile(false); return true; }
      if (tabHistoryRef.current.length > 1) {
        tabHistoryRef.current = tabHistoryRef.current.slice(0, -1);
        setTab(tabHistoryRef.current[tabHistoryRef.current.length - 1]);
        return true;
      }
      if (tab !== 'home') { tabHistoryRef.current = ['home']; setTab('home'); return true; }
      return false;
    };
    return () => { window.__msgGoBack = null; };
  }, [setupDone, showTutorial, profileScreen, childBackHandler, showLogModal, showProfile, tab]);

  const handleSaveProgress = (entry) => {
    setProgressLogs(l => [...l, entry]);
    if (user?.uid && gymId && user.uid !== 'demo') {
      trackActivity(user.uid, gymId, 'progress');
    }
  };

  const prevMealCount = useRef(mealLog.length);
  useEffect(() => {
    if (mealLog.length > prevMealCount.current) {
      if (user?.uid && gymId && user.uid !== 'demo') {
        trackActivity(user.uid, gymId, 'diet');
      }
    }
    prevMealCount.current = mealLog.length;
  }, [mealLog.length, user?.uid, gymId]);

  const views = {
    home: (
      <SectionErrorBoundary key="home">
        <HomeSection
          mealLog={mealLog}
          progressLogs={progressLogs}
          dietGoal={dietGoal}
          onLogClick={() => setShowLogModal(true)}
          user={user}
          gymId={gymId}
          onAchievementsClick={() => setProfileScreen('profile')}
          setBackHandler={setChildBackHandler}
        />
      </SectionErrorBoundary>
    ),
    workout: <SectionErrorBoundary key="workout"><WorkoutSection weekPlan={weekPlan} setWeekPlan={setWeekPlan} user={user} gymId={gymId} setBackHandler={setChildBackHandler} /></SectionErrorBoundary>,
    diet:    <SectionErrorBoundary key="diet"><DietSection dietGoal={dietGoal} setDietGoal={setDietGoal} mealLog={mealLog} setMealLog={setMealLog} /></SectionErrorBoundary>,
    store:   <SectionErrorBoundary key="store"><StoreSection gymId={gymId} user={user} setBackHandler={setChildBackHandler} /></SectionErrorBoundary>,
    progress: <SectionErrorBoundary key="progress"><ProgressSection logs={progressLogs} onLogClick={() => setShowLogModal(true)} onDelete={i => setProgressLogs(l => l.filter((_, j) => j !== i))} /></SectionErrorBoundary>,
  };

  if (!setupDone) {
    return (
      <ProfileSetupScreen
        user={user}
        onComplete={(completedUser) => {
          localStorage.setItem('msg_setup_done', '1');
          if (completedUser?.profile) {
            try { localStorage.setItem('msg_profile_details', JSON.stringify(completedUser.profile)); } catch {}
          }
          if (completedUser?.uid && completedUser.uid !== 'demo' && completedUser?.profile) {
            const p = completedUser.profile;
            const cleanPhone = String(p.phone || completedUser.phone || '').replace(/\D/g, '').slice(0, 15);
            const cleanName = completedUser.name || user?.name || '';
            const optIn = p.whatsappOptIn !== false;
            updateUserDoc(completedUser.uid, {
              ...(cleanName ? { name: cleanName } : {}),
              ...(cleanPhone ? { phone: cleanPhone } : {}),
              profile: p,
            }).catch(() => {});
            if (gymId) {
              getFBFirestore().then(db => {
                db.doc(`members/${gymId}_${completedUser.uid}`).update({
                  ...(cleanName ? { name: cleanName } : {}),
                  ...(cleanPhone ? { phone: cleanPhone } : {}),
                  whatsappOptIn: optIn,
                  profile: p,
                }).catch(() => {});
              }).catch(() => {});
            }
          }
          setSetupDone(true);
          if (!localStorage.getItem('msg_tutorial_done')) {
            setShowTutorial(true);
          }
        }}
      />
    );
  }

  const overlays = (
    <>
      {showLogModal && <LogProgressModal onSave={handleSaveProgress} onClose={() => setShowLogModal(false)} darkMode={darkMode} />}
      {profileScreen === 'profile'  && <ProfileScreen  onClose={() => setProfileScreen(null)} progressLogs={progressLogs} dietGoal={dietGoal} mealLog={mealLog} weekPlan={weekPlan} user={user} gymId={gymId} />}
      {profileScreen === 'settings' && <SettingsScreen onClose={() => setProfileScreen(null)} onResetDiet={() => setDietGoal(null)} onResetWorkout={() => setWeekPlan(null)} darkMode={darkMode} onToggleTheme={onToggleTheme} user={user} onLogout={onLogout} />}
      {profileScreen === 'language' && <LanguageScreen onClose={() => setProfileScreen(null)} />}
      {profileScreen === 'premium'  && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 500, background: C.bg, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '32px 24px', textAlign: 'center', fontFamily: fn }}>
          <div style={{ marginBottom: 16 }}><StarBadge text="PREMIUM" style={{ fontSize: 13, padding: "6px 16px" }} /></div>
          <div style={{ fontSize: 26, fontWeight: 800, color: C.text, marginBottom: 8, letterSpacing: '-0.02em' }}>MSG Premium</div>
          <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.7, marginBottom: 32, maxWidth: 340 }}>
            Advanced AI coaching, personalised macro targets, detailed analytics and priority support — coming soon for members.
          </div>
          <div style={{ fontSize: 13, color: C.muted, marginBottom: 32 }}>Ask your gym owner to upgrade the gym's subscription to unlock member premium features.</div>
          <button onClick={() => setProfileScreen(null)} style={{ background: C.accent, border: 'none', borderRadius: 14, padding: '14px 36px', color: '#111', fontWeight: 800, fontSize: 14, cursor: 'pointer' }}>Got It</button>
        </div>
      )}
    </>
  );

  if (isDesktop) {
    const memberNav = [
      { key: 'home', label: 'Home', icon: (a) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={a ? C.accent : C.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg> },
      { key: 'workout', label: 'Workouts', icon: (a) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={a ? C.accent : C.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6.5 6.5l11 11"/><path d="M21 21l-1-1"/><path d="M3 3l1 1"/><path d="M18 22l4-4"/><path d="M2 6l4-4"/><path d="M3 10l7-7"/><path d="M14 21l7-7"/></svg> },
      { key: 'diet', label: 'Diet', icon: (a) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={a ? C.accent : C.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8h1a4 4 0 0 1 0 8h-1"/><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/><line x1="6" y1="1" x2="6" y2="4"/><line x1="10" y1="1" x2="10" y2="4"/><line x1="14" y1="1" x2="14" y2="4"/></svg> },
      { key: 'store', label: 'Store', icon: (a) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={a ? C.accent : C.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg> },
      { key: 'progress', label: 'Progress', icon: (a) => <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={a ? C.accent : C.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg> },
    ];
    return (
      <div className="msg-root" style={{
        position: 'relative', background: C.bg, color: C.text,
        fontFamily: "'Plus Jakarta Sans',sans-serif",
        display: 'flex', flexDirection: 'row', height: '100dvh',
        width: '100%', maxWidth: '100%', overflow: 'hidden',
        colorScheme: darkMode ? 'dark' : 'light',
      }}>
        <AmbientBackground />
        {showTutorial && <TutorialOverlay onDone={() => { setShowTutorial(false); localStorage.setItem('msg_tutorial_done', '1'); }} />}

        {/* Member Desktop Sidebar */}
        <aside style={{
          width: 248, flexShrink: 0, height: '100dvh',
          borderRight: `1px solid ${C.border}`,
          background: darkMode ? 'rgba(12,12,14,0.92)' : 'rgba(255,255,255,0.92)',
          backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
          display: 'flex', flexDirection: 'column', padding: '20px 14px',
          boxSizing: 'border-box', zIndex: 20,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '0 6px 20px', borderBottom: `1px solid ${C.border}` }}>
            {(brand.isWhiteLabel || brand.isDemoPreview) && brand.logoUrl ? (
              <img src={brand.logoUrl} alt={brand.appName || 'Gym'} style={{ height: 34, width: 34, objectFit: 'contain', borderRadius: 8 }} />
            ) : (
              <img src={darkMode ? msgLogoWhite : msgLogoExact} alt="MSG" style={{ height: 30, width: 'auto', objectFit: 'contain' }} />
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {brand.appName || gymName || 'MSG Member'}
              </div>
              <div style={{ fontSize: 11, color: C.sub }}>Member Portal</div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 18, flex: 1 }}>
            {memberNav.map(item => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigate(item.key)}
                  className="msg-sidebar-item"
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 12,
                    padding: '11px 12px', borderRadius: 12, border: 'none', cursor: 'pointer',
                    background: active ? `${C.accent}1A` : 'transparent',
                    color: active ? C.accent : C.text,
                    fontFamily: fn, fontSize: 13.5, fontWeight: active ? 700 : 500, textAlign: 'left',
                  }}
                >
                  {item.icon(active)}
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setShowLogModal(true)}
              style={{
                marginTop: 14, width: '100%', padding: '12px 14px', borderRadius: 12,
                border: 'none', background: C.accent, color: '#111',
                fontFamily: fn, fontSize: 13, fontWeight: 800, cursor: 'pointer',
                boxShadow: C.accentShadow,
              }}
            >
              + Log Progress
            </button>
          </div>

          <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <button type="button" onClick={() => setProfileScreen('profile')} className="msg-sidebar-item" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 10, border: 'none', background: 'transparent', color: C.text, cursor: 'pointer', fontFamily: fn, fontSize: 13, fontWeight: 500 }}>
              <UserIcon size={17} color={C.muted} /> <span>Profile</span>
            </button>
            <button type="button" onClick={() => setProfileScreen('settings')} className="msg-sidebar-item" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', borderRadius: 10, border: 'none', background: 'transparent', color: C.text, cursor: 'pointer', fontFamily: fn, fontSize: 13, fontWeight: 500 }}>
              <SettingsIcon size={17} color={C.muted} /> <span>Settings</span>
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 6px 4px', marginTop: 4 }}>
              <UserAvatar user={{ ...user, photo: localStorage.getItem('msg_profile_photo') || user?.photo }} size={34} fontSize={11} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user?.name || 'Member'}</div>
                <div style={{ fontSize: 10.5, color: C.sub }}>{gymName || 'Member'}</div>
              </div>
              <button type="button" onClick={onToggleTheme} title="Toggle Theme" style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 8, width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                {darkMode ? <SunIcon size={14} color={C.text} /> : <MoonIcon size={14} color={C.text} />}
              </button>
              <button type="button" onClick={onLogout} title="Sign Out" style={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 8, width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
                <LogoutIcon size={14} color={C.red} />
              </button>
            </div>
          </div>
        </aside>

        {/* Main Scrollable Content */}
        <main className="msg-scroll" style={{ flex: 1, minWidth: 0, overflowY: 'auto', padding: '24px 32px 48px', position: 'relative', zIndex: 1 }}>
          <div style={{ maxWidth: 1120, margin: '0 auto', width: '100%' }}>
            <div key={tab} className="msg-apple-tab-pane">
              {views[tab]}
            </div>
          </div>
        </main>

        {overlays}
      </div>
    );
  }

  return (
    <div className="msg-root" style={{ position: 'relative', background: C.bg, color: C.text, fontFamily: "'Plus Jakarta Sans',sans-serif", display: 'flex', flexDirection: 'column', height: '100dvh', width: '100%', maxWidth: 430, margin: '0 auto', overflow: 'hidden', colorScheme: darkMode ? 'dark' : 'light' }}>
      <AmbientBackground />
      {showTutorial && <TutorialOverlay onDone={() => { setShowTutorial(false); localStorage.setItem('msg_tutorial_done', '1'); }} />}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 'env(safe-area-inset-top)', background: C.bg, zIndex: 999, flexShrink: 0 }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 'calc(env(safe-area-inset-top) + 12px)', paddingLeft: 20, paddingRight: 20, paddingBottom: 0, flexShrink: 0, zIndex: 10, background: C.bg }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ height: 32, width: 32, display: 'flex', alignItems: 'center' }}>
            <img src={darkMode ? msgLogoWhite : msgLogoExact} alt="MSG" style={{ height: '100%', width: 'auto', objectFit: 'contain', display: 'block' }} />
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Profile button */}
          <button id="tut-profile-btn" onClick={() => setShowProfile(p => !p)} style={{ width: 36, height: 36, borderRadius: '50%', background: C.accent, border: `2px solid ${showProfile ? C.text : 'transparent'}`, cursor: 'pointer', fontFamily: fn, fontSize: 11, fontWeight: 800, color: '#111', transition: 'all 0.2s', boxShadow: C.accentShadow, overflow: 'hidden', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <UserAvatar user={{ ...user, photo: localStorage.getItem('msg_profile_photo') || user?.photo }} size={36} fontSize={11} />
          </button>
        </div>
      </div>

      {showProfile && (
        <ProfileDropdown
          onClose={() => setShowProfile(false)}
          onNavigate={screen => setProfileScreen(screen)}
          onLogout={onLogout}
          user={user}
          darkMode={darkMode}
        />
      )}

      {overlays}

      <div className="msg-scroll" style={{ flex: 1, overflowY: 'auto', paddingBottom: 100 }}>
        <div key={tab} className="msg-apple-tab-pane">
          {views[tab]}
        </div>
      </div>
      <BottomNavAnimated tab={tab} setTab={navigate} darkMode={darkMode} />
    </div>
  );
}
