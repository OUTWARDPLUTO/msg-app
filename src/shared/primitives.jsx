import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C, fn, fb } from './theme.js';
import { useIsDesktop } from './useIsDesktop.js';

// ─── UserAvatar ───────────────────────────────────────────────────────────────
// Renders a circular avatar with the user's profile photo.
// Falls back to initials if photo is missing or fails to load.
// referrerPolicy="no-referrer" is required for Google profile photos in Android
// WebView — Capacitor runs at https://localhost and the Referer header causes
// lh3.googleusercontent.com to block the request.
export function UserAvatar({ user, size = 36, fontSize = 12 }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = (user?.name || user?.email || '?')
    .split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const showImg = user?.photo && !imgFailed;

  return (
    <div style={{
      width: size, height: size, borderRadius: '50%',
      background: C.accent, overflow: 'hidden', flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontFamily: fn, fontSize, fontWeight: 800, color: '#111',
    }}>
      {showImg ? (
        <img
          src={user.photo}
          alt=""
          referrerPolicy="no-referrer"
          crossOrigin="anonymous"
          onError={() => setImgFailed(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : initials}
    </div>
  );
}

// ─── Card ─────────────────────────────────────────────────────────────────────
export const Card = ({ children, style: s = {}, onClick, className: c = '' }) => {
  const dk = !(C.isLight);
  return (
    <div
      onClick={onClick}
      className={`msg-card-scale ${c}`}
      style={{
        background: dk ? 'rgba(22,22,22,0.72)' : 'rgba(255,255,255,0.82)',
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
        border: `1px solid ${dk ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.06)'}`,
        borderRadius: 20,
        padding: 16,
        boxShadow: dk ? '0 4px 24px rgba(0,0,0,0.4)' : '0 4px 16px rgba(0,0,0,0.05)',
        cursor: onClick ? 'pointer' : 'default',
        ...s,
      }}
    >
      {children}
    </div>
  );
};

// ─── Tag ──────────────────────────────────────────────────────────────────────
export const Tag = ({ label, active, color, onClick }) => (
  <button
    onClick={onClick}
    className="msg-card-scale"
    style={{
      background: active ? (color || C.accent) : 'transparent',
      color: active ? '#111111' : C.sub,
      border: `1px solid ${active ? (color || C.accent) : C.border}`,
      borderRadius: 24, padding: '7px 16px', fontSize: 11, fontFamily: fb,
      fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase',
      cursor: 'pointer', whiteSpace: 'nowrap',
      boxShadow: active ? C.accentShadow : 'none',
    }}
  >
    {label}
  </button>
);

// ─── Label ────────────────────────────────────────────────────────────────────
export const Lbl = ({ text, style: s = {} }) => (
  <div style={{
    color: C.sub, fontSize: 10, fontFamily: fb, fontWeight: 700,
    letterSpacing: '0.08em', textTransform: 'uppercase', ...s,
  }}>
    {text}
  </div>
);

// ─── Section Header ───────────────────────────────────────────────────────────
export const Hd = ({ t, s: sub }) => (
  <div style={{ padding: '24px 20px 12px' }}>
    <div style={{
      fontFamily: fn, fontSize: 28, fontWeight: 800, color: C.text,
      lineHeight: 1.1, letterSpacing: '-0.02em',
    }}>
      {t}
    </div>
    {sub && (
      <div style={{ color: C.sub, fontSize: 13, marginTop: 4, fontWeight: 400 }}>
        {sub}
      </div>
    )}
  </div>
);

// ─── Modal Shell ──────────────────────────────────────────────────────────────
export function ModalShell({ title, onClose, children }) {
  const isDesktop = useIsDesktop();

  const inner = (
    <>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 14,
        padding: isDesktop ? '18px 24px 14px' : '16px 20px 12px',
        borderBottom: `1px solid ${C.border}`, flexShrink: 0,
      }}>
        <button
          onClick={onClose}
          className="msg-press"
          style={{
            background: C.s3, border: 'none', width: 34, height: 34,
            borderRadius: '50%', color: C.sub, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            {isDesktop ? (
              <>
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </>
            ) : (
              <polyline points="15 18 9 12 15 6" />
            )}
          </svg>
        </button>
        <div style={{ fontFamily: fn, fontSize: isDesktop ? 22 : 28, fontWeight: isDesktop ? 800 : 400, color: C.text, letterSpacing: isDesktop ? '-0.01em' : '0.06em', lineHeight: 1 }}>
          {title}
        </div>
      </div>
      <div className="msg-scroll" style={{ flex: 1, overflowY: 'auto' }}>
        {children}
      </div>
    </>
  );

  const content = isDesktop ? (
    <div
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 9999,
        background: 'rgba(0,0,0,0.65)',
        backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 24, boxSizing: 'border-box',
      }}
    >
      <div
        className="msg-scale-up"
        style={{
          width: '100%', maxWidth: 580, maxHeight: '88vh',
          borderRadius: 24, background: C.bg,
          border: `1px solid ${C.border}`, boxShadow: C.elevShadow,
          overflow: 'hidden', display: 'flex', flexDirection: 'column',
        }}
      >
        {inner}
      </div>
    </div>
  ) : (
    <div className="msg-apple-sheet" style={{
      position: 'fixed', inset: 0, zIndex: 9999,
      paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)',
      display: 'flex', flexDirection: 'column', overflowY: 'auto',
      background: C.bg,
    }}>
      {inner}
    </div>
  );
  return createPortal(content, document.body);
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
export function Skeleton({ width = '100%', height = 20, borderRadius = 8, style = {}, stagger = 0, circle = false }) {
  return (
    <div 
      className={`msg-skeleton-dark ${stagger ? `msg-stagger-${stagger}` : ''}`} 
      style={{ 
        width, 
        height, 
        borderRadius: circle ? '50%' : borderRadius, 
        flexShrink: 0,
        ...style 
      }} 
    />
  );
}

// ─── Spinner ──────────────────────────────────────────────────────────────────
export function Spinner({ text = 'Loading…' }) {
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', height: '60vh', gap: 16,
    }}>
      <div style={{
        width: 44, height: 44, borderRadius: '50%',
        border: `3px solid ${C.s4}`, borderTopColor: C.accent,
        animation: 'spin 0.8s linear infinite',
      }} />
      <div style={{ color: C.sub, fontSize: 13 }}>{text}</div>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}

// ─── Engagement Score Ring ────────────────────────────────────────────────────
export function ScoreRing({ score = 0, size = 64, strokeWidth = 6 }) {
  const r = (size - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const dash = (score / 100) * circ;
  const color = score >= 70 ? C.green : score >= 40 ? C.accent : C.red;
  const half = size / 2;
  return (
    <svg width={size} height={size} style={{ display: 'block', overflow: 'visible' }}>
      <circle cx={half} cy={half} r={r} fill="none" stroke={C.s4} strokeWidth={strokeWidth}
        transform={`rotate(-90 ${half} ${half})`} />
      <circle
        cx={half} cy={half} r={r} fill="none"
        stroke={color} strokeWidth={strokeWidth}
        strokeDasharray={`${dash} ${circ - dash}`}
        strokeLinecap="round"
        transform={`rotate(-90 ${half} ${half})`}
        style={{ transition: 'stroke-dasharray 0.6s ease' }}
      />
      <text
        x={half} y={half} textAnchor="middle" dominantBaseline="central"
        style={{ fill: color, fontSize: size * 0.28, fontWeight: 800, fontFamily: fn }}
      >
        {score}
      </text>
    </svg>
  );
}

// ─── Status Badge ─────────────────────────────────────────────────────────────
export function StatusBadge({ status }) {
  const map = {
    active:    { bg: C.green  + '20', color: C.green,  label: 'Active' },
    'at-risk': { bg: C.orange + '20', color: C.orange, label: 'At Risk' },
    inactive:  { bg: C.red    + '20', color: C.red,    label: 'Inactive' },
  };
  const s = map[status] || map.active;
  return (
    <span style={{
      background: s.bg, color: s.color,
      fontSize: 9, fontFamily: fb, fontWeight: 700,
      textTransform: 'uppercase', letterSpacing: '0.06em',
      padding: '3px 8px', borderRadius: 20,
    }}>
      {s.label}
    </span>
  );
}

// ─── Settings Toggle + Row ────────────────────────────────────────────────────
export function SettingsToggle({ on, onTap }) {
  return (
    <div
      onClick={onTap}
      style={{
        width: 48, height: 28, borderRadius: 14,
        background: on ? C.accent : (C.isLight ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.12)'), cursor: 'pointer',
        position: 'relative', transition: 'background 0.28s cubic-bezier(.22,.68,0,1.2)', flexShrink: 0,
      }}
    >
      <div style={{
        position: 'absolute', top: 4, left: on ? 24 : 4,
        width: 20, height: 20, borderRadius: '50%',
        background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.3)', transition: 'left 0.28s cubic-bezier(.22,.68,0,1.2)',
      }} />
    </div>
  );
}

export function SettingsRow({ label, sub, on, onTap }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '14px 0', borderBottom: `1px solid ${C.border}`,
    }}>
      <div>
        <div style={{ fontSize: 14, color: C.text, fontWeight: 500 }}>{label}</div>
        {sub && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{sub}</div>}
      </div>
      <SettingsToggle on={on} onTap={onTap} />
    </div>
  );
}
