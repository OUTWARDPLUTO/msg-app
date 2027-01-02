import { useState, useEffect } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import {
  ShieldLockIcon,
  ZapIcon,
  NotesIcon,
  PrinterIcon,
  CheckIcon,
} from '../components/visuals/index.js';
import { Card, Lbl, SettingsToggle, Spinner } from '../shared/primitives.jsx';
import { getFBFirestore, checkSubscription, getAuthToken } from '../shared/firebase.js';
import { useIsDesktop } from '../shared/useIsDesktop.js';
import { LegalModal, LegalFooterLinks } from '../public/LegalPages.jsx';

export default function GymSettingsTab({ gymId, gymName, ownerUid, onBack }) {
  const isDesktop = useIsDesktop();
  const [name, setName] = useState(gymName || '');
  const [threshold, setThreshold] = useState(5);
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState('');
  const [qrToken, setQrToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [subData, setSubData] = useState(null);
  const [subPlan, setSubPlan] = useState('yearly'); // Annual platform plan (₹5,999/yr)
  const [paymentError, setPaymentError] = useState('');
  const [legalPage, setLegalPage] = useState(null);


  // GPS and QR settings states
  const [useGps, setUseGps] = useState(false);
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [useQr, setUseQr] = useState(false);
  const [useStaticQr, setUseStaticQr] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showPrintView, setShowPrintView] = useState(false);
  const [ownerWhatsAppPhone, setOwnerWhatsAppPhone] = useState('');
  const [upiId, setUpiId] = useState('');
  const [copiedJoinLink, setCopiedJoinLink] = useState(false);
  const [showWalkInPrint, setShowWalkInPrint] = useState(false);

  // Google Form QR & Linked CSV Sync states
  const [googleFormUrl, setGoogleFormUrl] = useState('');
  const [linkedCsvUrl, setLinkedCsvUrl] = useState('');
  const [csvSyncEnabled, setCsvSyncEnabled] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [lastCsvSyncAt, setLastCsvSyncAt] = useState(null);
  const [lastCsvSyncCount, setLastCsvSyncCount] = useState(0);
  const [copiedFormLink, setCopiedFormLink] = useState(false);
  const [showFormPrint, setShowFormPrint] = useState(false);
  const [syncingCsv, setSyncingCsv] = useState(false);
  const [csvSyncMsg, setCsvSyncMsg] = useState(null);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [copiedScript, setCopiedScript] = useState(false);
  const [showWebhookBox, setShowWebhookBox] = useState(false);

  // White-label & Demo Preview states
  const [brandTagline, setBrandTagline] = useState('');
  const [brandAccent, setBrandAccent] = useState('#E53935');
  const [brandLogoUrl, setBrandLogoUrl] = useState('');
  const [copiedPreviewLink, setCopiedPreviewLink] = useState(false);

  // NFC Onboarding & Automated 30-Min Backup states
  const [copiedNfcLink, setCopiedNfcLink] = useState(false);
  const [showNfcPrint, setShowNfcPrint] = useState(false);
  const [nfcMsg, setNfcMsg] = useState(null);
  const [backupState, setBackupState] = useState({
    loading: true,
    storageConfigured: true,
    backupMeta: null,
    backups: [],
    error: '',
  });
  const [runningBackup, setRunningBackup] = useState(false);
  const [restoringFile, setRestoringFile] = useState('');
  const [confirmRestoreFile, setConfirmRestoreFile] = useState('');
  const [backupToast, setBackupToast] = useState(null);

  const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

  const loadBackups = async () => {
    if (!gymId) return;
    setBackupState(prev => ({ ...prev, loading: true, error: '' }));
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await fetch(`${API_URL}/api/gym/${gymId}/backups`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load backups.');
      setBackupState({
        loading: false,
        storageConfigured: data.storageConfigured !== false,
        backupMeta: data.backupMeta || null,
        backups: Array.isArray(data.backups) ? data.backups : [],
        error: '',
      });
    } catch (err) {
      setBackupState(prev => ({ ...prev, loading: false, error: err?.message || 'Failed to load backups.' }));
    }
  };

  const handleRunBackupNow = async () => {
    if (runningBackup) return;
    setRunningBackup(true);
    setBackupToast(null);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await fetch(`${API_URL}/api/gym/${gymId}/backups/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Backup failed.');
      if (data.corruptionBlocked) {
        setBackupToast({ ok: false, text: data.error || 'Corruption Guard blocked this backup to protect existing snapshots.' });
      } else {
        setBackupToast({ ok: true, text: `Backup saved (${data.activeCount || 0} members). Keeping newest 5 snapshots.` });
      }
      await loadBackups();
    } catch (err) {
      setBackupToast({ ok: false, text: err?.message || 'Backup failed.' });
    }
    setRunningBackup(false);
  };

  const handleDownloadBackup = async (filename) => {
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await fetch(`${API_URL}/api/gym/${gymId}/backups/${encodeURIComponent(filename)}/download`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Download failed.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setBackupToast({ ok: false, text: err?.message || 'Download failed.' });
    }
  };

  const handleRestoreBackup = async (filename) => {
    if (confirmRestoreFile !== filename) {
      setConfirmRestoreFile(filename);
      return;
    }
    setConfirmRestoreFile('');
    setRestoringFile(filename);
    setBackupToast(null);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await fetch(`${API_URL}/api/gym/${gymId}/backups/${encodeURIComponent(filename)}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Restore failed.');
      setBackupToast({
        ok: true,
        text: `Restore complete: ${data.restored || 0} restored, ${data.updated || 0} updated, ${data.skipped || 0} unchanged.`,
      });
      await loadBackups();
    } catch (err) {
      setBackupToast({ ok: false, text: err?.message || 'Restore failed.' });
    }
    setRestoringFile('');
  };

  const handleWriteNfcTag = async (startUrl) => {
    setNfcMsg(null);
    if (typeof window === 'undefined' || !('NDEFReader' in window)) {
      setNfcMsg({ ok: false, text: 'Web NFC is available on Android Chrome. On iPhone/Desktop, copy the link above and write it with the free NFC Tools app.' });
      return;
    }
    try {
      const ndef = new window.NDEFReader();
      setNfcMsg({ ok: true, text: 'Hold an NFC sticker near the back of your phone…' });
      await ndef.write({ records: [{ recordType: 'url', data: startUrl }] });
      setNfcMsg({ ok: true, text: 'NFC Tag programmed successfully!' });
    } catch (err) {
      setNfcMsg({ ok: false, text: err?.message || 'Could not write NFC tag. Make sure NFC is enabled.' });
    }
  };

  const generateWebhookSecret = () => {
    const arr = new Uint8Array(12);
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
  };

  const handleSave = async () => {
    setLoading(true);
    try {
      const db = await getFBFirestore();
      const newName = name.trim() || gymName;
      const cleanWa = ownerWhatsAppPhone.replace(/\D/g, '');
      const cleanAccent = /^#[0-9a-fA-F]{6}$/.test(brandAccent.trim()) ? brandAccent.trim().toUpperCase() : '#E53935';
      await db.doc(`gyms/${gymId}`).update({
        name: newName,
        'settings.inactivityThresholdDays': threshold,
        'settings.useGps': useGps,
        'settings.latitude': latitude ? parseFloat(latitude) : null,
        'settings.longitude': longitude ? parseFloat(longitude) : null,
        'settings.useQr': useQr,
        'settings.useStaticQr': useStaticQr,
        'settings.ownerWhatsAppPhone': cleanWa,
        'settings.upiId': upiId.trim(),
        'settings.googleFormUrl': googleFormUrl.trim(),
        'settings.linkedCsvUrl': linkedCsvUrl.trim(),
        'settings.csvSyncEnabled': csvSyncEnabled,
        ...(webhookSecret ? { 'settings.googleFormWebhookSecret': webhookSecret } : {}),
        'settings.brandTagline': brandTagline.trim(),
        'settings.brandAccent': cleanAccent,
        'settings.brandLogoUrl': brandLogoUrl.trim(),
      });
      localStorage.setItem('msg_gym_name', newName);
      window.dispatchEvent(new CustomEvent('msg_gym_name_changed', { detail: newName }));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e) { console.warn(e); }
    setLoading(false);
  };

  const handleSyncCsvNow = async () => {
    if (syncingCsv) return;
    setSyncingCsv(true);
    setCsvSyncMsg(null);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await fetch(`${API_URL}/api/gym/${gymId}/sync-csv`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ csvUrl: linkedCsvUrl.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'CSV sync failed.');
      setLastCsvSyncAt(new Date());
      setLastCsvSyncCount(data.imported || 0);
      setCsvSyncMsg({
        ok: true,
        text: `Synced! ${data.imported || 0} new member${data.imported === 1 ? '' : 's'} imported, ${data.skipped || 0} skipped (${data.totalRows || 0} rows).`,
      });
    } catch (err) {
      setCsvSyncMsg({ ok: false, text: err?.message || 'Could not sync CSV.' });
    }
    setSyncingCsv(false);
  };

  const handleExportMasterCsv = async () => {
    if (exportingCsv) return;
    setExportingCsv(true);
    setCsvSyncMsg(null);
    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again.');
      const res = await fetch(`${API_URL}/api/gym/${gymId}/export-csv`, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to export CSV.');
      }
      const blob = await res.blob();
      const slug = (name || gymName || 'gym').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gym';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}-members.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setCsvSyncMsg({ ok: false, text: err?.message || 'Export failed.' });
    }
    setExportingCsv(false);
  };

  const handleCopyAppsScript = async () => {
    let secret = webhookSecret;
    if (!secret) {
      secret = generateWebhookSecret();
      setWebhookSecret(secret);
      try {
        const db = await getFBFirestore();
        await db.doc(`gyms/${gymId}`).update({ 'settings.googleFormWebhookSecret': secret });
      } catch (e) { console.warn(e); }
    }
    const script = [
      'function onFormSubmit(e) {',
      '  var row = e.namedValues || {};',
      '  var payload = { gymId: "' + gymId + '", secret: "' + secret + '" };',
      '  Object.keys(row).forEach(function(k) { payload[k] = (row[k] && row[k][0]) ? row[k][0] : ""; });',
      '  UrlFetchApp.fetch("' + API_URL + '/api/integrations/google-form-webhook", {',
      '    method: "post",',
      '    contentType: "application/json",',
      '    payload: JSON.stringify(payload),',
      '    muteHttpExceptions: true',
      '  });',
      '}',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(script);
    } catch {}
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2500);
  };

  const loadRazorpaySDK = () => {
    return new Promise((resolve) => {
      if (window.Razorpay) return resolve(true);
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  };

  const handleActivate = async () => {
    if (!subPlan || !ownerUid || loading) return;
    setLoading(true);
    setPaymentError('');

    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Please sign in again before completing payment.');

      const isLoaded = await loadRazorpaySDK();
      if (!isLoaded) throw new Error('Could not load payment gateway. Check your connection.');

      const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

      // 1. Create order securely on backend
      const res = await fetch(`${API_URL}/api/create-order`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({ plan: 'yearly', gymId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to create payment order.');

      const rzpKey = data.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID || '';
      if (!rzpKey) throw new Error('Razorpay Key ID is not configured.');

      // 2. Open Razorpay Checkout
      const options = {
        key: rzpKey,
        amount: data.amount,
        currency: data.currency || 'INR',
        name: 'MSG Gym Platform',
        description: 'Annual Gym Platform Plan (₹5,999 / year)',
        order_id: data.order_id || data.orderId,
        handler: async (response) => {
          setLoading(true);
          try {
            const freshToken = await getAuthToken();
            const verifyRes = await fetch(`${API_URL}/api/verify-payment`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${freshToken || token}`,
              },
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok) throw new Error(verifyData.error || 'Payment verification failed.');

            await loadSettings();
            window.dispatchEvent(new CustomEvent('msg_subscription_updated'));
          } catch (verifyErr) {
            console.error('[MSG] Verification error:', verifyErr);
            setPaymentError(verifyErr?.message || 'Payment verification failed. Contact support with your payment ID.');
          } finally {
            setLoading(false);
          }
        },
        modal: {
          ondismiss: () => setLoading(false),
        },
        theme: { color: '#E5FF00' },
      };

      const rzp = new window.Razorpay(options);
      rzp.on('payment.failed', (response) => {
        console.error('[MSG] Payment failed:', response.error);
        setPaymentError('Payment failed: ' + (response.error?.description || 'Please try again.'));
        setLoading(false);
      });
      rzp.open();
    } catch (e) {
      console.error('[MSG] Subscription activation error:', e);
      setPaymentError(e?.message || 'Payment could not be started. Please try again.');
      setLoading(false);
    }
  };

  const loadSettings = async () => {
    try {
      const db = await getFBFirestore();
      const doc = await db.doc(`gyms/${gymId}`).get();
      if (doc.exists) {
        const data = doc.data();
        if (data.name) setName(data.name);
        setCode(data.gymCode || '—');
        setQrToken(data.qrToken || '');
        const s = data.settings || {};
        setThreshold(s.inactivityThresholdDays || 5);
        setUseGps(s.useGps || false);
        setLatitude(s.latitude !== undefined && s.latitude !== null ? String(s.latitude) : '');
        setLongitude(s.longitude !== undefined && s.longitude !== null ? String(s.longitude) : '');
        setUseQr(s.useQr || false);
        setUseStaticQr(s.useStaticQr || false);
        setOwnerWhatsAppPhone(s.ownerWhatsAppPhone || '');
        setUpiId(s.upiId || '');
        setGoogleFormUrl(s.googleFormUrl || '');
        setLinkedCsvUrl(s.linkedCsvUrl || '');
        setCsvSyncEnabled(Boolean(s.csvSyncEnabled));
        setWebhookSecret(s.googleFormWebhookSecret || '');
        const rawSyncAt = s.lastCsvSyncAt?.toDate ? s.lastCsvSyncAt.toDate() : (s.lastCsvSyncAt ? new Date(s.lastCsvSyncAt) : null);
        setLastCsvSyncAt(rawSyncAt && !Number.isNaN(rawSyncAt.getTime()) ? rawSyncAt : null);
        setLastCsvSyncCount(Number(s.lastCsvSyncCount) || 0);
        setBrandTagline(s.brandTagline || '');
        setBrandAccent(s.brandAccent || '#E53935');
        setBrandLogoUrl(s.brandLogoUrl || '');
      }

      if (ownerUid) {
        const sub = await checkSubscription(ownerUid);
        setSubData(sub);
      }
    } catch (e) { console.warn(e); }
  };

  useEffect(() => {
    if (gymId) {
      loadSettings();
      loadBackups();
    }
  }, [gymId]);

  useEffect(() => {
    if (gymName) {
      setName(prev => prev || gymName);
    }
  }, [gymName]);

  return (
    <div style={{ paddingBottom: isDesktop ? 32 : 100, background: isDesktop ? 'transparent' : C.bg, minHeight: isDesktop ? 'auto' : '100vh' }}>
      {/* Header */}
      <div style={{ padding: isDesktop ? '0 0 20px' : 'calc(env(safe-area-inset-top, 0px) + 20px) 20px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {!isDesktop && (
            <button onClick={onBack} style={{ background: 'none', border: 'none', color: C.text, padding: 0, cursor: 'pointer', display: 'flex' }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
          )}
          <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 700, color: C.text }}>Settings</div>
        </div>
        {isDesktop && (
        <button onClick={handleSave} disabled={loading} style={{
            padding: '10px 20px', background: saved ? C.green : C.accent,
            border: 'none', borderRadius: 12, color: '#111', fontFamily: fb, fontWeight: 800,
            fontSize: 13, cursor: loading ? 'wait' : 'pointer', transition: 'all 0.25s',
          }}>
            {loading ? 'Saving…' : saved ? 'Saved!' : 'Save Settings'}
          </button>
        )}
      </div>

      <div style={{
        padding: isDesktop ? 0 : '0 20px',
        display: isDesktop ? 'grid' : 'block',
        gridTemplateColumns: isDesktop ? 'repeat(2, minmax(0, 1fr))' : undefined,
        gap: isDesktop ? 20 : undefined,
        alignItems: 'start',
      }}>
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>Gym Code & QR</div>

          {(!subData || !subData.active) ? (
            <div style={{ textAlign: 'center', padding: '24px 16px', background: C.bg, borderRadius: 12, border: `1px dashed ${C.border}` }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><ShieldLockIcon size={36} color={C.accent} /></div>
              <div style={{ fontSize: 15, color: C.text, fontFamily: fb, fontWeight: 700, marginBottom: 4 }}>Code Locked</div>
              <div style={{ fontSize: 13, color: C.sub, fontFamily: fn }}>Activate your subscription below to view your gym code.</div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              {code && code !== '—' && (
                <div style={{ background: '#fff', padding: 12, borderRadius: 16, marginBottom: 16 }}>
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${code}`}
                    alt="Gym QR Code"
                    style={{ width: 140, height: 140, display: 'block' }}
                  />
                </div>
              )}

              <div style={{ fontFamily: fb, fontSize: 40, fontWeight: 800, color: C.accent, letterSpacing: '0.2em' }}>
                {code || '——'}
              </div>
              <div style={{ fontSize: 13, color: C.sub, marginTop: 12, textAlign: 'center', fontFamily: fn, maxWidth: 280 }}>
                Share this code or QR with members. They scan or enter it in the app to join your gym.
              </div>
            </div>
          )}
        </div>

        <div style={{ background: C.s1, border: subData?.active ? `1px solid ${C.border}` : `2px solid ${C.accent}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
            <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Subscription</div>
            <span style={{
              fontSize: 11, padding: '4px 10px', borderRadius: 12, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase',
              background: subData?.active ? C.green + '22' : C.red + '22',
              color: subData?.active ? C.green : C.red
            }}>
              {subData?.active ? 'Active' : 'Inactive'}
            </span>
          </div>

          {subData && (
            <div style={{ fontSize: 14, color: C.sub, fontFamily: fn, marginBottom: 16 }}>
              {subData.active ? (
                <>
                  Plan: <strong style={{ color: C.text, textTransform: 'capitalize' }}>{subData.plan}</strong> <br />
                  Expires: {subData.expiresAt ? new Date(subData.expiresAt).toLocaleDateString('en-IN') : 'Forever'}
                </>
              ) : (
                <span style={{ color: C.red }}>Your subscription has expired. Members cannot access the app.</span>
              )}
            </div>
          )}

          {paymentError && (
            <div style={{ padding: '12px', background: C.red + '22', color: C.red, borderRadius: 12, fontSize: 13, marginBottom: 16, fontFamily: fn }}>
              {paymentError}
            </div>
          )}

          {!subData?.active && (
            <div style={{ marginTop: 16 }}>
              <div style={{
                background: C.bg, border: `1.5px solid ${C.accent}`, borderRadius: 14,
                padding: '16px', marginBottom: 14,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <div style={{ fontFamily: fb, fontSize: 15, fontWeight: 800, color: C.text }}>Annual Platform Plan</div>
                  <span style={{
                    fontSize: 10, padding: '3px 8px', borderRadius: 99,
                    background: `${C.accent}22`, color: C.accent,
                    fontFamily: fb, fontWeight: 800, letterSpacing: '0.04em',
                  }}>
                    ALL-INCLUSIVE
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginBottom: 6 }}>
                  <span style={{ fontFamily: fb, fontSize: 28, fontWeight: 800, color: C.accent }}>₹5,999</span>
                  <span style={{ fontSize: 13, color: C.sub, fontFamily: fn }}>/ year</span>
                </div>
                <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, lineHeight: 1.5 }}>
                  ~₹500/month billed annually · Branded gym app, desktop &amp; mobile owner console, automated renewal reminders, Google Form/CSV sync &amp; 30-min backups.
                </div>
              </div>
              <button onClick={handleActivate} disabled={loading} style={{
                width: '100%', background: C.accent, border: 'none', borderRadius: 12,
                padding: '14px', color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 15, cursor: loading ? 'wait' : 'pointer',
              }}>
                {loading ? 'Processing...' : 'Pay ₹5,999 / year →'}
              </button>
              <LegalFooterLinks onOpen={setLegalPage} compact style={{ marginTop: 10 }} />
            </div>
          )}
        </div>

        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>Gym Name</div>
          <input
            value={name} onChange={e => setName(e.target.value)}
            style={{
              width: '100%', boxSizing: 'border-box', background: C.bg,
              border: `1px solid ${C.border}`, borderRadius: 12, padding: '14px 16px',
              color: C.text, fontSize: 15, fontFamily: fn, outline: 'none',
            }}
          />
        </div>

        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>Inactivity Alert Threshold</div>
          <div style={{ display: 'flex', gap: 10 }}>
            {[3, 5, 7].map(d => (
              <button key={d} onClick={() => setThreshold(d)} style={{
                flex: 1, padding: '12px',
                background: threshold === d ? C.accent : 'none',
                border: `1px solid ${threshold === d ? C.accent : C.border}`,
                borderRadius: 12, color: threshold === d ? '#111' : C.text,
                fontFamily: fb, fontWeight: 600, fontSize: 14, cursor: 'pointer', transition: 'all 0.2s ease'
              }}>
                {d} days
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: C.sub, marginTop: 12, fontFamily: fn }}>
            Members inactive longer than this will appear in Alerts.
          </div>
        </div>

        {/* GPS Settings Card */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 15, color: C.text, fontFamily: fb, fontWeight: 700 }}>GPS Verification</div>
              <div style={{ fontSize: 12, color: C.sub, marginTop: 4, fontFamily: fn }}>
                Restrict check-ins to within 100m.
              </div>
            </div>
            <SettingsToggle on={useGps} onTap={() => setUseGps(!useGps)} />
          </div>

          {useGps && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 16, borderTop: `1px solid ${C.border}`, paddingTop: 16 }} className="msg-anim-fadein">
              <div style={{ display: 'flex', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: C.sub, marginBottom: 6, fontFamily: fb, fontWeight: 700 }}>LATITUDE</div>
                  <input
                    type="number" step="any" value={latitude} onChange={e => setLatitude(e.target.value)} placeholder="e.g. 19.0760"
                    style={{
                      width: '100%', boxSizing: 'border-box', background: C.bg,
                      border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                      color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
                    }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: C.sub, marginBottom: 6, fontFamily: fb, fontWeight: 700 }}>LONGITUDE</div>
                  <input
                    type="number" step="any" value={longitude} onChange={e => setLongitude(e.target.value)} placeholder="e.g. 72.8777"
                    style={{
                      width: '100%', boxSizing: 'border-box', background: C.bg,
                      border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                      color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
                    }}
                  />
                </div>
              </div>
              <button
                onClick={() => {
                  navigator.geolocation.getCurrentPosition(
                    pos => {
                      setLatitude(pos.coords.latitude.toFixed(6));
                      setLongitude(pos.coords.longitude.toFixed(6));
                    },
                    err => alert(`Could not fetch location: ${err.message}`),
                    { enableHighAccuracy: true }
                  );
                }}
                style={{
                  alignSelf: 'flex-start', background: C.bg, border: `1px solid ${C.border}`,
                  borderRadius: 12, padding: '10px 16px', fontSize: 13, color: C.text,
                  fontFamily: fb, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                Fetch Location
              </button>
            </div>
          )}
        </div>

        {/* QR Settings Card */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 24 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: useQr ? 16 : 0 }}>
            <div>
              <div style={{ fontSize: 15, color: C.text, fontFamily: fb, fontWeight: 700 }}>QR Verification</div>
              <div style={{ fontSize: 12, color: C.sub, marginTop: 4, fontFamily: fn, maxWidth: 220 }}>
                Require scanning the reception QR code.
              </div>
            </div>
            <SettingsToggle on={useQr} onTap={() => setUseQr(!useQr)} />
          </div>

          {useQr && (
            <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 16 }} className="msg-anim-fadein">
              <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>QR Code Mode</div>
              <div style={{ display: 'flex', gap: 10 }}>
                {[
                  { label: 'Dynamic', val: false },
                  { label: 'Static', val: true }
                ].map(m => (
                  <button key={m.label} onClick={() => setUseStaticQr(m.val)} style={{
                    flex: 1, padding: '12px',
                    background: useStaticQr === m.val ? C.accent : 'none',
                    border: `1px solid ${useStaticQr === m.val ? C.accent : C.border}`,
                    borderRadius: 12, color: useStaticQr === m.val ? '#111' : C.text,
                    fontFamily: fb, fontWeight: 600, fontSize: 13, cursor: 'pointer', transition: 'all 0.2s ease'
                  }}>
                    {m.label}
                  </button>
                ))}
              </div>

              {useStaticQr && (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, marginTop: 8, background: C.bg, padding: 20, borderRadius: 16 }}>
                  <div style={{ fontSize: 12, color: C.sub, textAlign: 'center', lineHeight: 1.5, fontFamily: fn }}>
                    Print this static QR code and display it at your gym's reception desk. Members scan this to check in.
                  </div>
                  <div onClick={() => setShowPreview(true)} style={{ background: '#fff', padding: 12, borderRadius: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', transition: 'transform 0.2s' }} className="msg-clickable">
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=msg-checkin-static:${gymId}`}
                      alt="Static QR Code"
                      style={{ width: 140, height: 140 }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 10, width: '100%' }}>
                    <button onClick={() => setShowPreview(true)} style={{
                      flex: 1, background: C.s2, border: `1px solid ${C.border}`, borderRadius: 12,
                      padding: '10px', fontSize: 13, color: C.text, fontFamily: fb, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6
                    }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
                      Preview
                    </button>
                    <button onClick={() => {
                      setShowPrintView(true);
                    }} style={{
                      flex: 1, background: C.s2, border: `1px solid ${C.border}`, borderRadius: 12,
                      padding: '10px', fontSize: 13, color: C.text, fontFamily: fb, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6
                    }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg>
                      Print
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* WhatsApp & Walk-in Counter QR Card */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 14 }}>
            WhatsApp & Walk-in Counter QR
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 6 }}>Owner WhatsApp Number (receives QR payment alerts & unlocks bot commands: <strong>paid &lt;name&gt;</strong>, <strong>report</strong>)</div>
            <input
              type="tel"
              value={ownerWhatsAppPhone}
              onChange={e => setOwnerWhatsAppPhone(e.target.value.replace(/[^0-9+]/g, ''))}
              placeholder="e.g. 9876543210"
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
              }}
            />
          </div>
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 6 }}>Gym UPI ID (optional — shows scannable UPI QR on walk-in form)</div>
            <input
              value={upiId}
              onChange={e => setUpiId(e.target.value)}
              placeholder="e.g. yourgym@upi"
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
              }}
            />
          </div>
          {code && code !== '—' && (() => {
            const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http')
              ? window.location.origin
              : 'https://msg-app-mu.vercel.app';
            const joinUrl = `${origin}/join/${code}`;
            return (
              <div style={{ background: C.bg, borderRadius: 14, padding: 16, textAlign: 'center', border: `1px solid ${C.border}` }}>
                <div style={{ fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.text, marginBottom: 4 }}>Counter Join & Pay QR</div>
                <div style={{ fontSize: 11, color: C.sub, fontFamily: fn, marginBottom: 12 }}>New members scan with their phone camera (no app required).</div>
                <div style={{ background: '#fff', padding: 10, borderRadius: 12, display: 'inline-block', marginBottom: 12 }}>
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(joinUrl)}`}
                    alt="Walk-in Join QR"
                    style={{ width: 140, height: 140, display: 'block' }}
                  />
                </div>
                <div style={{ fontSize: 11, color: C.muted, wordBreak: 'break-all', marginBottom: 12 }}>{joinUrl}</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(joinUrl).catch(() => {});
                      setCopiedJoinLink(true);
                      setTimeout(() => setCopiedJoinLink(false), 2000);
                    }}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, background: C.s2, border: `1px solid ${C.border}`, color: copiedJoinLink ? C.green : C.text, fontFamily: fb, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
                  >
                    {copiedJoinLink ? 'Link Copied!' : 'Copy Join Link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowWalkInPrint(true)}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, background: C.accent, border: 'none', color: '#111', fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}
                  >
                    Print Counter QR
                  </button>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Google Form QR & Linked CSV Card */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 14 }}>
            Google Form QR & Linked CSV
          </div>

          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 6 }}>Google Form Registration URL</div>
            <input
              type="url"
              value={googleFormUrl}
              onChange={e => setGoogleFormUrl(e.target.value)}
              placeholder="https://forms.gle/..."
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
              }}
            />
          </div>

          {/^https?:\/\//i.test(googleFormUrl.trim()) && (
            <div style={{ background: C.bg, borderRadius: 14, padding: 16, textAlign: 'center', border: `1px solid ${C.border}`, marginBottom: 16 }}>
              <div style={{ fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.text, marginBottom: 4 }}>Reception Registration QR</div>
              <div style={{ fontSize: 11, color: C.sub, fontFamily: fn, marginBottom: 12 }}>New members scan to fill your Google Form.</div>
              <div style={{ background: '#fff', padding: 10, borderRadius: 12, display: 'inline-block', marginBottom: 12 }}>
                <img
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(googleFormUrl.trim())}`}
                  alt="Google Form Registration QR"
                  style={{ width: 140, height: 140, display: 'block' }}
                />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(googleFormUrl.trim()).catch(() => {});
                    setCopiedFormLink(true);
                    setTimeout(() => setCopiedFormLink(false), 2000);
                  }}
                  style={{ flex: 1, padding: '10px', borderRadius: 10, background: C.s2, border: `1px solid ${C.border}`, color: copiedFormLink ? C.green : C.text, fontFamily: fb, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
                >
                  {copiedFormLink ? 'Link Copied!' : 'Copy Form Link'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowFormPrint(true)}
                  style={{ flex: 1, padding: '10px', borderRadius: 10, background: C.accent, border: 'none', color: '#111', fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                >
                  <PrinterIcon size={14} color="#111" />
                  Print Form QR
                </button>
              </div>
            </div>
          )}

          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 6 }}>
              Linked Google Sheet CSV URL (File → Share → Publish to web → CSV)
            </div>
            <input
              type="url"
              value={linkedCsvUrl}
              onChange={e => setLinkedCsvUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/.../pub?output=csv"
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                color: C.text, fontSize: 13, fontFamily: fn, outline: 'none',
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 14, color: C.text, fontFamily: fb, fontWeight: 600 }}>Auto-Sync Linked CSV</div>
              <div style={{ fontSize: 11, color: C.sub, fontFamily: fn, marginTop: 2 }}>
                {lastCsvSyncAt
                  ? `Last synced ${lastCsvSyncAt.toLocaleString('en-IN')} (${lastCsvSyncCount} imported)`
                  : 'Syncs automatically with daily cron'}
              </div>
            </div>
            <SettingsToggle on={csvSyncEnabled} onTap={() => setCsvSyncEnabled(!csvSyncEnabled)} />
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button
              type="button"
              onClick={handleSyncCsvNow}
              disabled={syncingCsv || !linkedCsvUrl.trim()}
              style={{
                flex: 1, padding: '11px', borderRadius: 12, border: 'none',
                background: linkedCsvUrl.trim() ? C.accent : C.s2,
                color: linkedCsvUrl.trim() ? '#111' : C.muted,
                fontFamily: fb, fontWeight: 700, fontSize: 12,
                cursor: syncingCsv || !linkedCsvUrl.trim() ? 'not-allowed' : 'pointer',
              }}
            >
              {syncingCsv ? 'Syncing…' : 'Sync CSV Now'}
            </button>
            <button
              type="button"
              onClick={handleExportMasterCsv}
              disabled={exportingCsv}
              style={{
                flex: 1, padding: '11px', borderRadius: 12,
                background: C.s2, border: `1px solid ${C.border}`,
                color: C.text, fontFamily: fb, fontWeight: 700, fontSize: 12,
                cursor: exportingCsv ? 'wait' : 'pointer',
              }}
            >
              {exportingCsv ? 'Preparing…' : 'Download Gym Master CSV'}
            </button>
          </div>

          {csvSyncMsg && (
            <div style={{
              fontSize: 12, fontFamily: fn, padding: '10px 12px', borderRadius: 10, marginBottom: 12,
              background: (csvSyncMsg.ok ? C.green : C.red) + '1A',
              color: csvSyncMsg.ok ? C.green : C.red,
              border: `1px solid ${(csvSyncMsg.ok ? C.green : C.red)}44`,
            }}>
              {csvSyncMsg.text}
            </div>
          )}

          <div style={{ background: C.bg, borderRadius: 12, border: `1px solid ${C.border}`, padding: 12 }}>
            <button
              type="button"
              onClick={() => setShowWebhookBox(v => !v)}
              style={{
                width: '100%', background: 'none', border: 'none', padding: 0,
                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                color: C.text, fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer',
              }}
            >
              <span>Real-Time Private Sheet Webhook (Google Apps Script)</span>
              <span style={{ color: C.sub }}>{showWebhookBox ? 'Hide' : 'Setup'}</span>
            </button>
            {showWebhookBox && (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 11, color: C.sub, fontFamily: fn, lineHeight: 1.5, marginBottom: 10 }}>
                  Keep your Google Sheet 100% private. Open your Sheet → <strong>Extensions → Apps Script</strong>, paste the script below, and add an <strong>On form submit</strong> trigger.
                </div>
                <button
                  type="button"
                  onClick={handleCopyAppsScript}
                  style={{
                    width: '100%', padding: '10px', borderRadius: 10,
                    background: copiedScript ? C.green : C.s2,
                    border: `1px solid ${copiedScript ? C.green : C.border}`,
                    color: copiedScript ? '#111' : C.text,
                    fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer',
                  }}
                >
                  {copiedScript ? 'Apps Script Copied!' : webhookSecret ? 'Copy Apps Script' : 'Generate Secret & Copy Script'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* White-Label & Demo Preview Card */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
          <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 14 }}>
            White-Label & Demo Preview
          </div>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 6 }}>Brand Tagline</div>
            <input
              value={brandTagline}
              onChange={e => setBrandTagline(e.target.value)}
              placeholder="e.g. Train Hard. Track Everything."
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
              }}
            />
          </div>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 8 }}>Brand Accent Color</div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
              {['#E53935', '#2563EB', '#16A34A', '#D97706', '#7C3AED', '#0EA5E9'].map(hex => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setBrandAccent(hex)}
                  aria-label={`Set accent ${hex}`}
                  style={{
                    width: 28, height: 28, borderRadius: '50%', background: hex, cursor: 'pointer',
                    border: brandAccent.toUpperCase() === hex ? `2px solid ${C.text}` : '2px solid transparent',
                  }}
                />
              ))}
              <input
                value={brandAccent}
                onChange={e => setBrandAccent(e.target.value)}
                placeholder="#E53935"
                style={{
                  width: 96, background: C.bg, border: `1px solid ${C.border}`,
                  borderRadius: 10, padding: '6px 10px', color: C.text, fontSize: 12, fontFamily: fn, outline: 'none',
                }}
              />
            </div>
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 6 }}>Logo URL (optional)</div>
            <input
              type="url"
              value={brandLogoUrl}
              onChange={e => setBrandLogoUrl(e.target.value)}
              placeholder="https://.../logo.png"
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg,
                border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px',
                color: C.text, fontSize: 13, fontFamily: fn, outline: 'none',
              }}
            />
          </div>
          {code && code !== '—' && (
            <button
              type="button"
              onClick={() => {
                const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http')
                  ? window.location.origin
                  : 'https://msg-app-mu.vercel.app';
                const q = new URLSearchParams();
                q.set('gym', code);
                q.set('demoName', name || gymName || 'Gym');
                if (/^#[0-9a-fA-F]{6}$/.test(brandAccent.trim())) q.set('demoAccent', brandAccent.trim().toUpperCase());
                if (brandTagline.trim()) q.set('demoTagline', brandTagline.trim());
                if (/^https?:\/\//i.test(brandLogoUrl.trim())) q.set('demoLogo', brandLogoUrl.trim());
                const previewUrl = `${origin}/?${q.toString()}`;
                navigator.clipboard.writeText(previewUrl).catch(() => {});
                setCopiedPreviewLink(true);
                setTimeout(() => setCopiedPreviewLink(false), 2200);
              }}
              style={{
                width: '100%', padding: '12px', borderRadius: 12,
                background: copiedPreviewLink ? C.green : C.s2,
                border: `1px solid ${copiedPreviewLink ? C.green : C.border}`,
                color: copiedPreviewLink ? '#111' : C.text,
                fontFamily: fb, fontWeight: 700, fontSize: 13, cursor: 'pointer',
              }}
            >
              {copiedPreviewLink ? 'Preview Link Copied!' : 'Copy Branded Preview Link'}
            </button>
          )}
        </div>

        {/* NFC Tap & Member Onboarding QR Card */}
        {code && code !== '—' && (() => {
          const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http')
            ? window.location.origin
            : 'https://msg-app-mu.vercel.app';
          const startUrl = `${origin}/start/${code}`;
          const supportsWebNfc = typeof window !== 'undefined' && ('NDEFReader' in window);
          return (
            <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
              <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 12 }}>
                NFC Tap &amp; Member Onboarding QR
              </div>
              <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, lineHeight: 1.5, marginBottom: 14 }}>
                New members tap this NFC tag or scan the QR → Add app to Home Screen (Android/iOS) → Sign In → Double-auth Gym Code → Member Dashboard ready.
              </div>
              <div style={{ background: C.bg, borderRadius: 14, padding: 16, textAlign: 'center', border: `1px solid ${C.border}`, marginBottom: 12 }}>
                <div style={{ background: '#fff', padding: 10, borderRadius: 12, display: 'inline-block', marginBottom: 10 }}>
                  <img
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(startUrl)}`}
                    alt="NFC Onboarding QR"
                    style={{ width: 136, height: 136, display: 'block' }}
                  />
                </div>
                <div style={{ fontSize: 11, color: C.muted, wordBreak: 'break-all', marginBottom: 12 }}>{startUrl}</div>
                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(startUrl).catch(() => {});
                      setCopiedNfcLink(true);
                      setTimeout(() => setCopiedNfcLink(false), 2000);
                    }}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, background: C.s2, border: `1px solid ${C.border}`, color: copiedNfcLink ? C.green : C.text, fontFamily: fb, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}
                  >
                    {copiedNfcLink ? 'Link Copied!' : 'Copy NFC Link'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNfcPrint(true)}
                    style={{ flex: 1, padding: '10px', borderRadius: 10, background: C.accent, border: 'none', color: '#111', fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                  >
                    <PrinterIcon size={14} color="#111" />
                    Print Poster
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => handleWriteNfcTag(startUrl)}
                  style={{ width: '100%', padding: '10px', borderRadius: 10, background: C.bg, border: `1px solid ${C.accent}55`, color: C.accent, fontFamily: fb, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}
                >
                  Write to NFC Tag
                </button>
                {!supportsWebNfc && (
                  <div style={{ fontSize: 11, color: C.muted, fontFamily: fn, marginTop: 8, lineHeight: 1.45 }}>
                    Copy the NFC link above and write it to any NTAG213 sticker using the free <strong>NFC Tools</strong> app (iOS/Android).
                  </div>
                )}
              </div>
              {nfcMsg && (
                <div style={{
                  fontSize: 12, fontFamily: fn, padding: '9px 12px', borderRadius: 10,
                  background: (nfcMsg.ok ? C.green : C.orange) + '1A',
                  color: nfcMsg.ok ? C.green : C.orange,
                  border: `1px solid ${(nfcMsg.ok ? C.green : C.orange)}44`,
                }}>
                  {nfcMsg.text}
                </div>
              )}
            </div>
          );
        })()}

        {/* Automated 30-Min Backups & Disaster Recovery Card */}
        {(() => {
          const meta = backupState.backupMeta;
          const isBlocked = meta?.lastStatus === 'corruption_blocked';
          const isHealthy = meta?.lastStatus === 'healthy' && backupState.storageConfigured;
          const badgeLabel = !backupState.storageConfigured
            ? 'Pending Setup'
            : isBlocked
            ? 'Corruption Guard Triggered'
            : isHealthy
            ? 'Healthy (Max 5 Rolling)'
            : 'Ready';
          const badgeColor = !backupState.storageConfigured ? C.orange : isBlocked ? C.red : isHealthy ? C.green : C.sub;
          const lastAt = meta?.lastBackupAt?.toDate ? meta.lastBackupAt.toDate() : (meta?.lastBackupAt ? new Date(meta.lastBackupAt) : null);

          return (
            <div style={{ background: C.s1, border: `1px solid ${isBlocked ? C.red + '66' : C.border}`, borderRadius: 16, padding: '20px', marginBottom: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 13, color: C.sub, fontFamily: fb, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  Automated 30-Min Backups
                </div>
                <span style={{
                  fontSize: 10.5, padding: '4px 10px', borderRadius: 99, fontFamily: fb, fontWeight: 700,
                  background: badgeColor + '20', color: badgeColor, border: `1px solid ${badgeColor}44`,
                }}>
                  {badgeLabel}
                </span>
              </div>

              {!backupState.storageConfigured && (
                <div style={{ fontSize: 12, color: C.orange, background: C.orange + '14', border: `1px solid ${C.orange}44`, borderRadius: 10, padding: '10px 12px', marginBottom: 12, lineHeight: 1.5, fontFamily: fn }}>
                  Automated off-site 30-minute cloud backups are being provisioned for your workspace. Once enabled by platform support, up to 5 rolling CSV snapshots will appear here automatically.
                </div>
              )}

              {isBlocked && meta?.lastError && (
                <div style={{ fontSize: 12, color: C.red, background: C.red + '14', border: `1px solid ${C.red}44`, borderRadius: 10, padding: '10px 12px', marginBottom: 12, lineHeight: 1.5, fontFamily: fn }}>
                  {meta.lastError}
                </div>
              )}

              <div style={{ fontSize: 12, color: C.sub, fontFamily: fn, marginBottom: 12, lineHeight: 1.5 }}>
                {lastAt && !Number.isNaN(lastAt.getTime())
                  ? <>Last backup: <strong style={{ color: C.text }}>{lastAt.toLocaleString('en-IN')}</strong> · Protected members: <strong style={{ color: C.text }}>{meta?.lastHealthyCount ?? 0}</strong></>
                  : 'Every gym gets its own isolated backup folder (max 5 rolling CSV snapshots).'}
              </div>

              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <button
                  type="button"
                  onClick={handleRunBackupNow}
                  disabled={runningBackup || !backupState.storageConfigured}
                  style={{
                    flex: 1, padding: '10px', borderRadius: 10, border: 'none',
                    background: backupState.storageConfigured ? C.accent : C.s2,
                    color: backupState.storageConfigured ? '#111' : C.muted,
                    fontFamily: fb, fontWeight: 700, fontSize: 12,
                    cursor: runningBackup || !backupState.storageConfigured ? 'not-allowed' : 'pointer',
                  }}
                >
                  {runningBackup ? 'Backing up…' : 'Backup Now'}
                </button>
                <button
                  type="button"
                  onClick={loadBackups}
                  disabled={backupState.loading}
                  style={{
                    padding: '10px 14px', borderRadius: 10, background: C.s2,
                    border: `1px solid ${C.border}`, color: C.text,
                    fontFamily: fb, fontWeight: 600, fontSize: 12, cursor: 'pointer',
                  }}
                >
                  Refresh
                </button>
              </div>

              {backupToast && (
                <div style={{
                  fontSize: 12, fontFamily: fn, padding: '9px 12px', borderRadius: 10, marginBottom: 12,
                  background: (backupToast.ok ? C.green : C.red) + '1A',
                  color: backupToast.ok ? C.green : C.red,
                  border: `1px solid ${(backupToast.ok ? C.green : C.red)}44`,
                }}>
                  {backupToast.text}
                </div>
              )}

              {backupState.error && (
                <div style={{ fontSize: 12, color: C.red, fontFamily: fn, marginBottom: 8 }}>{backupState.error}</div>
              )}

              {backupState.loading ? (
                <div style={{ fontSize: 12, color: C.muted, fontFamily: fn }}>Loading snapshots…</div>
              ) : backupState.backups.length === 0 ? (
                <div style={{ fontSize: 12, color: C.muted, fontFamily: fn, padding: '8px 0' }}>
                  No backup snapshots stored yet for this gym.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {backupState.backups.map(b => {
                    const isConfirming = confirmRestoreFile === b.filename;
                    const isRestoring = restoringFile === b.filename;
                    const kb = b.size ? `${Math.max(1, Math.round(b.size / 1024))} KB` : 'CSV';
                    return (
                      <div key={b.filename} style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                        padding: '10px 12px', borderRadius: 10, background: C.bg, border: `1px solid ${C.border}`,
                      }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 11.5, fontFamily: fb, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {b.filename}
                          </div>
                          <div style={{ fontSize: 10.5, color: C.sub, fontFamily: fn }}>{kb}</div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            onClick={() => handleDownloadBackup(b.filename)}
                            style={{ padding: '6px 9px', borderRadius: 8, background: C.s2, border: `1px solid ${C.border}`, color: C.text, fontSize: 11, fontFamily: fb, fontWeight: 600, cursor: 'pointer' }}
                          >
                            Download
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(restoringFile)}
                            onClick={() => handleRestoreBackup(b.filename)}
                            style={{
                              padding: '6px 9px', borderRadius: 8, border: 'none',
                              background: isConfirming ? C.red : C.accent + '22',
                              color: isConfirming ? '#fff' : C.accent,
                              fontSize: 11, fontFamily: fb, fontWeight: 700, cursor: restoringFile ? 'wait' : 'pointer',
                            }}
                          >
                            {isRestoring ? 'Restoring…' : isConfirming ? 'Confirm Restore?' : 'Restore'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })()}

        <button onClick={handleSave} disabled={loading} style={{
          gridColumn: isDesktop ? '1 / -1' : undefined,
          width: '100%', padding: '16px', background: saved ? C.green : C.text,
          border: 'none', borderRadius: 16, color: C.bg, fontFamily: fb, fontWeight: 700,
          fontSize: 16, cursor: 'pointer', transition: 'all 0.3s',
        }}>
          {loading ? 'Saving…' : saved ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}><CheckIcon size={16} color={C.bg} strokeWidth={3} /> Saved Settings!</span> : 'Save Settings'}
        </button>
      </div>

      {/* In-app Fullscreen Static QR Preview Modal */}
      {showPreview && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 600, background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, boxSizing: 'border-box' }} className="msg-anim-fadein">
          <button onClick={() => setShowPreview(false)} style={{ position: 'absolute', top: 'calc(env(safe-area-inset-top, 0px) + 24px)', right: 24, background: 'rgba(255,255,255,0.1)', border: 'none', width: 44, height: 44, borderRadius: '50%', color: '#fff', fontSize: 24, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>×</button>

          <div style={{ background: '#fff', borderRadius: 24, padding: 24, marginBottom: 24, boxShadow: '0 20px 40px rgba(0,0,0,0.4)', textAlign: 'center' }}>
            <div style={{ color: '#111', fontFamily: fb, fontSize: 20, fontWeight: 800, marginBottom: 2 }}>{name || gymName}</div>
            <div style={{ color: '#666', fontFamily: fn, fontSize: 13, marginBottom: 20 }}>Scan at reception to check-in</div>

            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&color=000000&bgcolor=ffffff&qzone=1&data=${encodeURIComponent(`msg-checkin-static:${gymId}`)}`}
              alt="Static QR Code"
              style={{ width: 260, height: 260, display: 'block' }}
            />
          </div>

          <div style={{ display: 'flex', gap: 12, width: '100%', maxWidth: 300 }}>
            <button onClick={() => setShowPreview(false)} style={{ flex: 1, padding: 14, background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 14, color: '#fff', fontFamily: fn, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>Close</button>
            <button onClick={() => {
              setShowPrintView(true);
            }} style={{ flex: 2, padding: 14, background: C.accent, border: 'none', borderRadius: 14, color: '#111', fontFamily: fn, fontWeight: 800, fontSize: 13, cursor: 'pointer', boxShadow: C.accentShadow, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><PrinterIcon size={15} color="#111" />Print QR</button>
          </div>
        </div>
      )}

      {/* Fullscreen Print View Overlay */}
      {/* Fullscreen Print View Overlay */}
      {showWalkInPrint && code && code !== '—' && (() => {
        const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http')
          ? window.location.origin
          : 'https://msg-app-mu.vercel.app';
        const joinUrl = `${origin}/join/${code}`;
        return (
          <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', padding: 24 }}>
            <h2 style={{ color: '#111', marginBottom: 6 }}>{name || gymName}</h2>
            <p style={{ color: '#555', fontSize: 15, marginBottom: 20 }}>New Member? Scan to Join & Pay</p>
            <img src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(joinUrl)}`} style={{ width: 280, height: 280 }} alt="Walk-in QR" />
            <p style={{ marginTop: 18, fontSize: 13, color: '#666' }}>{joinUrl}</p>
            <div style={{ display: 'flex', gap: 12, marginTop: 32 }}>
              <button onClick={() => setShowWalkInPrint(false)} style={{ padding: '12px 22px', borderRadius: 12, background: '#111', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14 }}>
                ← Close
              </button>
              <button onClick={() => window.print()} style={{ padding: '12px 22px', borderRadius: 12, background: '#E53935', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14 }}>
                Print
              </button>
            </div>
          </div>
        );
      })()}

      {showFormPrint && /^https?:\/\//i.test(googleFormUrl.trim()) && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', padding: 24 }}>
          <h2 style={{ color: '#111', marginBottom: 6 }}>{name || gymName}</h2>
          <p style={{ color: '#555', fontSize: 15, marginBottom: 20 }}>New Member? Scan to Register</p>
          <img src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(googleFormUrl.trim())}`} style={{ width: 280, height: 280 }} alt="Google Form QR" />
          <p style={{ marginTop: 18, fontSize: 12, color: '#666', wordBreak: 'break-all', textAlign: 'center', maxWidth: 320 }}>{googleFormUrl.trim()}</p>
          <div style={{ display: 'flex', gap: 12, marginTop: 32 }}>
            <button onClick={() => setShowFormPrint(false)} style={{ padding: '12px 22px', borderRadius: 12, background: '#111', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14 }}>
              ← Close
            </button>
            <button onClick={() => window.print()} style={{ padding: '12px 22px', borderRadius: 12, background: '#E53935', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <PrinterIcon size={15} color="#fff" />Print
            </button>
          </div>
        </div>
      )}

      {showNfcPrint && code && code !== '—' && (() => {
        const origin = typeof window !== 'undefined' && window.location.origin.startsWith('http')
          ? window.location.origin
          : 'https://msg-app-mu.vercel.app';
        const startUrl = `${origin}/start/${code}`;
        return (
          <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif', padding: 24 }}>
            <h2 style={{ color: '#111', marginBottom: 6 }}>{name || gymName}</h2>
            <p style={{ color: '#555', fontSize: 15, marginBottom: 20 }}>Tap NFC or Scan QR to Get the Member App</p>
            <img src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(startUrl)}`} style={{ width: 280, height: 280 }} alt="NFC Onboarding QR" />
            <p style={{ marginTop: 18, fontSize: 14, fontWeight: 'bold', color: '#111' }}>Gym Verification Code: {code}</p>
            <p style={{ marginTop: 4, fontSize: 12, color: '#666' }}>{startUrl}</p>
            <div style={{ display: 'flex', gap: 12, marginTop: 32 }}>
              <button onClick={() => setShowNfcPrint(false)} style={{ padding: '12px 22px', borderRadius: 12, background: '#111', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14 }}>
                ← Close
              </button>
              <button onClick={() => window.print()} style={{ padding: '12px 22px', borderRadius: 12, background: '#E53935', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <PrinterIcon size={15} color="#fff" />Print
              </button>
            </div>
          </div>
        );
      })()}

      {showPrintView && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif' }}>
          <h2 style={{ color: '#111', marginBottom: 20 }}>{name || gymName} Attendance QR Code</h2>
          <img src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=msg-checkin-static:${gymId}`} style={{ width: 300, height: 300 }} alt="QR Code" />
          <p style={{ marginTop: 20, fontSize: 14, color: '#666' }}>Scan to Check In</p>
          <div style={{ display: 'flex', gap: 16, marginTop: 40 }}>
            <button onClick={() => setShowPrintView(false)} style={{ padding: '14px 24px', borderRadius: 12, background: '#111', color: '#fff', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14 }}>
              ← Close / Go Back
            </button>
            <button onClick={() => window.print()} style={{ padding: '14px 24px', borderRadius: 12, background: C.accent, color: '#111', border: 'none', cursor: 'pointer', fontWeight: 'bold', fontSize: 14 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><PrinterIcon size={15} color="#111" />Print Page</span>
            </button>
          </div>
        </div>
      )}
      <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
    </div>
  );
}
