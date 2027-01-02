import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AreaChart, Area, XAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { C, fn, fb } from '../shared/theme.js';
import { Card, Lbl, Spinner, UserAvatar } from '../shared/primitives.jsx';
import { getFBFirestore, ensureGymCodeIndex, getAuthToken } from '../shared/firebase.js';
import { useIsDesktop, useIsWide } from '../shared/useIsDesktop.js';
import { ErrorBoundary } from '../App.jsx';
import MemberListTab from './MemberListTab.jsx';
import AlertsTab from './AlertsTab.jsx';
import AttendanceTab from './AttendanceTab.jsx';
import CSVImport from './CSVImport.jsx';
import GymSettingsTab from './GymSettingsTab.jsx';
import GymTrainersTab from './GymTrainersTab.jsx';
import StoreTab from './StoreTab.jsx';
import MembershipsTab from './MembershipsTab.jsx';
import OwnerAccountTab from './OwnerAccountTab.jsx';
import OwnerAppSettingsTab from './OwnerAppSettingsTab.jsx';
import MemberDetailSheet from './MemberDetailSheet.jsx';
import AmbientBackground from '../shared/AmbientBackground.jsx';
import OwnerTutorial from './OwnerTutorial.jsx';
import RevenueDetail from './RevenueDetail.jsx';
import OwnerNotifCampaignTab from './OwnerNotifCampaignTab.jsx';
import { LegalModal, LegalFooterLinks } from '../public/LegalPages.jsx';
import { useTranslation } from 'react-i18next';
import {
  CreditCardIcon,
  UploadCloudIcon,
  MegaphoneIcon,
  UserIcon,
  SettingsIcon,
  SmartphoneIcon,
  BadgeTrainerIcon,
  WarningIcon,
  LogoutIcon,
  StarBadge,
  DumbbellIcon,
  SaladIcon,
  CalendarIcon,
  ZapIcon,
  CheckIcon,
  BarChartIcon,
  StoreIcon,
  SunIcon,
  MoonIcon,
} from '../components/visuals/index.js';

const NAV = [
  { key: 'dashboard',  label: 'Dashboard' },
  { key: 'members',    label: 'Members' },
  { key: 'attendance', label: 'Attend.' },
  { key: 'store',      label: 'Store' },
  { key: 'more',       label: 'More' },
];

// ─── SVG Nav Icons ─────────────────────────────────────────────────────────────
function OwnerNavIcon({ id, active }) {
  const s = active ? C.accent : C.muted;
  const p = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: s, strokeWidth: '2', strokeLinecap: 'round', strokeLinejoin: 'round', style: { transition: 'stroke 0.2s' } };
  if (id === 'dashboard') return <svg {...p}><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>;
  if (id === 'members') return <svg {...p}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>;
  if (id === 'attendance') return <svg {...p}><rect x="3" y="4" width="18" height="18" rx="2" ry="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" /></svg>;
  if (id === 'store') return <svg {...p}><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>;
  if (id === 'more') return <svg {...p}><circle cx="12" cy="5" r="1" fill={s} /><circle cx="12" cy="12" r="1" fill={s} /><circle cx="12" cy="19" r="1" fill={s} /></svg>;
  return null;
}

// ─── More Tab ─────────────────────────────────────────────────────────────────
function MoreTab({ gymId, gymName, ownerUid, onNavigate, pendingTrainersCount = 0 }) {
  const items = [
    { key: 'memberships', icon: <CreditCardIcon size={20} color={C.accent} />, label: 'Memberships',   sub: 'Manage plans and member subscriptions' },
    { key: 'import',      icon: <UploadCloudIcon size={20} color={C.accent} />, label: 'CSV Import',    sub: 'Bulk import members from CSV' },
    { key: 'campaigns',  icon: <MegaphoneIcon size={20} color={C.accent} />, label: 'Campaigns',     sub: 'Send push notifications to your members' },
  ];
  const isDark = !C.isLight;
  return (
    <div style={{ padding: '20px 16px 32px' }}>
      <div style={{ fontFamily: fn, fontSize: 24, fontWeight: 800, color: C.text, letterSpacing: '-0.02em', marginBottom: 20 }}>More</div>
      {items.map(item => (
        <button key={item.key} onClick={() => onNavigate(item.key)} style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 14,
          padding: '14px 16px',
          background: isDark ? 'rgba(26, 26, 26, 0.40)' : 'rgba(255, 255, 255, 0.45)',
          backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
          border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)'}`,
          borderRadius: 14, marginBottom: 10, cursor: 'pointer', textAlign: 'left',
          transition: 'border-color 0.2s', position: 'relative'
        }}
          onMouseEnter={e => e.currentTarget.style.borderColor = C.accent + '55'}
          onMouseLeave={e => e.currentTarget.style.borderColor = C.border}
        >
          <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 30, flexShrink: 0 }}>{item.icon}</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.text, display: 'flex', alignItems: 'center', gap: 8 }}>
              {item.label}
              {item.key === 'trainers' && pendingTrainersCount > 0 && (
                <span style={{ background: C.orange, color: '#111', fontSize: 9, fontFamily: fb, fontWeight: 700, padding: '2px 6px', borderRadius: 10 }}>{pendingTrainersCount} PENDING</span>
              )}
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{item.sub}</div>
          </div>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2" strokeLinecap="round"><polyline points="9 18 15 12 9 6" /></svg>
        </button>
      ))}
    </div>
  );
}

// ─── Owner Profile Dropdown (LEFT-anchored) ────────────────────────────────────
function OwnerProfileDropdown({ user, gymName, gymCode, onNavigate, pendingTrainersCount, onLogout, onClose, darkMode }) {
  const ref = useRef(null);

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  const row = (icon, label, sub, onClick, danger, badge) => (
    <button key={label} onClick={() => { onClick?.(); onClose(); }} className="msg-card-scale" style={{
      width: '100%', display: 'flex', alignItems: 'center', gap: 14,
      padding: '12px 16px', background: 'none', border: 'none',
      cursor: 'pointer', textAlign: 'left', borderBottom: `1px solid ${C.border}`,
    }}>
      <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 28 }}>{icon}</span>
      <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: danger ? C.red : C.text }}>{label}</div>
          {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>{sub}</div>}
        </div>
        {badge > 0 && <span style={{ background: C.orange, color: '#111', fontSize: 9, fontFamily: fb, fontWeight: 700, padding: '2px 6px', borderRadius: 10 }}>{badge} PENDING</span>}
      </div>
    </button>
  );

  return (
    <div ref={ref} style={{
      position: 'absolute', top: 64, left: 16, zIndex: 200, width: 280,
      background: darkMode ? 'rgba(18, 18, 18, 0.92)' : 'rgba(255, 255, 255, 0.95)',
      backdropFilter: 'blur(24px)', WebkitBackdropFilter: 'blur(24px)',
      border: `1px solid ${darkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)'}`,
      borderRadius: 20,
      boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.35)', overflow: 'hidden',
      animation: 'ownerDropdownIn 0.22s cubic-bezier(.22,.68,0,1.2)',
    }}>
      <style>{`@keyframes ownerDropdownIn { from { opacity:0; transform:translateX(-12px) scale(0.97); } to { opacity:1; transform:translateX(0) scale(1); } }`}</style>
      {/* Header */}
      <div style={{ padding: '16px', borderBottom: `1px solid ${C.border}`, display: 'flex', gap: 12, alignItems: 'center' }}>
        <UserAvatar user={user} size={44} fontSize={15} />
        <div style={{ overflow: 'hidden' }}>
          <div style={{ fontFamily: fn, fontSize: 14, fontWeight: 800, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {user?.name || user?.displayName || 'Gym Owner'}
          </div>
          <div style={{ fontSize: 11, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user?.email}</div>
          <div style={{
            display: 'inline-block', marginTop: 4,
            background: C.accent + '20', border: `1px solid ${C.accent}44`,
            borderRadius: 6, padding: '1px 8px', fontSize: 9,
            color: C.accent, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em',
          }}>Owner · {gymName}</div>
        </div>
      </div>
      {/* Gym Code block */}
      <div style={{ padding: '12px 16px', background: C.s2, borderBottom: `1px solid ${C.border}` }}>
        <div style={{ fontSize: 10, color: C.muted, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>Gym Code</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ fontFamily: fn, fontSize: 22, fontWeight: 800, color: C.accent, letterSpacing: '0.3em', flex: 1 }}>
            {gymCode || '——'}
          </div>
          <button onClick={() => { if (gymCode) navigator.clipboard.writeText(gymCode).catch(() => {}); }} style={{
            background: C.s3, border: `1px solid ${C.border}`, borderRadius: 8,
            padding: '5px 10px', fontSize: 11, color: C.sub, fontFamily: fn, fontWeight: 600, cursor: 'pointer',
          }}>Copy</button>
        </div>
        <div style={{ fontSize: 10, color: C.muted, marginTop: 4 }}>Share this code with your members to let them join.</div>
      </div>
      {/* Actions */}
      {row(<UserIcon size={18} color={C.sub} />, 'My Account', 'Profile & details', () => onNavigate('account'))}
      {row(<SettingsIcon size={18} color={C.sub} />, 'Gym Settings', 'Manage gym code & info', () => onNavigate('settings'))}
      {row(<SmartphoneIcon size={18} color={C.sub} />, 'App Settings', 'Dark mode & notifications', () => onNavigate('appSettings'))}
      {row(<BadgeTrainerIcon size={18} color={C.sub} />, 'Trainers', 'Manage gym trainers', () => onNavigate('trainers'), false, pendingTrainersCount)}
      {row(<WarningIcon size={18} color={C.red} />, 'Alerts', 'At-risk members', () => onNavigate('alerts'))}
      {row(<LogoutIcon size={18} color={C.red} />, 'Log Out', null, onLogout, true)}
    </div>
  );
}

// ─── Premium Popup ─────────────────────────────────────────────────────────────
function PremiumPopup({ onClose, onUpgrade }) {
  const [legalPage, setLegalPage] = useState(null);
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 8000,
      background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)',
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
      animation: 'msg-fadein 0.2s ease',
    }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{
        background: 'linear-gradient(160deg, #1a0a0a 0%, #141414 100%)',
        border: `1px solid ${C.accent}33`,
        borderRadius: '32px 32px 0 0',
        padding: '32px 24px calc(env(safe-area-inset-bottom,0px) + 32px)',
        width: '100%', maxWidth: 430,
        boxSizing: 'border-box',
        textAlign: 'center',
      }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}><StarBadge size={56} color="#f59e0b" /></div>
        <div style={{ fontFamily: fb, fontSize: 26, fontWeight: 800, color: '#fff', marginBottom: 8 }}>
          Unlock MSG Premium
        </div>
        <div style={{ fontFamily: fn, fontSize: 14, color: 'rgba(255,255,255,0.55)', lineHeight: 1.6, marginBottom: 28, maxWidth: 280, margin: '0 auto 28px' }}>
          Get unlimited members, advanced analytics, SMS alerts, and priority support.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 24 }}>
          {[
            { plan: 'yearly', label: 'Annual Platform Plan', price: '₹5,999/yr', badge: 'ALL-INCLUSIVE · MANAGED SETUP & SUPPORT' },
          ].map(p => (
            <button key={p.plan} onClick={() => onUpgrade(p.plan)} style={{
              background: C.accent,
              border: `1px solid ${C.accent}`,
              borderRadius: 16, padding: '18px 20px', cursor: 'pointer',
              display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            }}>
              <div style={{ textAlign: 'left' }}>
                <div style={{ fontFamily: fb, fontSize: 16, fontWeight: 800, color: '#111' }}>{p.label}</div>
                <div style={{ fontSize: 10, fontFamily: fb, fontWeight: 700, color: '#111', marginTop: 3, opacity: 0.75 }}>{p.badge}</div>
              </div>
              <div style={{ fontFamily: fb, fontSize: 18, fontWeight: 800, color: '#111' }}>{p.price}</div>
            </button>
          ))}
        </div>

        <LegalFooterLinks onOpen={setLegalPage} compact style={{ marginBottom: 12 }} />
        <button onClick={onClose} style={{
          background: 'none', border: 'none', color: 'rgba(255,255,255,0.35)',
          fontFamily: fn, fontSize: 13, cursor: 'pointer', padding: 8,
        }}>
          Maybe later
        </button>
      </div>
      <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
    </div>
  );
}

// ─── Owner Dashboard ──────────────────────────────────────────────────────────
export default function OwnerDashboard({ gymId, gymName, user, onLogout, darkMode, onToggleTheme, subscriptionExpired = false }) {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const isWide = useIsWide();
  const isDark = !C.isLight;
  const [copiedCodeSide, setCopiedCodeSide] = useState(false);

  const [tab, setTab]                     = useState('dashboard');
  const [prevTab, setPrevTab]             = useState(null);
  const [tabHistory, setTabHistory]       = useState(['dashboard']);
  const [showProfile, setShowProfile]     = useState(false);
  const [gymCode, setGymCode]             = useState('');
  const [moreScreen, setMoreScreen]       = useState(null);
  const [membersSubTab, setMembersSubTab] = useState('directory'); // 'directory', 'alerts', 'stats'
  const [childBackHandler, setChildBackHandler] = useState(null);
  const [profileMember, setProfileMember] = useState(null);
  const [pendingTrainersCount, setPendingTrainersCount] = useState(0);
  const [isPremium, setIsPremium]         = useState(false);
  const [showPremiumPopup, setShowPremiumPopup] = useState(false);
  const [showTutorial, setShowTutorial]   = useState(() => {
    try { return !localStorage.getItem('msg_owner_tutorial_done'); } catch { return false; }
  });
  const [pinLocked, setPinLocked] = useState(() => {
    try {
      return Boolean(localStorage.getItem('msg_owner_pin_hash')) && sessionStorage.getItem('msg_owner_pin_unlocked') !== '1';
    } catch { return false; }
  });
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const handlePinDigit = async (digit) => {
    if (pinInput.length >= 4) return;
    const next = pinInput + digit;
    setPinInput(next);
    setPinError('');
    if (next.length === 4) {
      try {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(next));
        const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
        const stored = localStorage.getItem('msg_owner_pin_hash');
        if (hex === stored) {
          sessionStorage.setItem('msg_owner_pin_unlocked', '1');
          setPinLocked(false);
          setPinInput('');
        } else {
          setPinError('Incorrect PIN');
          setTimeout(() => setPinInput(''), 300);
        }
      } catch {
        setPinError('Unable to verify PIN');
        setPinInput('');
      }
    }
  };

  // Greeting based on local time
  const getGreeting = () => {
    const hr = new Date().getHours();
    if (hr < 12) return 'Good Morning';
    if (hr < 17) return 'Good Afternoon';
    return 'Good Evening';
  };

  // Load gym code, pending trainers, and subscription status
  useEffect(() => {
    if (!gymId || gymId === 'demo-gym') return;
    let unsubscribe;
    getFBFirestore().then(db => {
      db.doc(`gyms/${gymId}`).get().then(snap => {
        if (snap.exists) {
          const gData = snap.data();
          setGymCode(gData.gymCode || '');
          if (gData.gymCode) ensureGymCodeIndex(gymId, gData.gymCode, gData.name || gymName);
          const plan = gData.plan || 'free';
          const isPrem = plan === 'premium' || plan === 'yearly' || plan === 'monthly' || plan === 'trial';
          setIsPremium(isPrem);
          // Show premium popup on first open if not premium (once per session)
          if (!isPrem && !sessionStorage.getItem('msg_premium_popup_shown')) {
            sessionStorage.setItem('msg_premium_popup_shown', '1');
            setTimeout(() => setShowPremiumPopup(true), 1500);
          }
        }
      }).catch(() => {});

      unsubscribe = db.collection(`gyms/${gymId}/trainers`)
        .where('status', '==', 'pending')
        .onSnapshot(snap => setPendingTrainersCount(snap.size), () => {});
    }).catch(() => {});

    const onSubUpdate = () => {
      setIsPremium(true);
      setShowPremiumPopup(false);
    };
    window.addEventListener('msg_subscription_updated', onSubUpdate);

    return () => {
      if (unsubscribe) unsubscribe();
      window.removeEventListener('msg_subscription_updated', onSubUpdate);
    };
  }, [gymId]);

  // Tab navigation with history
  const handleTabChange = useCallback((newTab) => {
    setPrevTab(tab);
    setTab(newTab);
    setMoreScreen(null);
    setTabHistory(h => [...h, newTab]);
    window.history.pushState({ ownerTab: newTab }, '');
  }, [tab]);

  const [membersActiveFilter, setMembersActiveFilter] = useState('All');
  const [attendanceDateFilter, setAttendanceDateFilter] = useState(null);
  const [membershipsFilter, setMembershipsFilter] = useState('All');

  const navigateToMembers = useCallback((filter = 'All', sub = 'directory') => {
    setMembersActiveFilter(filter);
    setMembersSubTab(sub);
    setMoreScreen(null);
    setTab('members');
  }, []);

  const navigateToAttendance = useCallback((dateFilter = null) => {
    setAttendanceDateFilter(dateFilter);
    setMoreScreen(null);
    setTab('attendance');
  }, []);

  const navigateToMemberships = useCallback((filter = 'All') => {
    setMembershipsFilter(filter);
    setMoreScreen('memberships');
    setTab('more');
    window.history.pushState({ ownerTab: 'more', moreScreen: 'memberships' }, '');
  }, []);

  const navigateToRevenue = useCallback(() => {
    setMoreScreen('revenue');
    setTab('more');
    window.history.pushState({ ownerTab: 'more', moreScreen: 'revenue' }, '');
  }, []);

  const handleMoreNavigate = (screen) => {
    setMoreScreen(screen);
    setTab('more');
    window.history.pushState({ ownerTab: 'more', moreScreen: screen }, '');
  };

  // Android back button
  useEffect(() => {
    window.__msgGoBack = () => {
      if (showProfile) { setShowProfile(false); return true; }
      if (profileMember) { setProfileMember(null); return true; }
      if (childBackHandler) { const handled = childBackHandler(); if (handled) return true; }
      if (moreScreen) { setMoreScreen(null); return true; }
      if (tab !== 'dashboard') {
        setTab('dashboard');
        return true;
      }
      return false;
    };
    return () => { window.__msgGoBack = null; };
  }, [showProfile, profileMember, childBackHandler, moreScreen, tab]);
  const onBack = () => setMoreScreen(null);

  function renderMoreScreen() {
    if (moreScreen === 'memberships') return <MembershipsTab gymId={gymId} onBack={onBack} initialFilter={membershipsFilter} />;
    if (moreScreen === 'alerts')      return <AlertsTab gymId={gymId} onViewMemberProfile={setProfileMember} onBack={onBack} />;
    if (moreScreen === 'import')      return <CSVImport gymId={gymId} onBack={onBack} />;
    if (moreScreen === 'campaigns')   return <OwnerNotifCampaignTab gymId={gymId} ownerUid={user?.uid} onBack={onBack} />;
    if (moreScreen === 'settings')    return <GymSettingsTab gymId={gymId} gymName={gymName} ownerUid={user?.uid} onBack={onBack} />;
    if (moreScreen === 'trainers')    return <GymTrainersTab gymId={gymId} onBack={onBack} />;
    if (moreScreen === 'account')     return <OwnerAccountTab user={user} onLogout={onLogout} onBack={onBack} />;
    if (moreScreen === 'appSettings') return <OwnerAppSettingsTab darkMode={darkMode} onToggleTheme={onToggleTheme} onBack={onBack} onShowTutorial={() => setShowTutorial(true)} />;
    if (moreScreen === 'revenue')     return <RevenueDetail gymId={gymId} onBack={onBack} />;
    return null;
  }

  const ownerName = user?.name || user?.displayName || 'Owner';
  const firstName = ownerName.split(' ')[0];

  const PAGE_TITLES = {
    dashboard: { title: `${getGreeting()}, ${firstName}`, sub: `Here's what's happening at ${gymName || 'your gym'}` },
    members: { title: 'Members', sub: `${gymName || 'Gym'} member directory & alerts` },
    attendance: { title: 'Attendance', sub: 'Daily check-ins & gym traffic' },
    store: { title: 'Store', sub: 'Products & member orders' },
    memberships: { title: 'Memberships & Fees', sub: 'Plans, renewals & pending payments' },
    revenue: { title: 'Revenue Analytics', sub: 'Collections & payment history' },
    alerts: { title: 'Alerts', sub: 'Inactive & expiring member alerts' },
    trainers: { title: 'Gym Trainers', sub: 'Staff approvals & squad assignments' },
    campaigns: { title: 'Push Campaigns', sub: 'Broadcast announcements to members' },
    import: { title: 'CSV Import', sub: 'Bulk upload members from spreadsheets' },
    settings: { title: 'Gym Settings', sub: 'QR codes, WhatsApp, Google Form CSV & branding' },
    account: { title: 'Owner Account', sub: 'Profile, PIN lock & sign out' },
    appSettings: { title: 'App Preferences', sub: 'Theme, language & tutorial' },
  };
  const currentMeta = PAGE_TITLES[moreScreen || tab] || PAGE_TITLES.dashboard;

  const pinLockOverlay = pinLocked && (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 9998,
      background: C.bg, display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center', padding: 24,
    }}>
      <div style={{ fontFamily: fb, fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 6 }}>Owner Dashboard Locked</div>
      <div style={{ fontSize: 13, color: C.sub, marginBottom: 24 }}>Enter your 4-digit PIN</div>
      <div style={{ display: 'flex', gap: 14, marginBottom: 14 }}>
        {[0, 1, 2, 3].map(i => (
          <div key={i} style={{
            width: 14, height: 14, borderRadius: '50%',
            background: i < pinInput.length ? C.accent : C.s3,
            border: `1px solid ${i < pinInput.length ? C.accent : C.border}`,
          }} />
        ))}
      </div>
      <div style={{ height: 18, fontSize: 12, color: C.red, marginBottom: 14 }}>{pinError}</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 72px)', gap: 12 }}>
        {['1','2','3','4','5','6','7','8','9','','0','del'].map((k, idx) => (
          k === '' ? <div key={idx} /> : (
            <button
              key={k}
              type="button"
              onClick={() => k === 'del' ? setPinInput(p => p.slice(0, -1)) : handlePinDigit(k)}
              style={{
                height: 60, borderRadius: 16, background: C.s1,
                border: `1px solid ${C.border}`, color: C.text,
                fontFamily: fb, fontSize: k === 'del' ? 14 : 22, fontWeight: 700, cursor: 'pointer',
              }}
            >
              {k === 'del' ? '←' : k}
            </button>
          )
        ))}
      </div>
      <button
        type="button"
        onClick={() => { sessionStorage.removeItem('msg_owner_pin_unlocked'); onLogout?.(); }}
        style={{ marginTop: 28, background: 'none', border: 'none', color: C.muted, fontSize: 12, fontFamily: fn, cursor: 'pointer' }}
      >
        Sign Out
      </button>
    </div>
  );

  const mainContent = (
    <ErrorBoundary C={C} fn={fn} onRetry={() => setTab('dashboard')}>
      <div key={moreScreen || tab} className="msg-apple-tab-pane">
        {tab === 'more' && moreScreen && renderMoreScreen()}
        {tab === 'more' && !moreScreen && (
          <MoreTab gymId={gymId} gymName={gymName} ownerUid={user?.uid} onNavigate={handleMoreNavigate} pendingTrainersCount={pendingTrainersCount} />
        )}
        {tab === 'dashboard'  && (
          <DashboardTab
            gymId={gymId}
            user={user}
            gymName={gymName}
            onNavigate={handleMoreNavigate}
            onViewMemberProfile={setProfileMember}
            setTab={setTab}
            setMembersSubTab={setMembersSubTab}
            setBackHandler={setChildBackHandler}
            navigateToMembers={navigateToMembers}
            navigateToAttendance={navigateToAttendance}
            navigateToMemberships={navigateToMemberships}
            navigateToRevenue={navigateToRevenue}
            isDesktop={isDesktop}
            isWide={isWide}
          />
        )}
        {tab === 'members'    && (
          <MemberListTab
            gymId={gymId}
            gymCode={gymCode}
            setBackHandler={setChildBackHandler}
            onViewMemberProfile={setProfileMember}
            subTab={membersSubTab}
            setSubTab={setMembersSubTab}
            initialActiveTab={membersActiveFilter}
          />
        )}
        {tab === 'attendance' && (
          <AttendanceTab
            gymId={gymId}
            onViewMemberProfile={setProfileMember}
            initialDateFilter={attendanceDateFilter}
            onClearDateFilter={() => setAttendanceDateFilter(null)}
          />
        )}
        {tab === 'store'      && <StoreTab gymId={gymId} setBackHandler={setChildBackHandler} />}
      </div>
    </ErrorBoundary>
  );

  if (isDesktop) {
    const coreNav = [
      { key: 'dashboard', label: 'Dashboard', active: tab === 'dashboard' && !moreScreen, icon: <OwnerNavIcon id="dashboard" active={tab === 'dashboard' && !moreScreen} />, onClick: () => handleTabChange('dashboard') },
      { key: 'members', label: 'Members', active: tab === 'members' && !moreScreen, icon: <OwnerNavIcon id="members" active={tab === 'members' && !moreScreen} />, onClick: () => handleTabChange('members') },
      { key: 'attendance', label: 'Attendance', active: tab === 'attendance' && !moreScreen, icon: <OwnerNavIcon id="attendance" active={tab === 'attendance' && !moreScreen} />, onClick: () => handleTabChange('attendance') },
      { key: 'memberships', label: 'Memberships & Fees', active: moreScreen === 'memberships', icon: <CreditCardIcon size={20} color={moreScreen === 'memberships' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('memberships') },
      { key: 'revenue', label: 'Revenue', active: moreScreen === 'revenue', icon: <BarChartIcon size={20} color={moreScreen === 'revenue' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('revenue') },
      { key: 'alerts', label: 'Alerts', active: moreScreen === 'alerts', icon: <WarningIcon size={20} color={moreScreen === 'alerts' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('alerts') },
      { key: 'store', label: 'Store', active: tab === 'store' && !moreScreen, icon: <StoreIcon size={20} color={tab === 'store' && !moreScreen ? C.accent : C.muted} />, onClick: () => handleTabChange('store') },
    ];
    const opsNav = [
      { key: 'trainers', label: 'Trainers', badge: pendingTrainersCount, active: moreScreen === 'trainers', icon: <BadgeTrainerIcon size={20} color={moreScreen === 'trainers' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('trainers') },
      { key: 'campaigns', label: 'Campaigns', active: moreScreen === 'campaigns', icon: <MegaphoneIcon size={20} color={moreScreen === 'campaigns' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('campaigns') },
      { key: 'import', label: 'CSV Import', active: moreScreen === 'import', icon: <UploadCloudIcon size={20} color={moreScreen === 'import' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('import') },
      { key: 'settings', label: 'Settings', active: moreScreen === 'settings', icon: <SettingsIcon size={20} color={moreScreen === 'settings' ? C.accent : C.muted} />, onClick: () => handleMoreNavigate('settings') },
    ];

    const renderNavBtn = (item) => (
      <button
        key={item.key}
        type="button"
        onClick={item.onClick}
        className="msg-sidebar-item"
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 12,
          padding: '10px 12px', borderRadius: 12, border: 'none', cursor: 'pointer',
          background: item.active ? `${C.accent}1A` : 'transparent',
          color: item.active ? C.accent : C.text,
          fontFamily: fb, fontSize: 13.5, fontWeight: item.active ? 700 : 500,
          textAlign: 'left', position: 'relative',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 22, flexShrink: 0 }}>
          {item.icon}
        </span>
        <span style={{ flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {item.label}
        </span>
        {item.badge > 0 && (
          <span style={{
            padding: '2px 7px', borderRadius: 99, background: C.orange, color: '#111',
            fontSize: 10, fontWeight: 800,
          }}>
            {item.badge}
          </span>
        )}
      </button>
    );

    const initials = (gymName || 'MSG').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();

    return (
      <div className="msg-root" style={{
        width: '100%', maxWidth: '100%', height: '100dvh',
        display: 'flex', flexDirection: 'row',
        background: C.bg, color: C.text, fontFamily: fn, overflow: 'hidden', position: 'relative',
      }}>
        <AmbientBackground />
        {showTutorial && <OwnerTutorial onDone={() => setShowTutorial(false)} />}
        {pinLockOverlay}
        {showPremiumPopup && (
          <PremiumPopup
            onClose={() => setShowPremiumPopup(false)}
            onUpgrade={() => { setShowPremiumPopup(false); handleMoreNavigate('settings'); }}
          />
        )}

        {/* Left Sidebar */}
        <aside style={{
          width: 260, flexShrink: 0, height: '100dvh',
          borderRight: `1px solid ${C.border}`,
          background: isDark ? 'rgba(12,12,14,0.92)' : 'rgba(255,255,255,0.92)',
          backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
          display: 'flex', flexDirection: 'column', zIndex: 20, boxSizing: 'border-box',
        }}>
          {/* Brand Header */}
          <div style={{ padding: '20px 18px 16px', borderBottom: `1px solid ${C.border}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div style={{
                width: 40, height: 40, borderRadius: 12, background: C.accent,
                color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 15,
                display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                boxShadow: C.accentShadow,
              }}>
                {initials}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontFamily: fb, fontSize: 15, fontWeight: 800, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {gymName || 'MSG Gym'}
                </div>
                {gymCode ? (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(gymCode).catch(() => {});
                      setCopiedCodeSide(true);
                      setTimeout(() => setCopiedCodeSide(false), 1800);
                    }}
                    title="Click to copy gym code"
                    style={{
                      marginTop: 3, background: C.s2, border: `1px solid ${C.border}`,
                      borderRadius: 6, padding: '2px 7px', color: copiedCodeSide ? C.green : C.sub,
                      fontSize: 10.5, fontFamily: fb, fontWeight: 700, letterSpacing: '0.06em',
                      cursor: 'pointer',
                    }}
                  >
                    {copiedCodeSide ? 'COPIED!' : `CODE: ${gymCode}`}
                  </button>
                ) : (
                  <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>Owner Console</div>
                )}
              </div>
            </div>
          </div>

          {/* Scrollable Nav */}
          <div className="msg-scroll" style={{ flex: 1, overflowY: 'auto', padding: '14px 12px' }}>
            <div style={{ fontSize: 10, fontFamily: fb, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '0 10px 8px' }}>
              Core
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginBottom: 18 }}>
              {coreNav.map(renderNavBtn)}
            </div>
            <div style={{ fontSize: 10, fontFamily: fb, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '0 10px 8px' }}>
              Operations
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              {opsNav.map(renderNavBtn)}
            </div>
          </div>

          {/* Footer */}
          <div style={{ padding: '14px 12px', borderTop: `1px solid ${C.border}` }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px 12px' }}>
              <UserAvatar user={user} size={34} fontSize={12} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontSize: 13, fontFamily: fb, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {ownerName}
                </div>
                <div style={{ fontSize: 11, color: C.sub }}>Gym Owner</div>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 6 }}>
              <button
                type="button"
                onClick={onToggleTheme}
                title="Toggle theme"
                className="msg-sidebar-item"
                style={{
                  background: C.s2, border: `1px solid ${C.border}`, borderRadius: 10,
                  padding: '8px 6px', color: C.text, fontSize: 11, fontFamily: fb, fontWeight: 600,
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                }}
              >
                {darkMode ? <SunIcon size={14} color={C.text} /> : <MoonIcon size={14} color={C.text} />}
              </button>
              <button
                type="button"
                onClick={() => handleMoreNavigate('account')}
                title="Account"
                className="msg-sidebar-item"
                style={{
                  background: moreScreen === 'account' ? `${C.accent}20` : C.s2,
                  border: `1px solid ${moreScreen === 'account' ? C.accent + '55' : C.border}`,
                  borderRadius: 10, padding: '8px 6px', color: C.text, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <UserIcon size={14} color={moreScreen === 'account' ? C.accent : C.text} />
              </button>
              <button
                type="button"
                onClick={onLogout}
                title="Sign Out"
                className="msg-sidebar-item"
                style={{
                  background: C.s2, border: `1px solid ${C.border}`, borderRadius: 10,
                  padding: '8px 6px', color: C.red, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                <LogoutIcon size={14} color={C.red} />
              </button>
            </div>
          </div>
        </aside>

        {/* Right Main Column */}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', height: '100dvh', overflow: 'hidden', position: 'relative', zIndex: 1 }}>
          {/* Desktop Top Bar */}
          <header style={{
            height: 64, flexShrink: 0, padding: '0 32px',
            borderBottom: `1px solid ${C.border}`,
            background: isDark ? 'rgba(10,10,12,0.75)' : 'rgba(255,255,255,0.75)',
            backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
          }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: fb, fontSize: 19, fontWeight: 800, color: C.text, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                {currentMeta.title}
              </div>
              <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {currentMeta.sub}
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              {!isPremium && (
                <button
                  onClick={() => setShowPremiumPopup(true)}
                  className="msg-premium-shimmer msg-press"
                  style={{
                    border: 'none', borderRadius: 20, padding: '6px 12px',
                    color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 11,
                    cursor: 'pointer', letterSpacing: '0.04em',
                    boxShadow: `0 2px 8px ${C.accent}55`,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <StarBadge size={12} color="#111" />PREMIUM
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => handleMoreNavigate('alerts')}
                title="Alerts"
                className="msg-sidebar-item"
                style={{
                  width: 36, height: 36, borderRadius: 10, background: C.s1,
                  border: `1px solid ${C.border}`, color: C.text, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative',
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                <div style={{ position: 'absolute', top: 6, right: 7, width: 7, height: 7, background: C.accent, borderRadius: '50%' }} />
              </button>
              <button
                type="button"
                onClick={onToggleTheme}
                title="Toggle Dark / Light Mode"
                className="msg-sidebar-item"
                style={{
                  width: 36, height: 36, borderRadius: 10, background: C.s1,
                  border: `1px solid ${C.border}`, color: C.text, cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}
              >
                {darkMode ? <SunIcon size={17} color={C.text} /> : <MoonIcon size={17} color={C.text} />}
              </button>
              <button
                type="button"
                onClick={() => handleMoreNavigate('account')}
                className="msg-sidebar-item"
                style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '4px 10px 4px 4px', borderRadius: 99,
                  background: C.s1, border: `1px solid ${C.border}`, cursor: 'pointer',
                  color: C.text, fontFamily: fb, fontSize: 12, fontWeight: 700,
                }}
              >
                <UserAvatar user={user} size={28} fontSize={11} />
                <span>{firstName}</span>
              </button>
            </div>
          </header>

          {subscriptionExpired && !isPremium && moreScreen !== 'settings' && (
            <div style={{
              background: C.red + '18', borderBottom: `1px solid ${C.red}44`,
              padding: '10px 32px', display: 'flex', alignItems: 'center',
              justifyContent: 'space-between', gap: 12, flexShrink: 0,
            }}>
              <div style={{ fontSize: 12.5, fontFamily: fb, fontWeight: 600, color: C.red }}>
                Your gym subscription has expired. Renew to keep member access active.
              </div>
              <button
                onClick={() => handleMoreNavigate('settings')}
                className="msg-press"
                style={{
                  background: C.red, border: 'none', borderRadius: 8,
                  padding: '6px 12px', color: '#fff', fontFamily: fb,
                  fontWeight: 700, fontSize: 11.5, cursor: 'pointer', flexShrink: 0,
                }}
              >
                Renew Now
              </button>
            </div>
          )}

          {/* Main Scrollable Canvas */}
          <div className="msg-scroll" style={{ flex: 1, overflowY: 'auto', padding: '24px 32px 48px' }}>
            <div style={{ maxWidth: 1360, margin: '0 auto', width: '100%' }}>
              {mainContent}
            </div>
          </div>
        </div>

        {profileMember && (
          <MemberDetailSheet member={profileMember} gymId={gymId} onClose={() => setProfileMember(null)} />
        )}
      </div>
    );
  }

  return (
    <div className="msg-root" style={{
      background: C.bg, color: C.text, fontFamily: fn,
      display: 'flex', flexDirection: 'column', height: '100dvh',
      width: '100%', maxWidth: 430, margin: '0 auto', overflow: 'hidden', position: 'relative',
    }}>
      <AmbientBackground />

      {/* Tutorial overlay */}
      {showTutorial && <OwnerTutorial onDone={() => setShowTutorial(false)} />}

      {/* Optional 4-digit Owner PIN Lock overlay */}
      {pinLocked && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 9998,
          background: C.bg, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', padding: 24,
        }}>
          <div style={{ fontFamily: fb, fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 6 }}>Owner Dashboard Locked</div>
          <div style={{ fontSize: 13, color: C.sub, marginBottom: 24 }}>Enter your 4-digit PIN</div>
          <div style={{ display: 'flex', gap: 14, marginBottom: 14 }}>
            {[0, 1, 2, 3].map(i => (
              <div key={i} style={{
                width: 14, height: 14, borderRadius: '50%',
                background: i < pinInput.length ? C.accent : C.s3,
                border: `1px solid ${i < pinInput.length ? C.accent : C.border}`,
              }} />
            ))}
          </div>
          <div style={{ height: 18, fontSize: 12, color: C.red, marginBottom: 14 }}>{pinError}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 72px)', gap: 12 }}>
            {['1','2','3','4','5','6','7','8','9','','0','del'].map((k, idx) => (
              k === '' ? <div key={idx} /> : (
                <button
                  key={k}
                  type="button"
                  onClick={() => k === 'del' ? setPinInput(p => p.slice(0, -1)) : handlePinDigit(k)}
                  style={{
                    height: 60, borderRadius: 16, background: C.s1,
                    border: `1px solid ${C.border}`, color: C.text,
                    fontFamily: fb, fontSize: k === 'del' ? 14 : 22, fontWeight: 700, cursor: 'pointer',
                  }}
                >
                  {k === 'del' ? '←' : k}
                </button>
              )
            ))}
          </div>
          <button
            type="button"
            onClick={() => { sessionStorage.removeItem('msg_owner_pin_unlocked'); onLogout?.(); }}
            style={{ marginTop: 28, background: 'none', border: 'none', color: C.muted, fontSize: 12, fontFamily: fn, cursor: 'pointer' }}
          >
            Sign Out
          </button>
        </div>
      )}

      {/* Premium popup */}
      {showPremiumPopup && (
        <PremiumPopup
          onClose={() => setShowPremiumPopup(false)}
          onUpgrade={(plan) => { setShowPremiumPopup(false); handleMoreNavigate('settings'); }}
        />
      )}

      {/* Header */}
      <div style={{ padding: 'calc(env(safe-area-inset-top, 0px) + 12px) 20px 0', flexShrink: 0 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          {moreScreen ? (
            <div style={{ width: 24 }} /> // Spacer to keep title centered
          ) : (
            <>
              {/* Hamburger — LEFT */}
              <button onClick={() => setShowProfile(p => !p)} style={{ background: 'none', border: 'none', color: C.text, padding: 0, cursor: 'pointer' }}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="15" y2="18"/></svg>
              </button>

              <div style={{ flex: 1 }} />

              {/* Right: Premium chip + Bell */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {!isPremium && (
                  <button onClick={() => setShowPremiumPopup(true)} className="msg-premium-shimmer msg-press" style={{
                    border: 'none', borderRadius: 20, padding: '5px 10px',
                    color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 10,
                    cursor: 'pointer', letterSpacing: '0.04em',
                    boxShadow: `0 2px 8px ${C.accent}55`,
                  }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><StarBadge size={12} color="#111" />PREMIUM</span>
                  </button>
                )}
                <button onClick={() => handleMoreNavigate('alerts')} className="msg-press" style={{ background: 'none', border: 'none', color: C.text, padding: 0, position: 'relative', cursor: 'pointer' }}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
                  <div style={{ position: 'absolute', top: 0, right: 2, width: 8, height: 8, background: C.accent, borderRadius: '50%', border: `2px solid ${C.bg}` }} />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Expired subscription renewal banner (non-dismissible until renewed) */}
        {subscriptionExpired && !isPremium && moreScreen !== 'settings' && (
          <div style={{
            background: C.red + '18',
            border: `1px solid ${C.red}44`,
            borderRadius: 12,
            padding: '10px 12px',
            marginBottom: 12,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}>
            <div style={{ fontSize: 12, fontFamily: fb, fontWeight: 600, color: C.red, lineHeight: 1.35 }}>
              Your gym subscription has expired.
            </div>
            <button
              onClick={() => handleMoreNavigate('settings')}
              className="msg-press"
              style={{
                background: C.red, border: 'none', borderRadius: 8,
                padding: '6px 10px', color: '#fff', fontFamily: fb,
                fontWeight: 700, fontSize: 11, cursor: 'pointer', flexShrink: 0,
              }}
            >
              Renew Now
            </button>
          </div>
        )}

        {/* Greeting Row — Dashboard only */}
        {!moreScreen && tab === 'dashboard' && (
          <div style={{ marginBottom: 4 }}>
            <div style={{ fontSize: 22, fontFamily: fn, fontWeight: 700, color: C.text, letterSpacing: '-0.02em', marginBottom: 4 }}>
              {getGreeting()}, {firstName}
            </div>
            <div style={{ fontSize: 13, fontFamily: fb, color: C.sub, fontWeight: 500, marginBottom: 16 }}>
              Here's what's happening at {gymName || 'your gym'}
            </div>
          </div>
        )}
      </div>

      {/* Profile Dropdown — slides from LEFT */}
      {showProfile && (
        <OwnerProfileDropdown
          user={user}
          gymName={gymName}
          gymCode={gymCode}
          onLogout={onLogout}
          onClose={() => setShowProfile(false)}
          onNavigate={handleMoreNavigate}
          pendingTrainersCount={pendingTrainersCount}
          darkMode={darkMode}
        />
      )}

      {/* Content */}
      <div className="msg-scroll" style={{ flex: 1, overflowY: 'auto' }}>
        <ErrorBoundary C={C} fn={fn} onRetry={() => setTab('dashboard')}>
          <div key={moreScreen || tab} className="msg-apple-tab-pane">
            {tab === 'more' && moreScreen && renderMoreScreen()}
            {tab === 'more' && !moreScreen && (
              <MoreTab gymId={gymId} gymName={gymName} ownerUid={user?.uid} onNavigate={handleMoreNavigate} pendingTrainersCount={pendingTrainersCount} />
            )}
            {tab === 'dashboard'  && (
              <DashboardTab
                gymId={gymId}
                user={user}
                gymName={gymName}
                onNavigate={handleMoreNavigate}
                onViewMemberProfile={setProfileMember}
                setTab={setTab}
                setMembersSubTab={setMembersSubTab}
                setBackHandler={setChildBackHandler}
                navigateToMembers={navigateToMembers}
                navigateToAttendance={navigateToAttendance}
                navigateToMemberships={navigateToMemberships}
                navigateToRevenue={navigateToRevenue}
              />
            )}
            {tab === 'members'    && (
              <MemberListTab
                gymId={gymId}
                gymCode={gymCode}
                setBackHandler={setChildBackHandler}
                onViewMemberProfile={setProfileMember}
                subTab={membersSubTab}
                setSubTab={setMembersSubTab}
                initialActiveTab={membersActiveFilter}
              />
            )}
            {tab === 'attendance' && (
              <AttendanceTab
                gymId={gymId}
                onViewMemberProfile={setProfileMember}
                initialDateFilter={attendanceDateFilter}
                onClearDateFilter={() => setAttendanceDateFilter(null)}
              />
            )}
            {tab === 'store'      && <StoreTab gymId={gymId} setBackHandler={setChildBackHandler} />}
          </div>
        </ErrorBoundary>
      </div>

      {/* Bottom Nav — pill indicator */}
      <div style={{
        flexShrink: 0,
        background: isDark ? 'rgba(12,12,12,0.92)' : 'rgba(255,255,255,0.92)',
        backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
        borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}`,
        display: 'flex', padding: '8px 4px max(14px, calc(env(safe-area-inset-bottom, 0px) + 8px))',
        zIndex: 100,
      }}>
        {NAV.map(n => {
          const active = tab === n.key;
          return (
            <button key={n.key} onClick={() => handleTabChange(n.key)} className="msg-press" style={{
              flex: 1, padding: '8px 4px 6px', background: 'none', border: 'none',
              cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
              position: 'relative',
            }}>
              {/* Active pill background */}
              {active && (
                <div className="msg-nav-indicator-glide" style={{
                  position: 'absolute', top: 4, left: 0, right: 0, margin: '0 auto',
                  width: 48, height: 32, borderRadius: 12,
                  background: `${C.accent}18`,
                  pointerEvents: 'none',
                  transition: 'all 0.3s cubic-bezier(.22,.68,0,1.2)',
                }} />
              )}
              <div className={active ? 'msg-nav-active-pop' : ''} style={{
                position: 'relative',
                transform: active ? 'scale(1.1) translateY(-1px)' : 'scale(1) translateY(0)',
                transition: 'transform 0.28s cubic-bezier(.22,.68,0,1.4)',
              }}>
                <OwnerNavIcon id={n.key} active={active} />
                {n.key === 'more' && pendingTrainersCount > 0 && (
                  <div style={{ position: 'absolute', top: -3, right: -5, width: 8, height: 8, borderRadius: '50%', background: C.orange, border: `2px solid ${isDark ? '#0c0c0c' : '#fff'}` }} />
                )}
              </div>
              <span style={{
                fontSize: 10, fontFamily: fb, fontWeight: active ? 700 : 500,
                color: active ? C.accent : C.muted,
                transition: 'color 0.2s, font-weight 0.2s',
              }}>
                {t(`nav.${n.key}`, n.label)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Global Member Detail Sheet */}
      {profileMember && (
        <MemberDetailSheet member={profileMember} gymId={gymId} onClose={() => setProfileMember(null)} />
      )}
    </div>
  );
}

// ─── Dashboard Tab ─────────────────────────────────────────────────────────────
function DashboardTab({
  gymId, user, gymName, onNavigate, onViewMemberProfile,
  setTab, setMembersSubTab, setBackHandler,
  navigateToMembers, navigateToAttendance, navigateToMemberships, navigateToRevenue,
  isDesktop = false, isWide = false,
}) {
  const [stats, setStats]           = useState(null);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [recentActivity, setRecentActivity] = useState([]);
  const [loading, setLoading]       = useState(true);
  const [chartPeriod, setChartPeriod] = useState('week');
  const [showPeriodPicker, setShowPeriodPicker] = useState(false);
  const [todayCheckIns, setTodayCheckIns] = useState(0);
  const [todayRevenue, setTodayRevenue] = useState(0);
  const [planPriceMap, setPlanPriceMap] = useState({});
  const [rawMembers, setRawMembers] = useState([]);
  const [markingPaidId, setMarkingPaidId] = useState(null);
  const [paidFeedback, setPaidFeedback] = useState('');
  const [exportingCsv, setExportingCsv] = useState(false);
  const isDark = !C.isLight;

  const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

  const handleExportCsv = async () => {
    if (exportingCsv || !gymId) return;
    setExportingCsv(true);
    try {
      const token = await getAuthToken();
      if (!token) return;
      const res = await fetch(`${API_URL}/api/gym/${gymId}/export-csv`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const slug = (gymName || 'gym').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gym';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}-members.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      console.warn('[DashboardTab] Export CSV failed:', e);
    }
    setExportingCsv(false);
  };

  const handleQuickMarkPaid = async (member) => {
    const docId = member.id || (member.uid ? `${gymId}_${member.uid}` : null);
    if (!docId || markingPaidId) return;
    setMarkingPaidId(docId);
    setPaidFeedback('');
    try {
      const db = await getFBFirestore();
      const nowMs = Date.now();
      let durationDays = 30;
      let planPrice = Number(member.price) || Number(member.membershipPlanPrice) || 0;
      if (member.membershipPlanId) {
        const pSnap = await db.doc(`gyms/${gymId}/membership_plans/${member.membershipPlanId}`).get().catch(() => null);
        if (pSnap?.exists) {
          const pd = pSnap.data() || {};
          if (Number(pd.durationDays) > 0) durationDays = Number(pd.durationDays);
          if (!planPrice && Number(pd.price) > 0) planPrice = Number(pd.price);
        }
      }
      const existingEnd = member.membershipEndDate?.toDate
        ? member.membershipEndDate.toDate()
        : (member.membershipEndDate ? new Date(member.membershipEndDate) : null);
      const validEnd = existingEnd && !Number.isNaN(existingEnd.getTime()) ? existingEnd : null;
      const newEnd = (member.membershipStatus === 'pending_payment' && validEnd && validEnd.getTime() > nowMs)
        ? validEnd
        : new Date(((validEnd && validEnd.getTime() > nowMs) ? validEnd.getTime() : nowMs) + durationDays * 86400000);
      const ts = new Date(nowMs);
      await db.doc(`members/${docId}`).update({
        membershipStatus: 'active',
        membershipEndDate: newEnd,
        updatedAt: ts,
      });
      if (planPrice > 0) {
        await db.collection(`gyms/${gymId}/payments`).add({
          gymId,
          memberUid: member.uid || docId,
          memberName: member.name || 'Member',
          planId: member.membershipPlanId || '',
          planName: member.membershipPlanName || 'Membership',
          amount: planPrice,
          method: 'Cash / UPI',
          date: ts.toISOString().slice(0, 10),
          createdAt: ts,
        });
      }
      setPaidFeedback(`Marked ${member.name || 'member'} as paid.`);
      setTimeout(() => setPaidFeedback(''), 3000);
    } catch (e) {
      console.warn('[DashboardTab] Quick mark paid failed:', e);
      setPaidFeedback('Could not mark paid. Try again.');
      setTimeout(() => setPaidFeedback(''), 3000);
    }
    setMarkingPaidId(null);
  };

  // ── Real-time listeners — all three update instantly on any data change ─────
  useEffect(() => {
    if (!gymId) {
      setLoading(false);
      return;
    }
    const unsubs = [];
    let membersDone = false, attendanceDone = false;

    // Safety timeout: ensure skeleton loader terminates even if network is slow/offline
    const safetyTimer = setTimeout(() => {
      setLoading(false);
    }, 1200);

    getFBFirestore().then(db => {
      // 1. Members — drives stats KPIs
      unsubs.push(
        db.collection('members').where('gymId', '==', gymId)
          .onSnapshot(snap => {
            try {
              const now = Date.now();
              const members = snap.docs.map(d => ({ id: d.id, ...d.data() }));
              setRawMembers(members);
              const total = members.length;
              const threeDaysAgo = now - 3 * 86400000;
              const sevenDaysAgo = now - 7 * 86400000;
              const active   = members.filter(m => {
                const la = m.lastActiveAt?.toDate?.()?.getTime() || 0;
                return la > threeDaysAgo;
              }).length;
              const atRisk   = members.filter(m => {
                const la = m.lastActiveAt?.toDate?.()?.getTime() || 0;
                return la <= threeDaysAgo && la > sevenDaysAgo;
              }).length;
              const inactive = Math.max(0, total - active - atRisk);
              const weekAgo  = new Date(now - 7 * 86400000);
              const newMembers = members.filter(m => { const j = m.joinedAt?.toDate?.(); return j && j > weekAgo; }).length;
              const nowDate = new Date(now);
              let liveCount = 0, expiringCount = 0;
              members.forEach(m => {
                if (!m.membershipEndDate) return;
                const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : new Date(m.membershipEndDate);
                const daysLeft = Math.ceil((end - nowDate) / 86400000);
                if (daysLeft >= 0) liveCount++;
                if (daysLeft >= 0 && daysLeft <= 7) expiringCount++;
              });
              setStats({ total, active, atRisk, inactive, newMembers, liveCount, expiringCount });
            } catch (err) {
              console.warn('[DashboardTab] Error parsing members snapshot:', err);
            } finally {
              membersDone = true;
              setLoading(false);
            }
          }, (err) => {
            console.warn('[DashboardTab] Members listener error:', err);
            membersDone = true;
            setLoading(false);
          })
      );

      // 2. Attendance logs — drives chart + today's KPI (last 365 days)
      const maxDaysAgo = new Date(Date.now() - 365 * 86400000).toISOString().split('T')[0];
      const todayKey = new Date().toISOString().split('T')[0];
      unsubs.push(
        db.collection(`attendance/${gymId}/logs`)
          .where('date', '>=', maxDaysAgo)
          .onSnapshot(snap => {
            try {
              const logs = snap.docs.map(d => d.data());
              setAttendanceLogs(logs);
              setTodayCheckIns(logs.filter(l => l.date === todayKey).length);
            } catch (err) {
              console.warn('[DashboardTab] Error parsing attendance snapshot:', err);
            } finally {
              attendanceDone = true;
              setLoading(false);
            }
          }, (err) => {
            console.warn('[DashboardTab] Attendance listener error:', err);
            attendanceDone = true;
            setLoading(false);
          })
      );

      // 3. Recent activity — drives activity feed
      try {
        unsubs.push(
          db.collection(`activityLogs/${gymId}/events`)
            .orderBy('timestamp', 'desc').limit(6)
            .onSnapshot(snap => {
              setRecentActivity(snap.docs.map(d => d.data()));
            }, () => setRecentActivity([]))
        );
      } catch { setRecentActivity([]); }

      // 4. Today's revenue from payments ledger
      try {
        unsubs.push(
          db.collection(`gyms/${gymId}/payments`)
            .where('date', '==', todayKey)
            .onSnapshot(snap => {
              const sum = snap.docs.reduce((acc, d) => acc + (Number(d.data().amount) || 0), 0);
              setTodayRevenue(sum);
            }, () => setTodayRevenue(0))
        );
      } catch { setTodayRevenue(0); }

      // 5. Membership plans map (for Fees Pending totals)
      try {
        unsubs.push(
          db.collection(`gyms/${gymId}/membership_plans`)
            .onSnapshot(snap => {
              const map = {};
              snap.docs.forEach(d => { map[d.id] = Number(d.data()?.price) || 0; });
              setPlanPriceMap(map);
            }, () => {})
        );
      } catch {}

    }).catch(() => setLoading(false));

    return () => {
      clearTimeout(safetyTimer);
      unsubs.forEach(u => u && u());
    };
  }, [gymId]);

  const PERIODS = [
    { key: 'week',  label: 'This Week',  days: 7 },
    { key: 'month', label: 'This Month', days: 30 },
    { key: 'year',  label: 'This Year',  days: 365 },
  ];

  const chartData = useMemo(() => {
    const period = PERIODS.find(p => p.key === chartPeriod) || PERIODS[0];
    const days = period.days;
    const counts = {};
    attendanceLogs.forEach(l => { counts[l.date] = (counts[l.date] || 0) + 1; });
    const data = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const key = d.toISOString().split('T')[0];
      let label;
      if (days <= 7)  label = d.toLocaleDateString('en-US', { weekday: 'short' });
      else if (days <= 30) label = d.getDate() % 5 === 0 ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }) : '';
      else label = d.getDate() === 1 ? d.toLocaleDateString('en-US', { month: 'short' }) : '';
      data.push({ day: label, date: key, visitors: counts[key] || 0 });
    }
    return data;
  }, [attendanceLogs, chartPeriod]);

  const CustomTooltip = ({ active, payload }) => {
    if (active && payload?.length) {
      return (
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 12, padding: '8px 12px', boxShadow: '0 4px 16px rgba(0,0,0,0.3)', pointerEvents: 'none' }}>
          <div style={{ color: C.sub, fontSize: 10, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>{payload[0].payload.date}</div>
          <div style={{ color: C.text, fontSize: 15, fontFamily: fn, fontWeight: 800 }}>{payload[0].value} check-in{payload[0].value === 1 ? '' : 's'}</div>
          <div style={{ color: C.accent, fontSize: 10, fontFamily: fb, fontWeight: 600, marginTop: 4 }}>Tap point to view date logs →</div>
        </div>
      );
    }
    return null;
  };

  if (loading) {
    return (
      <div style={{ padding: '0 20px', paddingBottom: 110 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 24 }}>
          {[1,2,3,4].map(i => <div key={i} className={`msg-skeleton${isDark ? '-dark' : ''} msg-stagger-${i}`} style={{ height: 110, borderRadius: 16 }} />)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 24 }}>
          {[1,2,3,4].map(i => <div key={i} className={`msg-skeleton${isDark ? '-dark' : ''} msg-stagger-${i}`} style={{ height: 72, borderRadius: 14 }} />)}
        </div>
        <div className={`msg-skeleton${isDark ? '-dark' : ''} msg-stagger-2`} style={{ height: 200, marginBottom: 28, borderRadius: 16 }} />
      </div>
    );
  }

  const currentPeriodLabel = PERIODS.find(p => p.key === chartPeriod)?.label || 'This Week';
  const todayKey = new Date().toISOString().split('T')[0];

  const px = isDesktop ? 0 : '0 20px';

  const kpiGrid = (
    <div className="msg-cascade" style={{ padding: px, display: 'grid', gridTemplateColumns: isDesktop && isWide ? 'repeat(4, 1fr)' : '1fr 1fr', gap: isDesktop ? 16 : 12, marginBottom: isDesktop ? 24 : 20 }}>
        {/* Check-ins → Today's Attendance */}
        <button
          type="button"
          onClick={() => navigateToAttendance ? navigateToAttendance(todayKey) : setTab('attendance')}
          className="msg-card-scale"
          style={{
            borderRadius: 20, padding: '16px', textAlign: 'left', cursor: 'pointer',
            border: `1px solid ${isDark ? 'rgba(229,57,53,0.2)' : 'rgba(229,57,53,0.15)'}`,
            background: isDark ? 'rgba(22, 10, 10, 0.7)' : 'rgba(255, 245, 245, 0.85)',
            backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
            boxShadow: isDark ? '0 4px 20px rgba(229,57,53,0.12)' : '0 4px 16px rgba(229,57,53,0.08)',
          }}
          title="View today's check-ins"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 10, background: `${C.accent}22`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            </div>
            <span style={{ fontSize: 10, color: C.accent, fontFamily: fb, fontWeight: 700, letterSpacing: '0.04em' }}>TODAY →</span>
          </div>
          <div style={{ fontSize: 34, fontFamily: fb, fontWeight: 800, color: C.text, lineHeight: 1, marginBottom: 4 }}>{todayCheckIns}</div>
          <div style={{ fontSize: 11, fontFamily: fb, fontWeight: 600, color: C.sub }}>check-ins today</div>
        </button>

        {/* Revenue Today → Revenue Stats */}
        <button
          type="button"
          onClick={() => navigateToRevenue ? navigateToRevenue() : (setMembersSubTab('stats'), setTab('members'))}
          className="msg-card-scale"
          style={{
            borderRadius: 20, padding: '16px', textAlign: 'left', cursor: 'pointer',
            border: `1px solid ${isDark ? 'rgba(51,136,255,0.2)' : 'rgba(46,127,223,0.15)'}`,
            background: isDark ? 'rgba(8, 14, 26, 0.7)' : 'rgba(240, 246, 255, 0.85)',
            backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
            boxShadow: isDark ? '0 4px 20px rgba(51,136,255,0.10)' : '0 4px 16px rgba(46,127,223,0.08)',
          }}
          title="View revenue analytics"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 10, background: `${C.blue}22`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.blue} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
            </div>
            <span style={{ fontSize: 10, color: C.blue, fontFamily: fb, fontWeight: 700, letterSpacing: '0.04em' }}>STATS →</span>
          </div>
          <div style={{ fontSize: 34, fontFamily: fb, fontWeight: 800, color: C.text, lineHeight: 1, marginBottom: 4 }}>₹{todayRevenue.toLocaleString('en-IN')}</div>
          <div style={{ fontSize: 11, fontFamily: fb, fontWeight: 600, color: C.sub }}>today's revenue</div>
        </button>

        {/* Renewals Due → Memberships Expiring Soon */}
        <button
          type="button"
          onClick={() => navigateToMemberships ? navigateToMemberships('Expiring Soon') : onNavigate('memberships')}
          className="msg-card-scale"
          style={{
            borderRadius: 20, padding: '16px', textAlign: 'left', cursor: 'pointer',
            border: `1px solid ${isDark ? 'rgba(255,92,51,0.2)' : 'rgba(229,90,60,0.15)'}`,
            background: isDark ? 'rgba(22, 13, 8, 0.7)' : 'rgba(255, 248, 244, 0.85)',
            backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
            boxShadow: isDark ? '0 4px 20px rgba(255,92,51,0.10)' : '0 4px 16px rgba(229,90,60,0.08)',
          }}
          title="View expiring memberships"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 10, background: `${C.orange}22`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.orange} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
            </div>
            <span style={{ fontSize: 10, color: C.orange, fontFamily: fb, fontWeight: 700, letterSpacing: '0.04em' }}>VIEW →</span>
          </div>
          <div style={{ fontSize: 34, fontFamily: fb, fontWeight: 800, color: C.text, lineHeight: 1, marginBottom: 4 }}>{stats?.expiringCount ?? 0}</div>
          <div style={{ fontSize: 11, fontFamily: fb, fontWeight: 600, color: C.sub }}>expiring this week</div>
        </button>

        {/* At-Risk → At-Risk Member Alerts */}
        <button
          type="button"
          onClick={() => navigateToMembers ? navigateToMembers('At-Risk', 'alerts') : (setMembersSubTab('alerts'), setTab('members'))}
          className="msg-card-scale"
          style={{
            borderRadius: 20, padding: '16px', textAlign: 'left', cursor: 'pointer',
            border: `1px solid ${(stats?.atRisk || 0) > 0 ? (isDark ? 'rgba(229,57,53,0.3)' : 'rgba(229,57,53,0.2)') : (isDark ? 'rgba(34,197,94,0.2)' : 'rgba(45,181,98,0.15)')}`,
            background: (stats?.atRisk || 0) > 0 ? (isDark ? 'rgba(22, 10, 10, 0.7)' : 'rgba(255, 245, 245, 0.85)') : (isDark ? 'rgba(8, 20, 12, 0.7)' : 'rgba(244, 255, 248, 0.85)'),
            backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
            boxShadow: (stats?.atRisk || 0) > 0 ? (isDark ? '0 4px 20px rgba(229,57,53,0.12)' : '0 4px 16px rgba(229,57,53,0.08)') : (isDark ? '0 4px 20px rgba(34,197,94,0.08)' : '0 4px 16px rgba(45,181,98,0.06)'),
          }}
          title="View at-risk members"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <div style={{ width: 32, height: 32, borderRadius: 10, background: `${(stats?.atRisk || 0) > 0 ? C.red : C.green}22`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={(stats?.atRisk || 0) > 0 ? C.red : C.green} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            </div>
            <span style={{ fontSize: 10, color: (stats?.atRisk || 0) > 0 ? C.red : C.green, fontFamily: fb, fontWeight: 700, letterSpacing: '0.04em' }}>VIEW →</span>
          </div>
          <div style={{ fontSize: 34, fontFamily: fb, fontWeight: 800, color: C.text, lineHeight: 1, marginBottom: 4 }}>{stats?.atRisk ?? 0}</div>
          <div style={{ fontSize: 11, fontFamily: fb, fontWeight: 600, color: (stats?.atRisk || 0) > 0 ? C.red : C.green }}>
            {(stats?.atRisk || 0) > 0 ? 'need attention' : 'all good'}
          </div>
        </button>
      </div>
  );

  const memberOverviewSection = (
      <div className="msg-fadein-up msg-stagger-2" style={{ padding: px, marginBottom: isDesktop ? 20 : 24 }}>
        <div style={{
          background: isDark ? 'rgba(26, 26, 26, 0.45)' : 'rgba(255, 255, 255, 0.55)',
          backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
          border: `1px solid ${isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)'}`,
          borderRadius: 20, padding: '16px 14px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, padding: '0 4px' }}>
            <div style={{ fontSize: 13, fontFamily: fb, fontWeight: 700, color: C.text, letterSpacing: '-0.01em' }}>Member Overview</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={exportingCsv}
                style={{
                  background: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                  border: `1px solid ${C.border}`, borderRadius: 8,
                  color: C.text, fontSize: 10, fontFamily: fb, fontWeight: 700,
                  cursor: exportingCsv ? 'wait' : 'pointer', padding: '4px 8px',
                }}
              >
                {exportingCsv ? 'Exporting…' : 'Export CSV'}
              </button>
              <button
                type="button"
                onClick={() => navigateToMembers ? navigateToMembers('All', 'directory') : setTab('members')}
                style={{ background: 'none', border: 'none', color: C.accent, fontSize: 11, fontFamily: fb, fontWeight: 700, cursor: 'pointer', padding: 0 }}
              >
                View Roster →
              </button>
            </div>
          </div>
          <div className="msg-cascade" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {[
              { label: 'Total', count: stats?.total ?? 0, onClick: () => navigateToMembers ? navigateToMembers('All', 'directory') : setTab('members'), color: C.text, sub: 'All registered' },
              { label: 'Active', count: stats?.active ?? 0, onClick: () => navigateToMembers ? navigateToMembers('Active', 'directory') : setTab('members'), color: C.green, sub: 'Last 3 days' },
              { label: 'Inactive', count: stats?.inactive ?? 0, onClick: () => navigateToMembers ? navigateToMembers('Inactive', 'directory') : setTab('members'), color: C.muted, sub: '7+ days away' },
              { label: 'Live Plans', count: stats?.liveCount ?? 0, onClick: () => navigateToMemberships ? navigateToMemberships('Live') : onNavigate('memberships'), color: C.accent, sub: 'Active plans' },
            ].map(item => (
              <button
                key={item.label}
                type="button"
                onClick={item.onClick}
                className="msg-card-scale"
                style={{
                  background: isDark ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.7)',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'}`,
                  borderRadius: 14, padding: '12px 6px', textAlign: 'center', cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  transition: 'all 0.2s ease', position: 'relative'
                }}
                title={`Filter member list by ${item.label}`}
                onMouseEnter={e => {
                  e.currentTarget.style.borderColor = C.accent + '88';
                  e.currentTarget.style.transform = 'translateY(-2px)';
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.borderColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)';
                  e.currentTarget.style.transform = 'translateY(0)';
                }}
              >
                <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 800, color: item.color, lineHeight: 1.1, marginBottom: 4 }}>
                  {item.count}
                </div>
                <div style={{ fontSize: 10, fontFamily: fb, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  {item.label}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
  );

  const feesPendingSection = (() => {
        const nowDate = new Date();
        const monthStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
        const joinedThisMonth = rawMembers.filter(m => {
          const j = m.joinedAt?.toDate ? m.joinedAt.toDate() : (m.joinedAt ? new Date(m.joinedAt) : null);
          return j && !Number.isNaN(j.getTime()) && j.getTime() >= monthStart;
        }).length;

        const dueList = [];
        let pendingTotal = 0;
        rawMembers.forEach(m => {
          if (m.status === 'deleted') return;
          const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : (m.membershipEndDate ? new Date(m.membershipEndDate) : null);
          const daysLeft = end && !Number.isNaN(end.getTime()) ? Math.ceil((end - nowDate) / 86400000) : null;
          const price = Number(m.membershipPlanPrice) || planPriceMap[m.membershipPlanId] || 0;
          const isPending = m.membershipStatus === 'pending_payment';
          const isDue = isPending || (daysLeft !== null && daysLeft <= 7);
          if (!isDue) return;
          pendingTotal += price;
          const statusLabel = isPending
            ? 'QR payment pending'
            : daysLeft < 0
            ? `${Math.abs(daysLeft)}d overdue`
            : daysLeft === 0
            ? 'Expires today'
            : `Expires in ${daysLeft}d`;
          dueList.push({ ...m, price, daysLeft, isPending, statusLabel });
        });
        dueList.sort((a, b) => (a.isPending === b.isPending ? (a.daysLeft ?? 99) - (b.daysLeft ?? 99) : a.isPending ? -1 : 1));

        return (
          <div className="msg-fadein-up msg-stagger-2" style={{ padding: px, marginBottom: isDesktop ? 20 : 24 }}>
            <div style={{
              background: isDark ? 'rgba(26, 26, 26, 0.45)' : 'rgba(255, 255, 255, 0.55)',
              backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)',
              border: `1px solid ${dueList.length > 0 ? C.orange + '44' : (isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)')}`,
              borderRadius: 20, padding: '16px 14px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: dueList.length ? 12 : 4, padding: '0 2px' }}>
                <div>
                  <div style={{ fontSize: 13, fontFamily: fb, fontWeight: 700, color: C.text }}>
                    Fees Pending ({dueList.length})
                  </div>
                  <div style={{ fontSize: 11, fontFamily: fn, color: C.sub, marginTop: 2 }}>
                    ₹{pendingTotal.toLocaleString('en-IN')} due · {joinedThisMonth} joined this month
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigateToMemberships ? navigateToMemberships(dueList.some(d => d.isPending) ? 'Pending' : 'Expiring Soon') : onNavigate('memberships')}
                  style={{ background: 'none', border: 'none', color: C.accent, fontSize: 11, fontFamily: fb, fontWeight: 700, cursor: 'pointer', padding: 0 }}
                >
                  View All →
                </button>
              </div>
              {paidFeedback && (
                <div style={{ fontSize: 11, fontFamily: fb, fontWeight: 600, color: paidFeedback.startsWith('Marked') ? C.green : C.red, marginBottom: 8, padding: '0 2px' }}>
                  {paidFeedback}
                </div>
              )}
              {dueList.length === 0 ? (
                <div style={{ fontSize: 12, color: C.green, fontFamily: fn, padding: '6px 2px 2px' }}>All caught up — no pending renewals right now.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {dueList.slice(0, isDesktop ? 10 : 5).map(m => {
                    const digits = String(m.phone || '').replace(/\D/g, '');
                    const waPhone = digits.length === 10 ? `91${digits}` : digits;
                    const waText = encodeURIComponent(
                      `Hi ${m.name || 'there'}, your ${m.membershipPlanName || 'gym membership'} (₹${m.price.toLocaleString('en-IN')}) at ${gymName || 'our gym'} is ${m.statusLabel.toLowerCase()}. Please complete payment to stay active.`
                    );
                    return (
                      <div key={m.id || m.uid} style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                        padding: '10px 10px', borderRadius: 12,
                        background: isDark ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.7)',
                        border: `1px solid ${m.isPending ? C.orange + '55' : C.border}`,
                      }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 13, fontFamily: fb, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {m.name || 'Member'}
                          </div>
                          <div style={{ fontSize: 11, fontFamily: fn, color: m.isPending ? C.orange : (m.daysLeft < 0 ? C.red : C.orange), marginTop: 1 }}>
                            ₹{m.price.toLocaleString('en-IN')} · {m.statusLabel}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 5, flexShrink: 0, alignItems: 'center' }}>
                          <button
                            type="button"
                            disabled={markingPaidId === (m.id || `${gymId}_${m.uid}`)}
                            onClick={() => handleQuickMarkPaid(m)}
                            style={{
                              padding: '6px 8px', borderRadius: 8,
                              background: C.accent + '22', border: `1px solid ${C.accent}55`,
                              color: C.accent, fontSize: 11, fontFamily: fb, fontWeight: 700,
                              cursor: markingPaidId === (m.id || `${gymId}_${m.uid}`) ? 'wait' : 'pointer',
                              display: 'inline-flex', alignItems: 'center', gap: 3,
                            }}
                          >
                            <CheckIcon size={11} color={C.accent} strokeWidth={3} />
                            {markingPaidId === (m.id || `${gymId}_${m.uid}`) ? '…' : 'Paid'}
                          </button>
                          {digits.length >= 10 && (
                            <>
                              <a href={`tel:${digits}`} style={{ padding: '6px 9px', borderRadius: 8, background: C.green + '20', border: `1px solid ${C.green}44`, color: C.green, fontSize: 11, fontFamily: fb, fontWeight: 700, textDecoration: 'none' }}>Call</a>
                              <a href={`https://wa.me/${waPhone}?text=${waText}`} target="_blank" rel="noopener noreferrer" style={{ padding: '6px 9px', borderRadius: 8, background: '#25D36622', border: '1px solid #25D36655', color: '#25D366', fontSize: 11, fontFamily: fb, fontWeight: 700, textDecoration: 'none' }}>WA</a>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })();

  const chartSection = (
      <div className="msg-fadein-up msg-stagger-2" style={{ padding: px, marginBottom: isDesktop ? 20 : 28 }}>
        <div className={isDark ? 'msg-glass' : 'msg-glass-light'} style={{ borderRadius: 16, padding: '20px 0 10px' }}>
          <div style={{ padding: '0 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <div>
              <div style={{ fontSize: 16, fontFamily: fb, fontWeight: 600, color: C.text }}>Check-ins Overview</div>
              <div style={{ fontSize: 11, fontFamily: fn, color: C.sub, marginTop: 2 }}>Tap any point or bar to inspect logs</div>
            </div>
            <div style={{ position: 'relative' }}>
              <button onClick={() => setShowPeriodPicker(p => !p)} style={{
                fontSize: 12, fontFamily: fn, color: C.sub, background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 8, padding: '5px 10px',
                display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer',
              }}>
                {currentPeriodLabel}
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              {showPeriodPicker && (
                <div style={{
                  position: 'absolute', right: 0, top: 36, zIndex: 300,
                  background: C.s1, border: `1px solid ${C.border}`, borderRadius: 12,
                  overflow: 'hidden', boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
                  minWidth: 130,
                }}>
                  {PERIODS.map(p => (
                    <button key={p.key} onClick={() => { setChartPeriod(p.key); setShowPeriodPicker(false); }} style={{
                      width: '100%', padding: '10px 14px', background: p.key === chartPeriod ? C.accent + '20' : 'none',
                      border: 'none', borderBottom: `1px solid ${C.border}`,
                      color: p.key === chartPeriod ? C.accent : C.text,
                      fontFamily: fn, fontSize: 13, fontWeight: p.key === chartPeriod ? 700 : 400,
                      cursor: 'pointer', textAlign: 'left',
                    }}>
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div style={{ height: isDesktop ? 230 : 140, padding: '0 10px', cursor: 'pointer' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={chartData}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                onClick={(e) => {
                  if (e && e.activePayload && e.activePayload[0]) {
                    const dateStr = e.activePayload[0].payload.date;
                    if (dateStr) {
                      if (navigateToAttendance) navigateToAttendance(dateStr);
                      else setTab('attendance');
                    }
                  }
                }}
              >
                <defs>
                  <linearGradient id="colorRedFigma" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={C.accent} stopOpacity={0.4}/>
                    <stop offset="100%" stopColor={C.accent} stopOpacity={0}/>
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={C.border} opacity={0.5} />
                <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: C.sub, fontFamily: fn }} dy={10} />
                <Tooltip content={<CustomTooltip />} cursor={{ stroke: C.accent, strokeWidth: 1, strokeDasharray: '4 4' }} />
                <Area
                  type="monotone"
                  dataKey="visitors"
                  stroke={C.accent}
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#colorRedFigma)"
                  activeDot={{ r: 7, fill: C.accent, stroke: C.bg, strokeWidth: 2, cursor: 'pointer' }}
                  dot={{ r: 3, fill: C.accent, strokeWidth: 0, cursor: 'pointer' }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
  );

  const quickActionsSection = (
      <div className="msg-fadein-up msg-stagger-3" style={{ padding: px }}>
        <div style={{ fontSize: 14, fontFamily: fb, fontWeight: 700, color: C.sub, letterSpacing: '0.06em', textTransform: 'uppercase', marginBottom: 14 }}>Quick Actions</div>
        <div style={{ display: isDesktop ? 'grid' : 'flex', gridTemplateColumns: isDesktop ? '1fr 1fr' : undefined, justifyContent: 'space-between', gap: isDesktop ? 12 : 10 }}>
          {[
            { label: 'Add Member', color: C.accent, bg: `${C.accent}18`, onClick: () => navigateToMembers ? navigateToMembers('All', 'directory') : setTab('members'),
              icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={C.accent} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg> },
            { label: 'Attendance', color: C.blue, bg: `${C.blue}18`, onClick: () => navigateToAttendance ? navigateToAttendance(todayKey) : setTab('attendance'),
              icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={C.blue} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><path d="M9 16l2 2 4-4"/></svg> },
            { label: 'Membership', color: C.green, bg: `${C.green}18`, onClick: () => navigateToMemberships ? navigateToMemberships('All') : onNavigate('memberships'),
              icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={C.green} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg> },
            { label: 'Settings', color: C.purple, bg: `${C.purple}18`, onClick: () => onNavigate('settings'),
              icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={C.purple} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 3.4a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 3.13a1.65 1.65 0 0 0 1-1.51V1a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg> },
          ].map(item => (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className="msg-card-scale"
              style={{
                flex: isDesktop ? undefined : 1,
                background: isDesktop ? C.s1 : 'none',
                border: isDesktop ? `1px solid ${C.border}` : 'none',
                borderRadius: isDesktop ? 16 : 0,
                padding: isDesktop ? '14px 12px' : 0,
                cursor: 'pointer', display: 'flex',
                flexDirection: isDesktop ? 'row' : 'column',
                alignItems: 'center', gap: isDesktop ? 12 : 7,
                textAlign: isDesktop ? 'left' : 'center',
              }}
            >
              <div style={{
                width: isDesktop ? 44 : 56, height: isDesktop ? 44 : 56, borderRadius: isDesktop ? 12 : 16,
                background: item.bg,
                border: `1px solid ${item.color}28`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'transform 0.2s', flexShrink: 0,
              }}>
                {item.icon}
              </div>
              <div style={{ fontSize: isDesktop ? 13 : 10, fontFamily: fb, color: isDesktop ? C.text : C.sub, textAlign: isDesktop ? 'left' : 'center', fontWeight: isDesktop ? 700 : 600, lineHeight: 1.3 }}>{item.label}</div>
            </button>
          ))}
        </div>
      </div>
  );

  const recentActivitySection = recentActivity.length > 0 && (
        <div className="msg-fadein-up msg-stagger-4" style={{ padding: isDesktop ? 0 : '24px 20px 0' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: 16, fontFamily: fb, fontWeight: 600, color: C.text }}>Recent Activity</div>
            <button
              type="button"
              onClick={() => navigateToAttendance ? navigateToAttendance() : setTab('attendance')}
              style={{ background: 'none', border: 'none', color: C.accent, fontSize: 12, fontFamily: fb, fontWeight: 600, cursor: 'pointer', padding: 0 }}
            >
              See all →
            </button>
          </div>
          <div className={isDark ? 'msg-glass' : 'msg-glass-light'} style={{ borderRadius: 16, padding: '8px 16px' }}>
            {recentActivity.map((act, i) => (
              <div
                key={i}
                onClick={() => {
                  if (act.type === 'checkin') {
                    const actDate = act.timestamp?.toDate ? act.timestamp.toDate().toISOString().split('T')[0] : todayKey;
                    if (navigateToAttendance) navigateToAttendance(actDate);
                    else setTab('attendance');
                  } else if (act.uid) {
                    onViewMemberProfile?.({ uid: act.uid, name: act.memberName || 'Member' });
                  }
                }}
                className="msg-card-scale"
                style={{
                  display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0',
                  borderBottom: i < recentActivity.length - 1 ? `1px solid ${C.border}` : 'none',
                  cursor: 'pointer'
                }}
                title={act.type === 'checkin' ? 'View attendance for this day' : 'View member profile'}
              >
                                <div style={{ width: 38, height: 38, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: act.type === 'workout' ? `${C.accent}20` : act.type === 'diet' ? `${C.green}20` : act.type === 'checkin' ? `${C.blue}20` : 'rgba(245,158,11,0.18)',
                  border: `1px solid ${act.type === 'workout' ? C.accent + '28' : act.type === 'diet' ? C.green + '28' : act.type === 'checkin' ? C.blue + '28' : 'rgba(245,158,11,0.25)'}`,
                }}>
                  {act.type === 'workout' ? <DumbbellIcon size={16} color={C.accent} /> : act.type === 'diet' ? <SaladIcon size={16} color={C.green} /> : act.type === 'checkin' ? <CalendarIcon size={16} color={C.blue} /> : <ZapIcon size={16} color="#f59e0b" />}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontFamily: fb, color: C.text }}>
                    {act.memberName ? `${act.memberName} ` : ''}
                    {act.type === 'workout' ? 'Logged a workout' : act.type === 'diet' ? 'Logged diet' : 'Checked in'}
                  </div>
                  <div style={{ fontSize: 11, fontFamily: fn, color: C.sub }}>{act.timestamp?.toDate ? new Date(act.timestamp.toDate()).toLocaleString() : 'Just now'}</div>
                </div>
                <div style={{ fontSize: 13, fontFamily: fb, color: C.accent }}>+{act.points} pts</div>
              </div>
            ))}
          </div>
        </div>
  );

  if (isDesktop) {
    return (
      <div style={{ paddingBottom: 24 }}>
        {kpiGrid}
        <div style={{
          display: 'grid',
          gridTemplateColumns: isWide ? 'minmax(0, 1.35fr) minmax(0, 1fr)' : '1fr',
          gap: 20,
          alignItems: 'start',
        }}>
          <div>
            {memberOverviewSection}
            {chartSection}
            {recentActivitySection}
          </div>
          <div>
            {feesPendingSection}
            {quickActionsSection}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div style={{ paddingBottom: 110 }}>
      {kpiGrid}
      {memberOverviewSection}
      {feesPendingSection}
      {chartSection}
      {quickActionsSection}
      {recentActivitySection}
    </div>
  );
}
