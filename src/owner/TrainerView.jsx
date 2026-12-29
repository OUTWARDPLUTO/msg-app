/**
 * TrainerView.jsx
 * ─────────────────────────────────────────────────────────────────────────────
 * Complete, production-ready Trainer Experience for MSG (My Smart Gains).
 *
 * Capabilities:
 *  - Multi-tenant: See ONLY members assigned to this trainer (where trainerUid == user.uid && gymId == gymId).
 *  - Dashboard Summary: Total assigned, Active Recently (≤3d), Needs Follow-up (4+ days), Renewals Due (≤7d).
 *  - Today's Follow-ups: Highlights members needing coaching or renewal follow-up.
 *  - Member Roster: Search, recency/renewal filter chips, and profile launcher.
 *  - Member Detail Sheet: Activity & plan overview, activity timeline, attendance, and coaching notes.
 *  - Link Member: 6-character link code verification.
 *  - Resilient states: Loading skeleton, offline banner, empty states, and error handling with retry.
 */

import { useState, useEffect, useMemo } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import {
  LogoutIcon,
  AnimatedWarning,
  ZapIcon,
  AnimatedCelebration,
  SearchIcon,
  BarChartIcon,
  UsersIcon,
  RefreshIcon,
} from '../components/visuals/index.js';
import { Card, Lbl, Spinner, UserAvatar, Skeleton } from '../shared/primitives.jsx';
import { getFBFirestore, serverTimestamp } from '../shared/firebase.js';
import { useIsDesktop } from '../shared/useIsDesktop.js';
import MemberDetailSheet from './MemberDetailSheet.jsx';

export default function TrainerView({ gymId, user, onLogout }) {
  const isDesktop = useIsDesktop();
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [trainerStatus, setTrainerStatus] = useState('loading'); // 'loading' | 'active' | 'pending' | 'rejected' | 'revoked'

  // Navigation tab: 'dashboard' | 'members'
  const [tab, setTab] = useState('dashboard');
  const [memberFilter, setMemberFilter] = useState('all'); // 'all' | 'active' | 'needs_attention' | 'inactive' | 'expiring'
  const [searchQuery, setSearchQuery] = useState('');

  // Member linking state
  const [linkCode, setLinkCode] = useState('');
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkMessage, setLinkMessage] = useState(null); // { text, type: 'success'|'error' }

  // Selected member for detail sheet
  const [selectedMember, setSelectedMember] = useState(null);
  const [childBackHandler, setChildBackHandler] = useState(null);

  // Android system back button handler
  useEffect(() => {
    window.__msgGoBack = () => {
      if (selectedMember) {
        setSelectedMember(null);
        return true;
      }
      if (childBackHandler) {
        const handled = childBackHandler();
        if (handled) return true;
      }
      if (tab !== 'dashboard') {
        setTab('dashboard');
        return true;
      }
      return false;
    };
    return () => {
      window.__msgGoBack = null;
    };
  }, [selectedMember, childBackHandler, tab]);

  // Online / offline listeners
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // ── Real-time listener for trainer approval status ──────────────────────────
  useEffect(() => {
    if (!gymId || !user?.uid) return;
    let unsub = null;
    getFBFirestore().then(db => {
      unsub = db.doc(`gyms/${gymId}/trainers/${user.uid}`).onSnapshot(
        snap => {
          if (!snap.exists) {
            setTrainerStatus('pending');
            setLoading(false);
            return;
          }
          const st = snap.data()?.status || 'pending';
          setTrainerStatus(st);
          if (st !== 'active') setLoading(false);
        },
        err => {
          console.warn('[MSG] Trainer status fetch error:', err);
          setTrainerStatus('pending');
          setLoading(false);
        }
      );
    }).catch(() => {
      setTrainerStatus('pending');
      setLoading(false);
    });
    return () => { if (unsub) unsub(); };
  }, [gymId, user?.uid]);

  // ── Real-time listener for assigned members ─────────────────────────────────
  const fetchAssignedMembers = () => {
    if (!gymId || !user?.uid || trainerStatus !== 'active') return;
    setLoading(true);
    setError(null);

    let unsubscribe = null;
    getFBFirestore().then(db => {
      // Multi-tenant query: ONLY members in this gym assigned to this trainer
      unsubscribe = db.collection('members')
        .where('gymId', '==', gymId)
        .where('trainerUid', '==', user.uid)
        .onSnapshot(
          snap => {
            const list = snap.docs.map(d => ({ ...d.data(), id: d.id }));
            setMembers(list);
            setLoading(false);
          },
          err => {
            console.warn('[MSG] Trainer members fetch error:', err);
            setError('Unable to load your assigned members. Please check connection.');
            setLoading(false);
          }
        );
    }).catch(err => {
      setError(err.message || 'Connection error');
      setLoading(false);
    });

    return () => { if (unsubscribe) unsubscribe(); };
  };

  useEffect(() => {
    if (trainerStatus !== 'active') return;
    const unsub = fetchAssignedMembers();
    return () => unsub && unsub();
  }, [gymId, user?.uid, trainerStatus]);

  // ── Handle linking a member by 6-char code ──────────────────────────────────
  const handleLinkMember = async () => {
    const code = linkCode.trim().toUpperCase();
    if (code.length !== 6) {
      setLinkMessage({ text: 'Code must be exactly 6 characters.', type: 'error' });
      return;
    }
    setLinkLoading(true);
    setLinkMessage(null);

    try {
      const db = await getFBFirestore();
      const codeSnap = await db.doc(`gyms/${gymId}/member_codes/${code}`).get();

      if (!codeSnap.exists) {
        setLinkMessage({ text: 'Invalid or expired member code.', type: 'error' });
        setLinkLoading(false);
        return;
      }

      const memberUid = codeSnap.data().uid;
      // Assign this trainer to the member
      await db.doc(`members/${gymId}_${memberUid}`).update({
        trainerUid: user.uid,
        trainerAssignedAt: serverTimestamp(),
      });

      setLinkCode('');
      setLinkMessage({ text: 'Member linked successfully to your roster!', type: 'success' });
      setTimeout(() => setLinkMessage(null), 4000);
    } catch (err) {
      console.error('[MSG] Linking error:', err);
      setLinkMessage({ text: 'Failed to link member. Please try again.', type: 'error' });
    }
    setLinkLoading(false);
  };

  // ── Metrics calculation using lastActiveAt recency & membership expiry ───────
  const metrics = useMemo(() => {
    let active = 0;
    let needsAttention = 0;
    let inactive = 0;
    let expiring = 0;

    const now = Date.now();
    const followUps = [];

    members.forEach(m => {
      const la = m.lastActiveAt?.toDate?.()?.getTime() || (m.lastActiveAt ? new Date(m.lastActiveAt).getTime() : 0);
      const daysSince = la ? Math.floor((now - la) / (24 * 60 * 60 * 1000)) : 999;

      let daysLeft = null;
      if (m.membershipEndDate) {
        const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : new Date(m.membershipEndDate);
        if (!Number.isNaN(end.getTime())) {
          daysLeft = Math.ceil((end.getTime() - now) / (24 * 60 * 60 * 1000));
        }
      }
      const isExpiring = daysLeft !== null && daysLeft <= 7;
      if (isExpiring) expiring++;

      let status;
      if (daysSince <= 3) {
        active++;
        status = { key: 'active', label: daysSince === 0 ? 'Today' : `${daysSince}d ago`, color: C.green, badgeBg: C.green + '20' };
      } else if (daysSince < 7) {
        needsAttention++;
        status = { key: 'needs_attention', label: `${daysSince}d away`, color: C.orange, badgeBg: C.orange + '20' };
      } else {
        inactive++;
        status = { key: 'inactive', label: daysSince === 999 ? 'Never' : 'Inactive', color: C.red, badgeBg: C.red + '20' };
      }

      if (daysSince >= 4 || isExpiring) {
        const reason = isExpiring
          ? (daysLeft < 0 ? 'Membership expired' : `Plan expires in ${daysLeft}d`)
          : daysSince >= 7
          ? 'Inactive for over a week'
          : 'No check-in in 4+ days';
        followUps.push({
          ...m,
          _status: status,
          _daysSince: daysSince === 999 ? 'Never active' : `${daysSince}d ago`,
          _reason: reason,
        });
      }
    });

    return {
      total: members.length,
      active,
      needsAttention,
      inactive,
      expiring,
      followUps,
    };
  }, [members]);

  // ── Filtered members roster ─────────────────────────────────────────────────
  const filteredMembers = useMemo(() => {
    let list = members;
    const now = Date.now();
    const getDaysSince = (m) => {
      const la = m.lastActiveAt?.toDate?.()?.getTime() || (m.lastActiveAt ? new Date(m.lastActiveAt).getTime() : 0);
      return la ? Math.floor((now - la) / (24 * 60 * 60 * 1000)) : 999;
    };
    const isExpiring = (m) => {
      if (!m.membershipEndDate) return false;
      const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : new Date(m.membershipEndDate);
      return !Number.isNaN(end.getTime()) && Math.ceil((end.getTime() - now) / (24 * 60 * 60 * 1000)) <= 7;
    };

    if (memberFilter === 'active') {
      list = list.filter(m => getDaysSince(m) <= 3);
    } else if (memberFilter === 'needs_attention') {
      list = list.filter(m => { const d = getDaysSince(m); return d >= 4 && d < 7; });
    } else if (memberFilter === 'inactive') {
      list = list.filter(m => getDaysSince(m) >= 7);
    } else if (memberFilter === 'expiring') {
      list = list.filter(isExpiring);
    }

    // Text search
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(m =>
        (m.name || '').toLowerCase().includes(q) ||
        (m.email || '').toLowerCase().includes(q) ||
        (m.phone || '').includes(q)
      );
    }

    return list;
  }, [members, memberFilter, searchQuery]);

  if (trainerStatus === 'loading') {
    return (
      <div style={{
        background: C.bg, color: C.text, fontFamily: fn,
        display: 'flex', flexDirection: 'column', height: '100dvh',
        width: '100%', maxWidth: isDesktop ? '100%' : 430, margin: '0 auto', alignItems: 'center', justifyContent: 'center', padding: 24,
      }}>
        <Spinner size={28} color={C.accent} />
        <div style={{ fontSize: 13, color: C.sub, marginTop: 12 }}>Checking coach access...</div>
      </div>
    );
  }

  if (trainerStatus === 'pending' || trainerStatus === 'rejected' || trainerStatus === 'revoked') {
    const isPending = trainerStatus === 'pending';
    return (
      <div className="msg-motion-page" style={{
        background: C.bg, color: C.text, fontFamily: fn,
        display: 'flex', flexDirection: 'column', height: '100dvh',
        width: '100%', maxWidth: isDesktop ? '100%' : 430, margin: '0 auto', alignItems: 'center', justifyContent: 'center',
        padding: '32px 24px', textAlign: 'center', boxSizing: 'border-box',
      }}>
        <div style={{ marginBottom: 16 }}>
          <AnimatedWarning size={52} color={isPending ? C.orange : C.red} />
        </div>
        <div style={{ fontFamily: fb, fontSize: 22, fontWeight: 800, color: C.text, marginBottom: 8 }}>
          {isPending ? 'Approval Pending' : trainerStatus === 'revoked' ? 'Access Revoked' : 'Request Declined'}
        </div>
        <div style={{ fontSize: 13.5, color: C.sub, lineHeight: 1.6, maxWidth: 300, marginBottom: 28 }}>
          {isPending
            ? 'Your trainer application has been sent. Ask the gym owner to approve you from Gym Trainers before you can access the coaching roster.'
            : 'You do not currently have active trainer access for this gym. Contact the gym owner if you believe this is a mistake.'}
        </div>
        <button onClick={onLogout} className="msg-press" style={{
          background: C.s2, border: `1px solid ${C.border}`, borderRadius: 12,
          padding: '13px 28px', color: C.text, fontFamily: fb, fontWeight: 700, fontSize: 14,
          cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8,
        }}>
          <LogoutIcon size={15} color={C.text} /> Sign Out
        </button>
      </div>
    );
  }

  return (
    <div style={{
      background: C.bg, color: C.text, fontFamily: fn,
      display: 'flex', flexDirection: isDesktop ? 'row' : 'column', height: '100dvh',
      width: '100%', maxWidth: isDesktop ? '100%' : 430, margin: '0 auto', overflow: 'hidden', position: 'relative',
    }}>
      {/* Desktop Left Sidebar */}
      {isDesktop && (
        <aside style={{
          width: 240, flexShrink: 0, height: '100dvh',
          borderRight: `1px solid ${C.border}`, background: C.s1,
          display: 'flex', flexDirection: 'column', padding: '20px 14px', boxSizing: 'border-box',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingBottom: 18, borderBottom: `1px solid ${C.border}` }}>
            <UserAvatar user={user} size={38} fontSize={14} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontFamily: fb, fontSize: 14, fontWeight: 800, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user.name || 'Trainer'}
              </div>
              <div style={{ fontSize: 10.5, color: C.accent, fontWeight: 700, letterSpacing: '0.05em' }}>COACH PORTAL</div>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 18, flex: 1 }}>
            <button
              type="button"
              onClick={() => setTab('dashboard')}
              className="msg-sidebar-item"
              style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                padding: '11px 12px', borderRadius: 12, border: 'none', cursor: 'pointer',
                background: tab === 'dashboard' ? `${C.accent}1A` : 'transparent',
                color: tab === 'dashboard' ? C.accent : C.text,
                fontFamily: fb, fontWeight: tab === 'dashboard' ? 700 : 500, fontSize: 13.5, textAlign: 'left',
              }}
            >
              <BarChartIcon size={18} color={tab === 'dashboard' ? C.accent : C.muted} />
              <span>Dashboard</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('members')}
              className="msg-sidebar-item"
              style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                padding: '11px 12px', borderRadius: 12, border: 'none', cursor: 'pointer',
                background: tab === 'members' ? `${C.accent}1A` : 'transparent',
                color: tab === 'members' ? C.accent : C.text,
                fontFamily: fb, fontWeight: tab === 'members' ? 700 : 500, fontSize: 13.5, textAlign: 'left',
              }}
            >
              <UsersIcon size={18} color={tab === 'members' ? C.accent : C.muted} />
              <span>My Squad ({members.length})</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="msg-sidebar-item"
            style={{
              width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              padding: '10px 12px', borderRadius: 12, border: `1px solid ${C.border}`,
              background: C.s2, color: C.red, fontFamily: fb, fontWeight: 700, fontSize: 13, cursor: 'pointer',
            }}
          >
            <LogoutIcon size={15} color={C.red} /> Sign Out
          </button>
        </aside>
      )}

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', height: '100dvh', overflow: 'hidden' }}>
      {/* Offline Banner */}
      {!isOnline && (
        <div style={{
          background: C.orange, color: '#111', fontSize: 11, fontFamily: fb,
          fontWeight: 700, padding: '4px 12px', textAlign: 'center', letterSpacing: '0.04em',
        }}>
          OFFLINE MODE — SHOWING LOCALLY CACHED DATA
        </div>
      )}

      {/* Header (mobile only) */}
      {!isDesktop && (
      <div style={{
        padding: 'calc(env(safe-area-inset-top, 0px) + 12px) 20px 12px',
        borderBottom: `1px solid ${C.border}`, flexShrink: 0,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        background: C.s1,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <UserAvatar user={user} size={38} fontSize={15} />
          <div>
            <div style={{ fontFamily: fb, fontSize: 16, fontWeight: 800, color: C.text, lineHeight: 1.2 }}>
              {user.name || 'Trainer'}
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
              Coach Roster · {gymId}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <div style={{
            background: C.accent + '18', border: `1px solid ${C.accent}33`,
            borderRadius: 8, padding: '3px 9px', fontSize: 10, color: C.accent,
            fontFamily: fb, fontWeight: 700, letterSpacing: '0.06em',
          }}>
            TRAINER
          </div>
          <button onClick={onLogout} title="Sign Out" style={{
            background: C.s2, border: `1px solid ${C.border}`, borderRadius: '50%',
            width: 32, height: 32, cursor: 'pointer', color: C.sub, fontSize: 14,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <LogoutIcon size={14} color={C.sub} />
          </button>
        </div>
      </div>
      )}

      {/* Main Content Area */}
      <div className="msg-scroll" style={{ flex: 1, overflowY: 'auto', padding: isDesktop ? '24px 32px' : 0 }}>
        <div style={{ maxWidth: isDesktop ? 1200 : undefined, margin: isDesktop ? '0 auto' : undefined, width: '100%' }}>
        {error ? (
          <div style={{ textAlign: 'center', padding: '60px 24px' }}>
            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><AnimatedWarning size={40} /></div>
            <div style={{ fontFamily: fb, fontSize: 18, fontWeight: 800, color: C.text, marginBottom: 8 }}>
              Connection Error
            </div>
            <div style={{ color: C.sub, fontSize: 13, marginBottom: 20 }}>{error}</div>
            <button onClick={fetchAssignedMembers} style={{ background: C.accent, color: '#111', border: 'none', borderRadius: 12, padding: '12px 24px', fontFamily: fn, fontWeight: 800, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 }}><RefreshIcon size={14} color="#111" /> Retry Loading</button>
          </div>
        ) : loading ? (
          <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Skeleton height={100} borderRadius={16} />
            <Skeleton height={140} borderRadius={16} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {[1, 2, 3, 4].map(i => <Skeleton key={i} height={70} borderRadius={14} stagger={i} />)}
            </div>
          </div>
        ) : (
          <div key={tab} className="msg-apple-tab-pane">
            {tab === 'dashboard' ? (
              /* ── 1. DASHBOARD OVERVIEW ── */
              <div style={{ padding: '20px 20px 40px' }}>
            {/* Quick Metrics Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10, marginBottom: 20 }}>
              <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '14px' }}>
                <div style={{ fontSize: 11, color: C.muted, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase' }}>Assigned Members</div>
                <div style={{ fontSize: 28, fontFamily: fb, fontWeight: 800, color: C.text, marginTop: 4 }}>{metrics.total}</div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>In your coaching squad</div>
              </div>

              <div onClick={() => { setMemberFilter('needs_attention'); setTab('members'); }} style={{ background: (metrics.needsAttention + metrics.inactive) > 0 ? C.orange + '12' : C.s1, border: `1px solid ${(metrics.needsAttention + metrics.inactive) > 0 ? C.orange + '44' : C.border}`, borderRadius: 16, padding: '14px', cursor: 'pointer' }}>
                <div style={{ fontSize: 11, color: (metrics.needsAttention + metrics.inactive) > 0 ? C.orange : C.muted, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase' }}>Needs Follow-up</div>
                <div style={{ fontSize: 28, fontFamily: fb, fontWeight: 800, color: (metrics.needsAttention + metrics.inactive) > 0 ? C.orange : C.text, marginTop: 4 }}>
                  {metrics.needsAttention + metrics.inactive}
                </div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>Inactive 4+ days →</div>
              </div>

              <div onClick={() => { setMemberFilter('active'); setTab('members'); }} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '14px', cursor: 'pointer' }}>
                <div style={{ fontSize: 11, color: C.green, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase' }}>Active Recently</div>
                <div style={{ fontSize: 28, fontFamily: fb, fontWeight: 800, color: C.green, marginTop: 4 }}>{metrics.active}</div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>Active in last 3d</div>
              </div>

              <div onClick={() => { setMemberFilter('expiring'); setTab('members'); }} style={{ background: metrics.expiring > 0 ? C.blue + '12' : C.s1, border: `1px solid ${metrics.expiring > 0 ? C.blue + '44' : C.border}`, borderRadius: 16, padding: '14px', cursor: 'pointer' }}>
                <div style={{ fontSize: 11, color: C.blue, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase' }}>Renewals Due</div>
                <div style={{ fontSize: 28, fontFamily: fb, fontWeight: 800, color: C.blue, marginTop: 4 }}>{metrics.expiring}</div>
                <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>Plan expiring ≤ 7d</div>
              </div>
            </div>

            {/* Today's Follow-ups */}
            <div style={{ marginBottom: 24 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div style={{ fontFamily: fb, fontSize: 16, fontWeight: 800, color: C.text }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><ZapIcon size={15} color="#f59e0b" />Today's Follow-ups</span>
                </div>
                <span style={{ fontSize: 12, color: C.sub }}>{metrics.followUps.length} pending</span>
              </div>

              {metrics.followUps.length === 0 ? (
                <div style={{
                  background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16,
                  padding: '24px 20px', textAlign: 'center',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><AnimatedCelebration size={36} /></div>
                  <div style={{ fontFamily: fb, fontSize: 14, fontWeight: 700, color: C.text }}>All members active!</div>
                  <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>Everyone in your squad has engaged recently.</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {metrics.followUps.slice(0, 4).map(m => {
                    const status = m._status;
                    return (
                      <div key={m.id} onClick={() => setSelectedMember(m)} style={{
                        background: C.s1, border: `1px solid ${C.border}`, borderRadius: 14,
                        padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer',
                      }}>
                        <UserAvatar user={m} size={40} fontSize={14} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 14, fontFamily: fb, fontWeight: 700, color: C.text }}>{m.name || 'Member'}</div>
                          <div style={{ fontSize: 11, color: status.color, marginTop: 2 }}>{m._reason} · {m._daysSince}</div>
                        </div>
                        <div style={{
                          background: status.badgeBg, color: status.color,
                          borderRadius: 8, padding: '4px 8px', fontSize: 10, fontFamily: fb, fontWeight: 800, whiteSpace: 'nowrap',
                        }}>
                          {status.label}
                        </div>
                      </div>
                    );
                  })}
                  {metrics.followUps.length > 4 && (
                    <button onClick={() => { setMemberFilter('needs_attention'); setTab('members'); }} style={{
                      background: 'none', border: 'none', color: C.accent, fontFamily: fn, fontWeight: 700,
                      fontSize: 12, padding: '6px 0', cursor: 'pointer', textAlign: 'center',
                    }}>
                      View all {metrics.followUps.length} follow-ups →
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Link a Member by Code */}
            <Card style={{ padding: '16px', background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16 }}>
              <Lbl text="Add Member via Code" style={{ marginBottom: 6 }} />
              <div style={{ fontSize: 12, color: C.sub, marginBottom: 12, lineHeight: 1.4 }}>
                Ask the member for their 6-character Trainer Link Code from their MSG Profile screen.
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  value={linkCode}
                  onChange={e => {
                    setLinkCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                    setLinkMessage(null);
                  }}
                  placeholder="e.g. ABCDEF"
                  maxLength={6}
                  style={{
                    flex: 1, boxSizing: 'border-box', background: C.s2, border: `1px solid ${C.border}`,
                    borderRadius: 12, padding: '12px 14px', color: C.text, fontSize: 15, fontFamily: fb,
                    fontWeight: 800, outline: 'none', letterSpacing: '0.12em',
                  }}
                />
                <button
                  disabled={linkLoading || linkCode.length !== 6}
                  onClick={handleLinkMember}
                  style={{
                    background: linkCode.length === 6 ? C.accent : C.s3,
                    color: linkCode.length === 6 ? '#111' : C.muted,
                    border: 'none', borderRadius: 12, padding: '0 18px',
                    fontFamily: fn, fontWeight: 800, fontSize: 13,
                    cursor: linkCode.length === 6 ? 'pointer' : 'default', transition: 'all 0.2s',
                  }}
                >
                  {linkLoading ? <Spinner size={14} /> : 'Link'}
                </button>
              </div>
              {linkMessage && (
                <div style={{
                  fontSize: 12, marginTop: 10, fontFamily: fn, fontWeight: 600,
                  color: linkMessage.type === 'success' ? C.green : C.red,
                }}>
                  {linkMessage.text}
                </div>
              )}
            </Card>
          </div>
        ) : tab === 'members' ? (
          /* ── 2. MEMBER ROSTER & SEARCH ── */
          <div style={{ padding: '16px 20px 40px' }}>
            {/* Search Input */}
            <div style={{ marginBottom: 14 }}>
              <input
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search member name or email..."
                style={{
                  width: '100%', boxSizing: 'border-box', background: C.s1,
                  border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                  color: C.text, fontSize: 13, fontFamily: fn, outline: 'none',
                }}
              />
            </div>

            {/* Filter Chips */}
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 14 }} className="msg-scroll">
              {[
                { id: 'all', label: `All (${metrics.total})` },
                { id: 'active', label: `Active (${metrics.active})` },
                { id: 'needs_attention', label: `Needs Follow-up (${metrics.needsAttention})` },
                { id: 'inactive', label: `Inactive (${metrics.inactive})` },
                { id: 'expiring', label: `Renewals Due (${metrics.expiring})` },
              ].map(f => (
                <button
                  key={f.id}
                  onClick={() => setMemberFilter(f.id)}
                  style={{
                    padding: '6px 12px', borderRadius: 20, whiteSpace: 'nowrap',
                    background: memberFilter === f.id ? C.accent : C.s1,
                    color: memberFilter === f.id ? '#111' : C.sub,
                    border: `1px solid ${memberFilter === f.id ? C.accent : C.border}`,
                    fontFamily: fn, fontWeight: 700, fontSize: 11, cursor: 'pointer',
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {/* Member List */}
            {filteredMembers.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '60px 20px', color: C.muted }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><SearchIcon size={32} color={C.muted} /></div>
                <div style={{ fontFamily: fb, fontSize: 14, fontWeight: 700, color: C.text }}>No members match</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>Try clearing search filters or enter a code to link a member.</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {filteredMembers.map(m => {
                  const lastActive = m.lastActiveAt?.toDate?.() || (m.lastActiveAt ? new Date(m.lastActiveAt) : null);
                  const daysAgo = lastActive ? Math.floor((Date.now() - lastActive.getTime()) / (24 * 60 * 60 * 1000)) : null;
                  const pill = daysAgo === null
                    ? { label: 'Never', sub: 'No check-in', color: C.red, bg: C.red + '20' }
                    : daysAgo <= 3
                    ? { label: 'Active', sub: daysAgo === 0 ? 'Today' : `${daysAgo}d ago`, color: C.green, bg: C.green + '20' }
                    : daysAgo < 7
                    ? { label: `${daysAgo}d away`, sub: 'Follow up', color: C.orange, bg: C.orange + '20' }
                    : { label: 'Inactive', sub: `${daysAgo}d ago`, color: C.red, bg: C.red + '20' };

                  return (
                    <Card
                      key={m.id}
                      onClick={() => setSelectedMember(m)}
                      style={{
                        padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12,
                        background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, cursor: 'pointer',
                      }}
                    >
                      <UserAvatar user={m} size={44} fontSize={16} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{
                            fontFamily: fb, fontSize: 15, fontWeight: 800, color: C.text,
                            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                          }}>
                            {m.name || 'Unnamed Member'}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>
                          {m.membershipPlanName || m.email || 'No email'} · {daysAgo === null ? 'Never active' : daysAgo === 0 ? 'Active today' : `${daysAgo}d ago`}
                        </div>
                      </div>

                      {/* Recency Status Pill */}
                      <div style={{
                        display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2, flexShrink: 0,
                      }}>
                        <div style={{
                          background: pill.bg, color: pill.color,
                          borderRadius: 8, padding: '3px 8px', fontSize: 11, fontFamily: fb, fontWeight: 800, whiteSpace: 'nowrap',
                        }}>
                          {pill.label}
                        </div>
                        <div style={{ fontSize: 9, color: pill.color, fontWeight: 700 }}>
                          {pill.sub}
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
        </div>
      )}
      </div>
      </div>

      {/* Bottom Navigation (mobile only) */}
      {!isDesktop && (
      <div style={{
        display: 'flex', borderTop: `1px solid ${C.border}`, background: C.s1,
        paddingBottom: 'max(14px, calc(env(safe-area-inset-bottom, 0px) + 8px))', flexShrink: 0,
      }}>
        <button
          onClick={() => setTab('dashboard')}
          style={{
            flex: 1, background: 'none', border: 'none', cursor: 'pointer',
            padding: '10px 0', color: tab === 'dashboard' ? C.accent : C.muted,
            fontFamily: fb, fontWeight: 700, fontSize: 11,
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
          }}
        >
          <BarChartIcon size={20} color={C.accent} />
          Overview
        </button>

        <button
          onClick={() => setTab('members')}
          style={{
            flex: 1, background: 'none', border: 'none', cursor: 'pointer',
            padding: '10px 0', color: tab === 'members' ? C.accent : C.muted,
            fontFamily: fb, fontWeight: 700, fontSize: 11,
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3,
          }}
        >
          <UsersIcon size={20} color={C.accent} />
          Squad ({members.length})
        </button>
      </div>
      )}
      </div>

      {/* Member Detail Sheet modal */}
      {selectedMember && (
        <MemberDetailSheet
          member={selectedMember}
          gymId={gymId}
          onClose={() => setSelectedMember(null)}
        />
      )}
    </div>
  );
}
