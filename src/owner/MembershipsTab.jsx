import { useState, useEffect } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import { NotesIcon, UsersIcon } from '../components/visuals/index.js';
import { Card, Lbl, Skeleton } from '../shared/primitives.jsx';
import { getFBFirestore, getAuthToken, serverTimestamp } from '../shared/firebase.js';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

// ─── Membership Plans Sub-Tab ─────────────────────────────────────────────────
function PlansView({ gymId }) {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editPlan, setEditPlan] = useState(null);
  const [delConfirm, setDelConfirm] = useState(null);

  useEffect(() => { if (gymId) loadPlans(); }, [gymId]);

  async function loadPlans() {
    setLoading(true);
    try {
      const db = await getFBFirestore();
      const snap = await db.collection(`gyms/${gymId}/membership_plans`).orderBy('createdAt', 'desc').get();
      setPlans(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) { console.warn(e); }
    setLoading(false);
  }

  async function deletePlan(id) {
    try {
      const db = await getFBFirestore();
      await db.doc(`gyms/${gymId}/membership_plans/${id}`).delete();
      setPlans(p => p.filter(x => x.id !== id));
    } catch (e) { console.warn(e); }
    setDelConfirm(null);
  }

  if (showForm || editPlan) {
    return (
      <PlanForm
        gymId={gymId}
        initial={editPlan}
        onSave={(plan) => {
          setPlans(prev => {
            const i = prev.findIndex(p => p.id === plan.id);
            if (i >= 0) { const arr = [...prev]; arr[i] = plan; return arr; }
            return [plan, ...prev];
          });
          setShowForm(false); setEditPlan(null);
        }}
        onClose={() => { setShowForm(false); setEditPlan(null); }}
      />
    );
  }

  return (
    <div style={{ padding: '0 20px', paddingBottom: 40 }} className="msg-anim-fadein">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div style={{ fontFamily: fb, fontSize: 16, fontWeight: 700, color: C.text }}>Membership Plans</div>
        <button onClick={() => setShowForm(true)} style={{
          background: C.accent, border: 'none', borderRadius: 12,
          padding: '10px 16px', color: '#111', fontFamily: fb, fontWeight: 700,
          fontSize: 13, cursor: 'pointer', boxShadow: C.accentShadow, display: 'flex', alignItems: 'center', gap: 6, transition: 'all 0.2s ease'
        }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          New Plan
        </button>
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[1, 2, 3].map(i => <Skeleton key={i} height={160} borderRadius={16} stagger={i} />)}
        </div>
      ) : plans.length === 0 ? (
        <div style={{ background: C.s1, border: `1px dashed ${C.border}`, borderRadius: 20, padding: '40px 20px', textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}><NotesIcon size={40} color={C.muted} /></div>
          <div style={{ fontFamily: fb, fontSize: 16, color: C.text, marginBottom: 8 }}>No Plans Created</div>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fn, marginBottom: 24, maxWidth: 240, margin: '0 auto 24px', lineHeight: 1.5 }}>Create membership plans for your members to subscribe to.</div>
          <button onClick={() => setShowForm(true)} style={{
            background: C.bg, border: `1px solid ${C.border}`, borderRadius: 14,
            padding: '12px 24px', color: C.text, fontFamily: fb, fontWeight: 700,
            fontSize: 14, cursor: 'pointer', transition: 'all 0.2s ease'
          }}>Create First Plan</button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {plans.map(plan => (
            <div key={plan.id} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
                <div>
                  <div style={{ fontFamily: fb, fontSize: 18, fontWeight: 700, color: C.text }}>{plan.name}</div>
                  <div style={{ fontSize: 13, color: C.sub, fontFamily: fn, marginTop: 4 }}>{plan.durationDays} day{plan.durationDays !== 1 ? 's' : ''}</div>
                </div>
                <div style={{ fontFamily: fb, fontSize: 24, fontWeight: 800, color: C.accent }}>₹{plan.price?.toLocaleString?.()}</div>
              </div>
              {plan.description && (
                <div style={{ fontSize: 13, color: C.text, fontFamily: fn, marginBottom: 16, lineHeight: 1.5, opacity: 0.8 }}>{plan.description}</div>
              )}
              {plan.features?.length > 0 && (
                <div style={{ marginBottom: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {plan.features.filter(Boolean).map((f, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.green} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                      <span style={{ fontSize: 13, color: C.sub, fontFamily: fn }}>{f}</span>
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: 'flex', gap: 12 }}>
                <button onClick={() => setEditPlan(plan)} style={{ flex: 1, padding: '12px', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, color: C.text, fontFamily: fb, fontWeight: 600, fontSize: 13, cursor: 'pointer', transition: 'all 0.2s ease' }}>Edit Plan</button>
                <button onClick={() => setDelConfirm(plan.id)} style={{ flex: 1, padding: '12px', background: C.red + '10', border: `1px solid ${C.red}33`, borderRadius: 12, color: C.red, fontFamily: fb, fontWeight: 600, fontSize: 13, cursor: 'pointer', transition: 'all 0.2s ease' }}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {delConfirm && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 500, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, animation: 'msg-fadein 0.2s ease-out' }}>
          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 24, padding: '24px', width: '100%', maxWidth: 320, boxShadow: '0 24px 48px rgba(0,0,0,0.4)' }}>
            <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 800, color: C.text, marginBottom: 12 }}>Delete Plan?</div>
            <div style={{ fontSize: 14, color: C.sub, fontFamily: fn, marginBottom: 24, lineHeight: 1.5 }}>Existing members on this plan will not be affected, but new purchases will be disabled.</div>
            <div style={{ display: 'flex', gap: 12 }}>
              <button onClick={() => setDelConfirm(null)} style={{ flex: 1, padding: '14px', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 14, color: C.text, fontFamily: fb, fontWeight: 600, fontSize: 14, cursor: 'pointer' }}>Cancel</button>
              <button onClick={() => deletePlan(delConfirm)} style={{ flex: 1, padding: '14px', background: C.red, border: 'none', borderRadius: 14, color: '#fff', fontFamily: fb, fontWeight: 600, fontSize: 14, cursor: 'pointer', boxShadow: '0 4px 12px rgba(248, 113, 113, 0.3)' }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Plan Form ────────────────────────────────────────────────────────────────
const DURATION_PRESETS = [
  { label: '1 Month', days: 30 }, { label: '3 Months', days: 90 },
  { label: '6 Months', days: 180 }, { label: '1 Year', days: 365 },
];

function PlanForm({ gymId, initial, onSave, onClose }) {
  const [form, setForm] = useState({
    name: initial?.name || '',
    description: initial?.description || '',
    price: initial?.price?.toString() || '',
    durationDays: initial?.durationDays || 30,
    features: initial?.features || ['', '', ''],
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const sp = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const handleSave = async () => {
    if (!form.name.trim()) { setError('Plan name is required'); return; }
    if (!form.price || isNaN(parseFloat(form.price))) { setError('Valid price required'); return; }
    setSaving(true);
    try {
      const db = await getFBFirestore();
      const isEdit = !!initial?.id;
      const ref = isEdit
        ? db.doc(`gyms/${gymId}/membership_plans/${initial.id}`)
        : db.collection(`gyms/${gymId}/membership_plans`).doc();
      const data = {
        name: form.name.trim(),
        description: form.description.trim(),
        price: parseFloat(form.price),
        durationDays: form.durationDays,
        features: form.features.filter(f => f.trim()),
        isActive: true,
        updatedAt: serverTimestamp(),
      };
      if (!isEdit) data.createdAt = serverTimestamp();
      await ref.set(data, { merge: true });
      onSave({ id: ref.id, ...data });
    } catch (e) { setError(e.message); }
    setSaving(false);
  };

  return (
    <div style={{ paddingBottom: 40 }} className="msg-anim-fadein">
      <div style={{ padding: '0 20px', display: 'flex', alignItems: 'center', gap: 16, marginBottom: 24 }}>
        <button onClick={onClose} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 12, width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: C.text, transition: 'all 0.2s ease' }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 700, color: C.text }}>{initial ? 'Edit Plan' : 'New Plan'}</div>
      </div>
      <div style={{ padding: '0 20px' }}>
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 20, padding: '24px 20px', marginBottom: 24 }}>
          {[
            { l: 'Plan Name', k: 'name', p: 'e.g. Monthly Gold' },
            { l: 'Price (₹)', k: 'price', p: 'e.g. 1500', t: 'number' },
          ].map(({ l, k, p, t }) => (
            <div key={k} style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>{l}</div>
              <input value={form[k]} onChange={e => sp(k, e.target.value)} placeholder={p} type={t || 'text'}
                style={{ width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px', color: C.text, fontSize: 15, fontFamily: fn, outline: 'none', transition: 'border-color 0.2s ease' }}
                onFocus={e => e.target.style.borderColor = C.accent}
                onBlur={e => e.target.style.borderColor = C.border}
              />
            </div>
          ))}

          {/* Duration */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>Duration</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {DURATION_PRESETS.map(d => (
                <button key={d.days} onClick={() => sp('durationDays', d.days)} style={{
                  padding: '10px 16px', borderRadius: 12,
                  background: form.durationDays === d.days ? C.accent + '15' : C.bg,
                  border: `1px solid ${form.durationDays === d.days ? C.accent : C.border}`,
                  color: form.durationDays === d.days ? C.accent : C.text,
                  fontSize: 13, fontFamily: fb, fontWeight: 600, cursor: 'pointer', transition: 'all 0.2s ease'
                }}>{d.label}</button>
              ))}
            </div>
          </div>

          {/* Description */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>Description <span style={{ textTransform: 'none', color: C.muted, fontWeight: 500 }}>(Optional)</span></div>
            <textarea value={form.description} onChange={e => sp('description', e.target.value)}
              placeholder="What's included, special terms..." rows={3}
              style={{ width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px', color: C.text, fontSize: 15, fontFamily: fn, outline: 'none', resize: 'vertical', transition: 'border-color 0.2s ease' }}
              onFocus={e => e.target.style.borderColor = C.accent}
              onBlur={e => e.target.style.borderColor = C.border}
            />
          </div>

          {/* Features */}
          <div>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>Features <span style={{ textTransform: 'none', color: C.muted, fontWeight: 500 }}>(Optional)</span></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {form.features.map((feat, i) => (
                <div key={i} style={{ position: 'relative' }}>
                  <div style={{ position: 'absolute', left: 16, top: 16 }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.green} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
                  </div>
                  <input value={feat} onChange={e => {
                    const arr = [...form.features]; arr[i] = e.target.value; sp('features', arr);
                  }} placeholder={`Feature ${i + 1}, e.g. Locker access`}
                    style={{ display: 'block', width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px 14px 44px', color: C.text, fontSize: 15, fontFamily: fn, outline: 'none', transition: 'border-color 0.2s ease' }}
                    onFocus={e => e.target.style.borderColor = C.accent}
                    onBlur={e => e.target.style.borderColor = C.border}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        {error && <div style={{ background: C.red + '15', border: `1px solid ${C.red}33`, borderRadius: 12, padding: '16px', marginBottom: 20, fontSize: 14, color: C.red, fontFamily: fn, display: 'flex', alignItems: 'center', gap: 12 }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>
          {error}
        </div>}

        <button onClick={handleSave} disabled={saving} style={{ width: '100%', padding: '16px', background: C.text, border: 'none', borderRadius: 16, color: C.bg, fontFamily: fb, fontWeight: 700, fontSize: 16, cursor: 'pointer', transition: 'all 0.2s ease' }}>
          {saving ? 'Saving…' : initial ? 'Save Changes' : 'Create Plan'}
        </button>
      </div>
    </div>
  );
}

// ─── Members Membership View ──────────────────────────────────────────────────
const STATUS_FILTER = ['All', 'Pending', 'Live', 'Expiring Soon', 'Expired', 'No Plan'];

function MembersView({ gymId, initialFilter }) {
  const [members, setMembers] = useState([]);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState(initialFilter || 'All');
  const [assignModal, setAssignModal] = useState(null); // member obj
  const [remindStatus, setRemindStatus] = useState({}); // { [uid]: { busy, text, tone } }

  const handleSendReminder = async (m, status) => {
    if (!m?.uid || m.uid.startsWith('imported_')) return;
    setRemindStatus(prev => ({ ...prev, [m.uid]: { busy: true, text: '', tone: C.sub } }));
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Sign in again');
      const r = await fetch(`${API_URL}/api/notifications/membership-reminder`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          gymId,
          memberUid: m.uid,
          type: status === 'expired' ? 'expired' : 'reminder',
          planName: m.membershipPlanName || 'membership',
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Failed');
      setRemindStatus(prev => ({
        ...prev,
        [m.uid]: data.deviceCount === 0
          ? { busy: false, text: 'No push device registered', tone: C.orange }
          : { busy: false, text: 'Sent!', tone: C.green },
      }));
    } catch (e) {
      setRemindStatus(prev => ({ ...prev, [m.uid]: { busy: false, text: e?.message || 'Failed', tone: C.red } }));
    }
  };

  useEffect(() => {
    if (initialFilter) setFilter(initialFilter);
  }, [initialFilter]);

  useEffect(() => { if (gymId) load(); }, [gymId]);

  async function load() {
    setLoading(true);
    try {
      const db = await getFBFirestore();
      const [memberSnap, planSnap] = await Promise.all([
        db.collection('members').where('gymId', '==', gymId).orderBy('joinedAt', 'desc').get(),
        db.collection(`gyms/${gymId}/membership_plans`).get(),
      ]);
      setMembers(memberSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      setPlans(planSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) { console.warn(e); }
    setLoading(false);
  }

  const handleConfirmPendingPaid = async (m) => {
    setRemindStatus(prev => ({ ...prev, [m.uid]: { busy: true, text: '', tone: C.sub } }));
    try {
      const db = await getFBFirestore();
      const plan = planMap[m.membershipPlanId];
      const amount = Number(plan?.price || m.membershipPlanPrice || 0);
      const days = Number(plan?.durationDays) || 30;
      const nowMs = Date.now();
      const existingEnd = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : (m.membershipEndDate ? new Date(m.membershipEndDate) : null);
      const newEnd = (existingEnd && existingEnd.getTime() > nowMs) ? existingEnd : new Date(nowMs + days * 86400000);
      const today = new Date().toISOString().split('T')[0];

      await db.doc(`members/${m.id}`).update({
        membershipStatus: 'active',
        membershipEndDate: newEnd,
        updatedAt: serverTimestamp(),
      });
      if (amount > 0) {
        await db.collection(`gyms/${gymId}/payments`).add({
          gymId,
          memberUid: m.uid,
          memberName: m.name || 'Member',
          planId: m.membershipPlanId || '',
          planName: m.membershipPlanName || plan?.name || 'Membership',
          amount,
          method: 'QR / UPI',
          date: today,
          createdAt: serverTimestamp(),
        });
      }
      setMembers(prev => prev.map(x => x.id === m.id ? { ...x, membershipStatus: 'active', membershipEndDate: newEnd } : x));
      setRemindStatus(prev => ({ ...prev, [m.uid]: { busy: false, text: 'Confirmed & activated!', tone: C.green } }));
      if (m.uid && !m.uid.startsWith('walkin_') && !m.uid.startsWith('imported_')) {
        getAuthToken().then(token => {
          if (!token) return;
          fetch(`${API_URL}/api/notifications/membership-reminder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ gymId, memberUid: m.uid, type: 'assigned', planName: m.membershipPlanName || plan?.name || 'Membership' }),
          }).catch(() => {});
        }).catch(() => {});
      }
    } catch (e) {
      setRemindStatus(prev => ({ ...prev, [m.uid]: { busy: false, text: e?.message || 'Confirm failed', tone: C.red } }));
    }
  };

  function getMembershipStatus(m) {
    if (m.membershipStatus === 'pending_payment') return 'pending';
    if (!m.membershipEndDate) return 'no-plan';
    const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : new Date(m.membershipEndDate);
    const now = new Date();
    const daysLeft = Math.ceil((end - now) / 86400000);
    if (daysLeft < 0) return 'expired';
    if (daysLeft <= 7) return 'expiring';
    return 'live';
  }

  function getDaysLeft(m) {
    if (!m.membershipEndDate) return null;
    const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : new Date(m.membershipEndDate);
    return Math.ceil((end - new Date()) / 86400000);
  }

  const STATUS_CFG = {
    'pending': { label: 'PENDING', color: C.blue },
    'live': { label: 'LIVE', color: C.green },
    'expiring': { label: 'EXPIRING', color: C.orange },
    'expired': { label: 'EXPIRED', color: C.red },
    'no-plan': { label: 'NO PLAN', color: C.muted },
  };

  const filtered = members.filter(m => {
    const s = getMembershipStatus(m);
    if (filter === 'All') return true;
    if (filter === 'Pending') return s === 'pending';
    if (filter === 'Live') return s === 'live';
    if (filter === 'Expiring Soon') return s === 'expiring';
    if (filter === 'Expired') return s === 'expired';
    if (filter === 'No Plan') return s === 'no-plan';
    return true;
  });

  const planMap = Object.fromEntries(plans.map(p => [p.id, p]));

  return (
    <div style={{ padding: '0 20px', paddingBottom: 40 }} className="msg-anim-fadein">
      {/* Filter tabs */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, overflowX: 'auto', paddingBottom: 4, margin: '0 -4px' }} className="msg-scroll">
        {STATUS_FILTER.map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{
            padding: '8px 16px', borderRadius: 20, whiteSpace: 'nowrap', flexShrink: 0,
            background: filter === f ? C.accent : C.s1,
            border: `1px solid ${filter === f ? C.accent : C.border}`,
            color: filter === f ? '#111' : C.sub,
            fontSize: 13, fontFamily: fb, fontWeight: 600, cursor: 'pointer', transition: 'all 0.2s ease', margin: '0 4px'
          }}>{f}</button>
        ))}
      </div>

      {loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[1, 2, 3, 4].map(i => <Skeleton key={i} height={120} borderRadius={16} stagger={i} />)}
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ background: C.s1, border: `1px dashed ${C.border}`, borderRadius: 20, padding: '40px 20px', textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><UsersIcon size={32} color={C.muted} /></div>
          <div style={{ fontFamily: fb, fontSize: 16, color: C.text, marginBottom: 4 }}>No Members Found</div>
          <div style={{ color: C.sub, fontSize: 13, fontFamily: fn }}>No members match the selected filter.</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {filtered.map(m => {
            const status = getMembershipStatus(m);
            const cfg = STATUS_CFG[status];
            const daysLeft = getDaysLeft(m);
            const planName = planMap[m.membershipPlanId]?.name || m.membershipPlanName || null;
            return (
              <div key={m.id} style={{ padding: '16px', background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                  <div style={{
                    width: 48, height: 48, borderRadius: '50%', flexShrink: 0,
                    background: C.bg, border: `1px solid ${C.border}`,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontFamily: fb, fontSize: 18, color: C.text,
                  }}>{(m.name || '?').charAt(0).toUpperCase()}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 2 }}>
                      <div style={{ fontSize: 16, fontFamily: fb, fontWeight: 600, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name || 'Member'}</div>
                      <div style={{
                        padding: '4px 8px', borderRadius: 8, fontSize: 10, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
                        background: cfg.color + '15', color: cfg.color, border: `1px solid ${cfg.color}33`,
                      }}>{cfg.label}</div>
                    </div>
                    <div style={{ fontSize: 13, color: C.sub, fontFamily: fn }}>
                      {planName ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><NotesIcon size={12} color={C.sub} />{planName}</span> : 'No active plan'}
                      {daysLeft !== null && (
                        <span style={{ color: cfg.color, marginLeft: 8, fontWeight: 600, fontFamily: fb }}>
                          {daysLeft < 0 ? `• Expired ${Math.abs(daysLeft)}d ago` : daysLeft === 0 ? '• Expires today' : `• ${daysLeft}d left`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div style={{ height: 1, background: C.border, margin: '0 -16px 12px' }}></div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {status === 'pending' ? (
                    <button
                      disabled={remindStatus[m.uid]?.busy}
                      onClick={() => handleConfirmPendingPaid(m)}
                      style={{
                        flex: 1, fontSize: 13, color: '#111', background: C.green, border: 'none',
                        borderRadius: 12, padding: '12px', cursor: remindStatus[m.uid]?.busy ? 'wait' : 'pointer',
                        fontFamily: fb, fontWeight: 800,
                      }}
                    >
                      {remindStatus[m.uid]?.busy ? 'Confirming…' : 'Confirm Paid & Activate'}
                    </button>
                  ) : (
                    <button onClick={() => setAssignModal(m)} style={{
                      flex: 1, fontSize: 14, color: C.text, background: C.bg, border: `1px solid ${C.border}`,
                      borderRadius: 12, padding: '12px', cursor: 'pointer', fontFamily: fb, fontWeight: 600, transition: 'all 0.2s ease',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8
                    }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="23" y1="11" x2="17" y2="11"></line></svg>
                      Assign Plan
                    </button>
                  )}
                  {(status === 'expiring' || status === 'expired') && m.uid && !m.uid.startsWith('imported_') && !m.uid.startsWith('walkin_') && (
                    <button
                      disabled={remindStatus[m.uid]?.busy}
                      onClick={() => handleSendReminder(m, status)}
                      style={{
                        padding: '12px 14px', fontSize: 13, fontFamily: fb, fontWeight: 700,
                        background: cfg.color + '1A', border: `1px solid ${cfg.color}55`,
                        borderRadius: 12, color: cfg.color, cursor: remindStatus[m.uid]?.busy ? 'wait' : 'pointer',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {remindStatus[m.uid]?.busy ? 'Sending…' : 'Remind'}
                    </button>
                  )}
                  {(status === 'pending' || status === 'expiring' || status === 'expired') && (() => {
                    const digits = String(m.phone || '').replace(/\D/g, '');
                    if (digits.length < 10) return null;
                    const waPhone = digits.length === 10 ? `91${digits}` : digits;
                    const amt = Number(m.membershipPlanPrice || planMap[m.membershipPlanId]?.price || 0);
                    const waMsg = encodeURIComponent(
                      `Hi ${m.name || 'there'}, update regarding your ${planName || 'membership'} (₹${amt.toLocaleString('en-IN')}).`
                    );
                    return (
                      <>
                        <a href={`tel:${digits}`} style={{ padding: '12px 12px', borderRadius: 12, background: C.green + '20', border: `1px solid ${C.green}44`, color: C.green, fontSize: 12, fontFamily: fb, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>Call</a>
                        <a href={`https://wa.me/${waPhone}?text=${waMsg}`} target="_blank" rel="noopener noreferrer" style={{ padding: '12px 12px', borderRadius: 12, background: '#25D36622', border: '1px solid #25D36655', color: '#25D366', fontSize: 12, fontFamily: fb, fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>WA</a>
                      </>
                    );
                  })()}
                </div>
                {remindStatus[m.uid]?.text && (
                  <div style={{ marginTop: 8, fontSize: 11, fontFamily: fn, fontWeight: 600, color: remindStatus[m.uid].tone, textAlign: 'right' }}>
                    {remindStatus[m.uid].text}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {assignModal && (
        <AssignPlanModal
          gymId={gymId}
          member={assignModal}
          plans={plans}
          onSave={(updatedMember) => {
            setMembers(prev => prev.map(m => m.id === updatedMember.id ? updatedMember : m));
            setAssignModal(null);
          }}
          onClose={() => setAssignModal(null)}
        />
      )}
    </div>
  );
}

// ─── Assign Plan Modal ────────────────────────────────────────────────────────
function AssignPlanModal({ gymId, member, plans, onSave, onClose }) {
  const [selectedPlan, setSelectedPlan] = useState(member.membershipPlanId || '');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [recordPayment, setRecordPayment] = useState(true);
  const [payMethod, setPayMethod] = useState('Cash');
  const [saving, setSaving] = useState(false);

  const plan = plans.find(p => p.id === selectedPlan);
  const endDate = plan ? new Date(new Date(startDate).getTime() + plan.durationDays * 86400000) : null;

  const handleAssign = async () => {
    if (!selectedPlan || !plan) return;
    setSaving(true);
    try {
      const db = await getFBFirestore();
      const start = new Date(startDate);
      const end = new Date(start.getTime() + plan.durationDays * 86400000);
      const updates = {
        membershipPlanId: plan.id,
        membershipPlanName: plan.name,
        membershipStartDate: start,
        membershipEndDate: end,
        membershipStatus: 'active',
        updatedAt: serverTimestamp(),
      };
      await db.doc(`members/${gymId}_${member.uid}`).update(updates);
      if (recordPayment && Number(plan.price) > 0) {
        const today = new Date().toISOString().split('T')[0];
        await db.collection(`gyms/${gymId}/payments`).add({
          gymId,
          memberUid: member.uid,
          memberName: member.name || 'Member',
          planId: plan.id,
          planName: plan.name,
          amount: Number(plan.price),
          method: payMethod,
          date: today,
          createdAt: serverTimestamp(),
        });
      }
      if (member.uid && !member.uid.startsWith('imported_')) {
        // Fire-and-forget activation push notification
        getAuthToken().then(token => {
          if (!token) return;
          fetch(`${API_URL}/api/notifications/membership-reminder`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`,
            },
            body: JSON.stringify({
              gymId,
              memberUid: member.uid,
              type: 'assigned',
              planName: plan.name,
            }),
          }).catch(() => {});
        }).catch(() => {});
      }
      onSave({ ...member, ...updates, membershipEndDate: end });
    } catch (e) { console.warn(e); }
    setSaving(false);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 600, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'flex-end', animation: 'msg-fadein 0.2s ease-out' }}>
      <div style={{ background: C.s1, borderRadius: '32px 32px 0 0', width: '100%', padding: '32px 20px calc(env(safe-area-inset-bottom,0) + 24px)', borderTop: `1px solid ${C.border}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 }}>
          <div>
            <div style={{ fontFamily: fb, fontSize: 24, fontWeight: 800, color: C.text, marginBottom: 4 }}>Assign Plan</div>
            <div style={{ fontSize: 14, color: C.sub, fontFamily: fn }}>For: <strong style={{ color: C.text, fontFamily: fb }}>{member.name}</strong></div>
          </div>
          <button onClick={onClose} style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: '50%', width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: C.text }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>

        {plans.length === 0 ? (
          <div style={{ background: C.bg, border: `1px dashed ${C.border}`, borderRadius: 16, padding: '32px 20px', textAlign: 'center' }}>
            <div style={{ fontSize: 14, color: C.sub, fontFamily: fn, lineHeight: 1.5 }}>No plans created yet.<br/>Create plans in the Plans tab first.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div>
              <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>Select Plan</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 300, overflowY: 'auto' }} className="msg-scroll">
                {plans.map(p => (
                  <button key={p.id} onClick={() => setSelectedPlan(p.id)} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    width: '100%', padding: '16px', background: selectedPlan === p.id ? C.accent + '15' : C.bg,
                    border: `1px solid ${selectedPlan === p.id ? C.accent : C.border}`,
                    borderRadius: 16, cursor: 'pointer', transition: 'all 0.2s ease', textAlign: 'left'
                  }}>
                    <div>
                      <div style={{ fontSize: 16, fontFamily: fb, fontWeight: 600, color: selectedPlan === p.id ? C.accent : C.text, marginBottom: 4 }}>{p.name}</div>
                      <div style={{ fontSize: 13, color: C.sub, fontFamily: fn }}>{p.durationDays} days</div>
                    </div>
                    <div style={{ fontFamily: fb, fontSize: 18, fontWeight: 800, color: selectedPlan === p.id ? C.accent : C.text }}>₹{p.price?.toLocaleString?.()}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>Start Date</div>
              <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                style={{ width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 16, padding: '16px', color: C.text, fontSize: 15, fontFamily: fb, outline: 'none', transition: 'border-color 0.2s ease' }}
                onFocus={e => e.target.style.borderColor = C.accent}
                onBlur={e => e.target.style.borderColor = C.border}
              />
              {endDate && (
                <div style={{ fontSize: 13, color: C.sub, marginTop: 8, fontFamily: fn, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                  Ends: <strong style={{ color: C.text, fontFamily: fb }}>{endDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong>
                </div>
              )}
            </div>

            {plan && Number(plan.price) > 0 && (
              <div style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 16, padding: '14px 16px' }}>
                <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', gap: 10 }}>
                  <div>
                    <div style={{ fontSize: 14, fontFamily: fb, fontWeight: 700, color: C.text }}>Record Payment (₹{Number(plan.price).toLocaleString('en-IN')})</div>
                    <div style={{ fontSize: 11, fontFamily: fn, color: C.sub, marginTop: 2 }}>Adds this sale to Revenue Analytics</div>
                  </div>
                  <input type="checkbox" checked={recordPayment} onChange={e => setRecordPayment(e.target.checked)} style={{ width: 18, height: 18, accentColor: C.accent }} />
                </label>
                {recordPayment && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                    {['Cash', 'UPI', 'Card'].map(m => (
                      <button key={m} type="button" onClick={() => setPayMethod(m)} style={{
                        flex: 1, padding: '8px 6px', borderRadius: 10, cursor: 'pointer',
                        background: payMethod === m ? C.accent + '20' : C.s1,
                        border: `1px solid ${payMethod === m ? C.accent : C.border}`,
                        color: payMethod === m ? C.accent : C.sub,
                        fontSize: 12, fontFamily: fb, fontWeight: 700,
                      }}>{m}</button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button onClick={handleAssign} disabled={saving || !selectedPlan} style={{ width: '100%', padding: '16px', background: C.text, border: 'none', borderRadius: 16, color: C.bg, fontFamily: fb, fontWeight: 700, fontSize: 16, cursor: 'pointer', transition: 'all 0.2s ease', opacity: (!selectedPlan || saving) ? 0.5 : 1, marginTop: 12 }}>
              {saving ? 'Assigning…' : 'Assign & Activate'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main Memberships Tab ─────────────────────────────────────────────────────
export default function MembershipsTab({ gymId, onBack, initialFilter }) {
  const [subTab, setSubTab] = useState('members');
  const [activeFilter, setActiveFilter] = useState(initialFilter || 'All');

  useEffect(() => {
    if (initialFilter) {
      setActiveFilter(initialFilter);
      setSubTab('members');
    }
  }, [initialFilter]);

  // Quick stats
  const [stats, setStats] = useState(null);
  useEffect(() => {
    if (!gymId) return;
    (async () => {
      try {
        const db = await getFBFirestore();
        const snap = await db.collection('members').where('gymId', '==', gymId).get();
        const members = snap.docs.map(d => d.data());
        const now = new Date();
        let live = 0, expiring = 0, expired = 0, noPlan = 0;
        members.forEach(m => {
          if (!m.membershipEndDate) { noPlan++; return; }
          const end = m.membershipEndDate?.toDate ? m.membershipEndDate.toDate() : new Date(m.membershipEndDate);
          const daysLeft = Math.ceil((end - now) / 86400000);
          if (daysLeft < 0) expired++;
          else if (daysLeft <= 7) expiring++;
          else live++;
        });
        setStats({ live, expiring, expired, noPlan });
      } catch (e) { console.warn(e); }
    })();
  }, [gymId]);

  return (
    <div style={{ paddingBottom: 100, background: C.bg, minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ padding: 'calc(env(safe-area-inset-top, 0px) + 20px) 20px 20px', display: 'flex', alignItems: 'center', gap: 12 }}>
        <button onClick={onBack} style={{ background: 'none', border: 'none', color: C.text, padding: 0, cursor: 'pointer', display: 'flex' }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div>
          <div style={{ fontFamily: fb, fontSize: 24, fontWeight: 800, color: C.text, letterSpacing: '-0.02em' }}>Memberships</div>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fn, marginTop: 4 }}>Plans & subscriptions</div>
        </div>
      </div>

      {/* Quick stats */}
      {stats && (
        <div style={{ padding: '0 20px', marginBottom: 24, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
          {[
            { l: 'Live', v: stats.live, c: C.green, f: 'Live' },
            { l: 'Expiring', v: stats.expiring, c: C.orange, f: 'Expiring Soon' },
            { l: 'Expired', v: stats.expired, c: C.red, f: 'Expired' },
            { l: 'No Plan', v: stats.noPlan, c: C.sub, f: 'No Plan' },
          ].map(s => (
            <div
              key={s.l}
              onClick={() => { setActiveFilter(s.f); setSubTab('members'); }}
              style={{
                padding: '16px 8px', textAlign: 'center', background: C.s1,
                border: `1px solid ${activeFilter === s.f && subTab === 'members' ? s.c : C.border}`,
                borderRadius: 16, cursor: 'pointer', transition: 'transform 0.15s ease, border-color 0.15s ease'
              }}
              onMouseEnter={e => e.currentTarget.style.transform = 'translateY(-2px)'}
              onMouseLeave={e => e.currentTarget.style.transform = 'translateY(0)'}
            >
              <div style={{ fontFamily: fb, fontSize: 24, fontWeight: 800, color: s.c, lineHeight: 1 }}>{s.v}</div>
              <div style={{ fontSize: 10, color: C.muted, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', marginTop: 8 }}>{s.l}</div>
            </div>
          ))}
        </div>
      )}

      {/* Sub-tab switcher */}
      <div style={{ padding: '0 20px', marginBottom: 24 }}>
        <div style={{ display: 'flex', background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: 4 }}>
          {[['members', 'Members', <UsersIcon key="u" size={14} color={subTab === 'members' ? '#000' : C.sub} />], ['plans', 'Plans', <NotesIcon key="p" size={14} color={subTab === 'plans' ? '#000' : C.sub} />]].map(([k, l, ic]) => (
            <button key={k} onClick={() => setSubTab(k)} style={{
              flex: 1, padding: '12px', borderRadius: 12,
              background: subTab === k ? C.bg : 'transparent',
              border: 'none',
              boxShadow: subTab === k ? '0 4px 12px rgba(0,0,0,0.1)' : 'none',
              color: subTab === k ? C.text : C.sub,
              fontFamily: fb, fontWeight: 600, fontSize: 14, cursor: 'pointer', transition: 'all 0.2s ease',
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>{ic}<span>{l}</span></button>
          ))}
        </div>
      </div>

      {subTab === 'members' ? <MembersView gymId={gymId} initialFilter={activeFilter} /> : <PlansView gymId={gymId} />}
    </div>
  );
}
