import { useState, useEffect } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import { useIsDesktop } from '../shared/useIsDesktop.js';
import { LegalModal, LegalFooterLinks } from './LegalPages.jsx';
import {
  CheckCircleIcon,
  CreditCardIcon,
  ShieldLockIcon,
  WarningIcon,
  AnimatedSpinner,
  DumbbellIcon,
} from '../components/visuals/index.js';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

export default function WalkInJoinPage({ code }) {
  const isDesktop = useIsDesktop();
  const [loading, setLoading] = useState(true);
  const [gym, setGym] = useState(null);
  const [loadError, setLoadError] = useState('');

  // 5-field form state (Name, WhatsApp, Plan, Start Date, Fees)
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [planId, setPlanId] = useState('');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Step 2: Payment & Owner Notification
  const [registration, setRegistration] = useState(null);
  const [notifying, setNotifying] = useState(false);
  const [notifyResult, setNotifyResult] = useState(null);
  const [paymentRef, setPaymentRef] = useState('');
  const [legalPage, setLegalPage] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    fetch(`${API_URL}/api/public/gym/${encodeURIComponent(code)}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'Gym not found.');
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setGym(data);
        if (Array.isArray(data.plans) && data.plans.length > 0) {
          setPlanId(data.plans[0].id);
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message || 'Unable to load gym details.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [code]);

  const selectedPlan = gym?.plans?.find(p => p.id === planId) || null;
  const fees = selectedPlan ? Number(selectedPlan.price) || 0 : 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    const digits = phone.replace(/\D/g, '');
    if (name.trim().length < 2) { setFormError('Please enter your full name.'); return; }
    if (digits.length < 10 || digits.length > 15) { setFormError('Please enter a valid 10-digit WhatsApp number.'); return; }
    if (!selectedPlan) { setFormError('Please select a membership plan.'); return; }

    setSubmitting(true);
    try {
      const r = await fetch(`${API_URL}/api/public/walkin-register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          name: name.trim(),
          phone: digits,
          planId: selectedPlan.id,
          startDate,
          whatsappOptIn,
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Registration failed. Please try again.');
      setRegistration(data);
    } catch (err) {
      setFormError(err?.message || 'Could not submit registration.');
    }
    setSubmitting(false);
  };

  const handlePaidNotify = async () => {
    if (!registration || notifying) return;
    setNotifying(true);
    setNotifyResult(null);
    try {
      const r = await fetch(`${API_URL}/api/public/walkin-paid-notify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gymId: gym.gymId,
          memberDocId: registration.memberDocId,
          receiptToken: registration.receiptToken,
          paymentRef: paymentRef.trim(),
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || 'Could not notify gym owner.');
      setNotifyResult({ ok: true, data });
    } catch (err) {
      setNotifyResult({ ok: false, error: err?.message || 'Notification failed.' });
    }
    setNotifying(false);
  };

  const upiUri = registration?.upiId
    ? `upi://pay?pa=${encodeURIComponent(registration.upiId)}&pn=${encodeURIComponent(registration.gymName || 'Gym')}&am=${encodeURIComponent(String(registration.amount))}&cu=INR&tn=${encodeURIComponent(`${registration.planName} - ${name.trim()}`)}`
    : '';

  const pageShell = (children) => (
    <div style={{
      minHeight: '100dvh',
      background: C.bg || '#0a0a0a',
      color: C.text || '#fff',
      fontFamily: fn || 'system-ui, sans-serif',
      display: 'flex',
      justifyContent: 'center',
      alignItems: isDesktop ? 'center' : 'flex-start',
      padding: isDesktop ? '40px 24px' : 'max(24px, env(safe-area-inset-top, 24px)) 16px max(32px, env(safe-area-inset-bottom, 24px))',
      boxSizing: 'border-box',
    }}>
      <div style={{ width: '100%', maxWidth: isDesktop ? 520 : 420, boxShadow: isDesktop ? C.elevShadow : 'none', borderRadius: isDesktop ? 24 : 0 }}>
        {children}
        <LegalFooterLinks onOpen={setLegalPage} compact style={{ marginTop: 18, paddingBottom: 8 }} />
      </div>
      <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
    </div>
  );

  if (loading) {
    return pageShell(
      <div style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
        <AnimatedSpinner size={36} color={C.accent} />
        <div style={{ fontSize: 14, color: C.sub }}>Loading gym registration…</div>
      </div>
    );
  }

  if (loadError) {
    return pageShell(
      <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 20, padding: '32px 24px', textAlign: 'center', marginTop: 48 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}><WarningIcon size={40} color={C.red} /></div>
        <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 800, marginBottom: 8 }}>Invalid Gym QR</div>
        <div style={{ fontSize: 13, color: C.sub, lineHeight: 1.5 }}>{loadError}</div>
      </div>
    );
  }

  if (registration) {
    return pageShell(
      <div>
        <div style={{ textAlign: 'center', marginBottom: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}>
            <CheckCircleIcon size={48} color={C.green} />
          </div>
          <div style={{ fontFamily: fb, fontSize: 22, fontWeight: 800 }}>Details Saved!</div>
          <div style={{ fontSize: 13, color: C.sub, marginTop: 4 }}>
            Complete payment below for <strong style={{ color: C.text }}>{registration.gymName}</strong>
          </div>
        </div>

        {/* Receipt Summary */}
        <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: 18, marginBottom: 16 }}>
          {registration.memberCode && (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
              <span style={{ fontSize: 13, color: C.sub }}>Member ID</span>
              <strong style={{ fontSize: 14, fontFamily: fb, color: C.accent }}>{registration.memberCode}</strong>
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
            <span style={{ fontSize: 13, color: C.sub }}>Member Name</span>
            <strong style={{ fontSize: 14, fontFamily: fb }}>{name.trim()}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
            <span style={{ fontSize: 13, color: C.sub }}>Membership Plan</span>
            <strong style={{ fontSize: 14, fontFamily: fb }}>{registration.planName}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${C.border}` }}>
            <span style={{ fontSize: 13, color: C.sub }}>Validity</span>
            <strong style={{ fontSize: 13, fontFamily: fb }}>{registration.startDate} → {registration.endDate}</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0 2px', alignItems: 'baseline' }}>
            <span style={{ fontSize: 13, color: C.sub }}>Amount Due</span>
            <strong style={{ fontSize: 26, fontFamily: fb, fontWeight: 800, color: C.accent }}>₹{Number(registration.amount).toLocaleString('en-IN')}</strong>
          </div>
        </div>

        {/* Option 1: Razorpay Auto-Activate Payment Link */}
        {registration.paymentLinkUrl && (
          <a
            href={registration.paymentLinkUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              width: '100%', padding: '15px', borderRadius: 14, marginBottom: 14,
              background: C.accent, color: '#111', textDecoration: 'none',
              fontFamily: fb, fontWeight: 800, fontSize: 15, boxSizing: 'border-box',
            }}
          >
            <CreditCardIcon size={18} color="#111" />
            <span>Pay ₹{Number(registration.amount).toLocaleString('en-IN')} via UPI (Auto-Activate)</span>
          </a>
        )}

        {/* Option 2: Direct Gym UPI QR */}
        {upiUri && (
          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 18, padding: 18, marginBottom: 14, textAlign: 'center' }}>
            <div style={{ fontSize: 13, fontFamily: fb, fontWeight: 700, marginBottom: 4 }}>Scan & Pay via UPI</div>
            <div style={{ fontSize: 12, color: C.sub, marginBottom: 14 }}>Use GPay, PhonePe, or Paytm · {registration.upiId}</div>
            <div style={{ background: '#fff', padding: 12, borderRadius: 14, display: 'inline-block', marginBottom: 12 }}>
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiUri)}`}
                alt="UPI Payment QR"
                style={{ width: 200, height: 200, display: 'block' }}
              />
            </div>
            <a
              href={upiUri}
              style={{
                display: 'block', width: '100%', padding: '11px', borderRadius: 10,
                background: C.s2, border: `1px solid ${C.border}`, color: C.text,
                textDecoration: 'none', fontFamily: fb, fontWeight: 700, fontSize: 13, marginBottom: 10, boxSizing: 'border-box',
              }}
            >
              Open UPI App Directly
            </a>
            <input
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              placeholder="UTR / Reference ID (optional)"
              style={{
                width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`,
                borderRadius: 10, padding: '10px 12px', color: C.text, fontSize: 13, fontFamily: fn, outline: 'none',
              }}
            />
          </div>
        )}

        {/* Notify Gym Owner Button (instant WhatsApp + Push alert with Name, Amount, Plan) */}
        <button
          type="button"
          disabled={notifying || notifyResult?.ok}
          onClick={handlePaidNotify}
          style={{
            width: '100%', padding: '15px', borderRadius: 14, border: 'none',
            background: notifyResult?.ok ? C.green : C.green + 'DD',
            color: '#111', fontFamily: fb, fontWeight: 800, fontSize: 14,
            cursor: notifying || notifyResult?.ok ? 'default' : 'pointer',
            marginBottom: 10,
          }}
        >
          {notifying ? 'Notifying Gym Owner…' : notifyResult?.ok ? 'Owner Notified!' : "I've Paid via QR — Notify Gym Owner"}
        </button>

        {notifyResult?.ok && (
          <div style={{ fontSize: 12, color: C.green, textAlign: 'center', marginBottom: 12, lineHeight: 1.5 }}>
            Payment alert sent to {registration.gymName} with your name, ₹{Number(registration.amount).toLocaleString('en-IN')}, and {registration.planName}.
          </div>
        )}
        {notifyResult?.error && (
          <div style={{ fontSize: 12, color: C.red, textAlign: 'center', marginBottom: 12 }}>
            {notifyResult.error}
          </div>
        )}

        {/* 100% Free Fallback: Direct WhatsApp message link to owner */}
        {registration.ownerWhatsAppLink && (
          <a
            href={registration.ownerWhatsAppLink}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              width: '100%', padding: '13px', borderRadius: 14,
              background: C.s1, border: `1px solid ${C.green}66`, color: C.green,
              textDecoration: 'none', fontFamily: fb, fontWeight: 700, fontSize: 13, boxSizing: 'border-box',
            }}
          >
            Send Payment Receipt on WhatsApp
          </a>
        )}
      </div>
    );
  }

  return pageShell(
    <div>
      <div style={{ textAlign: 'center', marginBottom: 24 }}>
        <div style={{
          width: 56, height: 56, borderRadius: 16, background: C.accent + '22',
          border: `1px solid ${C.accent}44`, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          marginBottom: 12,
        }}>
          <DumbbellIcon size={28} color={C.accent} />
        </div>
        <div style={{ fontFamily: fb, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em' }}>{gym?.name || 'Join Gym'}</div>
        <div style={{ fontSize: 13, color: C.sub, marginTop: 4 }}>Quick membership registration & payment</div>
      </div>

      <form onSubmit={handleSubmit} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 22, padding: 20 }}>
        {/* 1. Name */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>1. Full Name</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Rahul Sharma"
            required
            style={{ width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '13px 14px', color: C.text, fontSize: 15, fontFamily: fn, outline: 'none' }}
          />
        </div>

        {/* 2. WhatsApp Number */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>2. WhatsApp Number</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <div style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '13px 12px', color: C.sub, fontSize: 14, fontFamily: fb, fontWeight: 700 }}>+91</div>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/[^0-9]/g, '').slice(0, 12))}
              placeholder="9876543210"
              required
              style={{ flex: 1, boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '13px 14px', color: C.text, fontSize: 15, fontFamily: fn, outline: 'none' }}
            />
          </div>
        </div>

        {/* 3. Plan */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ display: 'block', fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>3. Membership Plan</label>
          {(!gym?.plans || gym.plans.length === 0) ? (
            <div style={{ padding: 14, background: C.bg, borderRadius: 12, border: `1px dashed ${C.border}`, fontSize: 13, color: C.sub, textAlign: 'center' }}>
              No plans available right now. Please ask the front desk.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {gym.plans.map((p) => {
                const active = p.id === planId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPlanId(p.id)}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '13px 14px', borderRadius: 12, cursor: 'pointer', textAlign: 'left',
                      background: active ? C.accent + '1A' : C.bg,
                      border: `1.5px solid ${active ? C.accent : C.border}`,
                    }}
                  >
                    <div>
                      <div style={{ fontFamily: fb, fontSize: 14, fontWeight: 700, color: active ? C.accent : C.text }}>{p.name}</div>
                      <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>{p.durationDays} days</div>
                    </div>
                    <div style={{ fontFamily: fb, fontSize: 17, fontWeight: 800, color: active ? C.accent : C.text }}>₹{Number(p.price).toLocaleString('en-IN')}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. Start Date & 5. Fees */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 20 }}>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>4. Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
              style={{ width: '100%', boxSizing: 'border-box', background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 10px', color: C.text, fontSize: 13, fontFamily: fn, outline: 'none' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.sub, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 6 }}>5. Fees</label>
            <div style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px', fontFamily: fb, fontSize: 16, fontWeight: 800, color: C.accent }}>
              ₹{fees.toLocaleString('en-IN')}
            </div>
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 16, cursor: 'pointer', fontSize: 12, color: C.sub, lineHeight: 1.45 }}>
          <input
            type="checkbox"
            checked={whatsappOptIn}
            onChange={(e) => setWhatsappOptIn(e.target.checked)}
            style={{ marginTop: 2, accentColor: C.accent, width: 16, height: 16, flexShrink: 0 }}
          />
          <span>I agree to receive membership renewal reminders on WhatsApp. Reply STOP to opt out.</span>
        </label>

        {formError && (
          <div style={{ background: C.red + '18', border: `1px solid ${C.red}44`, borderRadius: 10, padding: '10px 12px', fontSize: 12, color: C.red, marginBottom: 14 }}>
            {formError}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !selectedPlan}
          style={{
            width: '100%', padding: '15px', borderRadius: 14, border: 'none',
            background: selectedPlan ? C.accent : C.s3,
            color: selectedPlan ? '#111' : C.muted,
            fontFamily: fb, fontWeight: 800, fontSize: 15,
            cursor: submitting || !selectedPlan ? 'not-allowed' : 'pointer',
          }}
        >
          {submitting ? 'Registering…' : `Continue to Pay ₹${fees.toLocaleString('en-IN')} →`}
        </button>

        <div style={{ marginTop: 14, fontSize: 11, color: C.muted, textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
          <ShieldLockIcon size={12} color={C.muted} />
          <span>Instant confirmation sent to gym owner & your WhatsApp</span>
        </div>
      </form>
    </div>
  );
}
