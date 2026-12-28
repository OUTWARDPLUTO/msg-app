import { useState, useRef } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import {
  CameraIcon,
  CheckIcon,
} from '../components/visuals/index.js';
import { Card, Lbl, UserAvatar } from '../shared/primitives.jsx';
import { updateUserDoc, deleteAccount } from '../shared/firebase.js';

export default function OwnerAccountTab({ user, onLogout, onBack }) {
  const [name, setName] = useState(user?.name || 'Owner');
  const [photo, setPhoto] = useState(() => {
    try { return localStorage.getItem('msg_profile_photo') || user?.photo || null; } catch { return user?.photo || null; }
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [hasPin, setHasPin] = useState(() => { try { return Boolean(localStorage.getItem('msg_owner_pin_hash')); } catch { return false; } });
  const [pinDraft, setPinDraft] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const fileRef = useRef(null);

  const handleSavePin = async () => {
    if (!/^\d{4}$/.test(pinDraft)) { setPinMsg('Enter exactly 4 digits.'); return; }
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pinDraft));
      const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('msg_owner_pin_hash', hex);
      sessionStorage.setItem('msg_owner_pin_unlocked', '1');
      setHasPin(true);
      setPinDraft('');
      setPinMsg('4-digit PIN enabled!');
      setTimeout(() => setPinMsg(''), 2500);
    } catch { setPinMsg('Could not save PIN.'); }
  };

  const handleRemovePin = () => {
    try {
      localStorage.removeItem('msg_owner_pin_hash');
      sessionStorage.removeItem('msg_owner_pin_unlocked');
    } catch {}
    setHasPin(false);
    setPinMsg('PIN lock removed.');
    setTimeout(() => setPinMsg(''), 2500);
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== 'DELETE' || deleteLoading) return;
    setDeleteLoading(true);
    setDeleteError('');
    try {
      await deleteAccount();
      setShowDeleteModal(false);
      onLogout?.();
    } catch (e) {
      setDeleteError(e?.message || 'Failed to delete account.');
    } finally {
      setDeleteLoading(false);
    }
  };

  const handlePhotoChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const dataUrl = ev.target.result;
      setPhoto(dataUrl);
      try { localStorage.setItem('msg_profile_photo', dataUrl); } catch {}
      
      // Update in user context
      if (user) {
        user.photo = dataUrl;
        try { localStorage.setItem('msg_user', JSON.stringify(user)); } catch {}
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      // 1. Update in Firestore
      if (user?.uid) {
        await updateUserDoc(user.uid, { name: name.trim(), photo });
      }

      // 2. Update local storage user session
      const updatedUser = { ...user, name: name.trim(), photo };
      localStorage.setItem('msg_user', JSON.stringify(updatedUser));
      
      // Force page refresh or state update
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) {
      console.error(e);
      alert('Failed to save profile: ' + e.message);
    }
    setSaving(false);
  };

  return (
    <div style={{ paddingBottom: 100, background: C.bg, minHeight: '100vh' }}>
      {/* Header */}
      <div style={{ padding: 'calc(env(safe-area-inset-top, 0px) + 20px) 20px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button onClick={onBack} style={{ background: 'none', border: 'none', color: C.text, padding: 0, cursor: 'pointer', display: 'flex' }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
          </button>
          <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 700, color: C.text }}>My Account</div>
        </div>
      </div>

      <div style={{ padding: '0 20px' }} className="msg-anim-fadein">
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 20, padding: '24px 20px', marginBottom: 20, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
          <div style={{ position: 'relative', cursor: 'pointer' }} onClick={() => fileRef.current?.click()}>
            <UserAvatar user={{ ...user, photo }} size={88} fontSize={28} />
            <div style={{
              position: 'absolute', bottom: 0, right: 0,
              background: C.accent, borderRadius: '50%', width: 28, height: 28,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: `2px solid ${C.s1}`, boxShadow: C.accentShadow
            }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CameraIcon size={13} color="#111" /></span>
            </div>
          </div>
          <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handlePhotoChange} />
          
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 18, fontWeight: 800, color: C.text, fontFamily: fb }}>{name}</div>
            <div style={{ fontSize: 13, color: C.sub, marginTop: 4, fontFamily: fn }}>{user?.email}</div>
          </div>
        </div>

        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 24 }}>
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>Full Name</div>
            <input
              value={name} onChange={e => setName(e.target.value)}
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px',
                color: C.text, fontSize: 15, fontFamily: fn, outline: 'none', transition: 'border-color 0.2s'
              }}
              onFocus={e => e.target.style.borderColor = C.accent}
              onBlur={e => e.target.style.borderColor = C.border}
            />
          </div>

          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>Email Address</div>
            <input
              value={user?.email || ''} disabled
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px dashed ${C.border}`, borderRadius: 12, padding: '14px 16px',
                color: C.muted, fontSize: 15, fontFamily: fn, outline: 'none',
                cursor: 'not-allowed', opacity: 0.7
              }}
            />
          </div>

          <div>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 8 }}>Account Type</div>
            <div style={{
              background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12,
              padding: '14px 16px', fontSize: 14, color: C.accent, fontWeight: 700,
              fontFamily: fb, display: 'flex', alignItems: 'center', gap: 8
            }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"></path><line x1="2" y1="20" x2="2.01" y2="20"></line></svg>
              Gym Owner
            </div>
          </div>
        </div>

        {/* Optional 4-digit Owner Quick-Lock PIN */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6 }}>
            Dashboard PIN Lock
          </div>
          <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 12 }}>
            {hasPin ? '4-digit PIN is active on this device.' : 'Optional 4-digit PIN for shared front-desk phones.'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pinDraft}
              onChange={e => setPinDraft(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="4-digit PIN"
              style={{ flex: 1, boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '11px 14px', color: C.text, fontSize: 15, fontFamily: fb, letterSpacing: '0.3em', outline: 'none' }}
            />
            <button type="button" onClick={handleSavePin} style={{ padding: '11px 16px', borderRadius: 12, background: C.accent, border: 'none', color: '#111', fontFamily: fb, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
              {hasPin ? 'Update' : 'Set PIN'}
            </button>
            {hasPin && (
              <button type="button" onClick={handleRemovePin} style={{ padding: '11px 12px', borderRadius: 12, background: C.bg, border: `1px solid ${C.border}`, color: C.red, fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                Off
              </button>
            )}
          </div>
          {pinMsg && <div style={{ marginTop: 8, fontSize: 12, color: C.accent, fontFamily: fn }}>{pinMsg}</div>}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <button onClick={handleSave} disabled={saving} style={{
            width: '100%', padding: '16px', background: saved ? C.green : C.text,
            border: 'none', borderRadius: 16, color: C.bg, fontFamily: fb, fontWeight: 700,
            fontSize: 16, cursor: 'pointer', transition: 'all 0.3s',
            boxShadow: saved ? 'none' : '0 4px 12px rgba(0,0,0,0.1)',
          }}>
            {saving ? 'Saving…' : saved ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}><CheckIcon size={14} color="#111" strokeWidth={3} /> Saved Profile</span> : 'Save Changes'}
          </button>

          <button onClick={() => {
            if (confirm('Are you sure you want to log out?')) {
              onLogout();
            }
          }} style={{
            width: '100%', padding: '16px', background: 'rgba(248, 113, 113, 0.1)',
            border: `1px solid rgba(248, 113, 113, 0.2)`, borderRadius: 16, color: C.red,
            fontFamily: fb, fontWeight: 700, fontSize: 16, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8
          }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
            Log Out
          </button>

          <button onClick={() => { setDeleteConfirm(''); setDeleteError(''); setShowDeleteModal(true); }} style={{
            width: '100%', padding: '14px', background: 'none',
            border: `1px dashed ${C.red}55`, borderRadius: 16, color: C.red,
            fontFamily: fb, fontWeight: 700, fontSize: 13, cursor: 'pointer',
            marginTop: 8,
          }}>
            Delete Account
          </button>
        </div>
      </div>
      {showDeleteModal && (
        <div className="msg-apple-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: 'rgba(0,0,0,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div className="msg-apple-dialog" style={{ background: C.s1, border: `1px solid ${C.red}55`, borderRadius: 20, padding: 22, width: '100%', maxWidth: 340 }}>
            <div style={{ fontFamily: fb, fontSize: 18, fontWeight: 800, color: C.red, marginBottom: 8 }}>Delete Account?</div>
            <div style={{ fontSize: 13, color: C.sub, lineHeight: 1.5, marginBottom: 14 }}>Type <strong style={{ color: C.text }}>DELETE</strong> to permanently remove your owner login. Active gym members must be removed first.</div>
            <input
              value={deleteConfirm}
              onChange={e => setDeleteConfirm(e.target.value.toUpperCase())}
              placeholder="DELETE"
              style={{ width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px', color: C.text, fontSize: 14, fontFamily: fb, marginBottom: 12 }}
            />
            {deleteError && <div style={{ fontSize: 12, color: C.red, marginBottom: 10 }}>{deleteError}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setShowDeleteModal(false)} style={{ flex: 1, padding: 12, borderRadius: 12, background: C.bg, border: `1px solid ${C.border}`, color: C.text, fontFamily: fb, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleDeleteAccount} disabled={deleteConfirm !== 'DELETE' || deleteLoading} style={{ flex: 1, padding: 12, borderRadius: 12, background: C.red, border: 'none', color: '#fff', fontFamily: fb, fontWeight: 700, fontSize: 13, opacity: deleteConfirm !== 'DELETE' || deleteLoading ? 0.5 : 1, cursor: deleteConfirm !== 'DELETE' || deleteLoading ? 'not-allowed' : 'pointer' }}>
                {deleteLoading ? 'Deleting...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
