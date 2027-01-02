import { useState, useEffect } from 'react';
import { C, fn, fb, MC } from '../shared/theme.js';
import {
  ProductCategoryIcon,
  PaymentMethodIcon,
  EmptyStoreIllustration,
  AnimatedSpinner,
  LocationPinIcon,
  CreditCardIcon,
  WarningIcon,
  ClockIcon,
  CheckCircleIcon,
  CheckIcon,
} from '../components/visuals/index.js';
import { AnatomicalFigure } from '../AnatomicalFigure';
import { Card, Tag, Lbl, ExCard } from './primitives.jsx';
import { EX } from './constants.js';
import { LegalModal, LegalFooterLinks } from '../public/LegalPages.jsx';

// ── Inline Hd to avoid import chain failures on Android WebView ───────────────
const Hd = ({ t, s: sub }) => (
  <div style={{ padding: '24px 20px 12px' }}>
    <div style={{ fontFamily: fn, fontSize: 28, fontWeight: 800, color: C.text, lineHeight: 1.1, letterSpacing: '-0.02em' }}>{t}</div>
    {sub && <div style={{ color: C.sub, fontSize: 13, marginTop: 4, fontWeight: 400 }}>{sub}</div>}
  </div>
);
// ─── Attendance Heat Map (30-Day Grid) ─────────────────────────────────────────
// Renders a static, non-scrollable 10 columns × 3 rows grid representing the last 30 days
export function AttendanceHeatMap({ uid, gymId }) {
  const [checkInDates, setCheckInDates] = useState(new Set());
  const [loading, setLoading] = useState(true);
  const [streak, setStreak] = useState(0);
  const [totalCheckIns, setTotalCheckIns] = useState(0);

  useEffect(() => {
    if (!uid || !gymId || gymId === 'demo-gym') { setLoading(false); return; }
    (async () => {
      try {
        const db = await import('../shared/firebase.js').then(m => m.getFBFirestore());
        const thirtyDaysAgo = new Date(Date.now() - 31 * 86400000).toISOString().split('T')[0];
        const snap = await db.collection(`attendance/${gymId}/logs`)
          .where('uid', '==', uid)
          .where('date', '>=', thirtyDaysAgo)
          .get();
        const dates = new Set(snap.docs.map(d => d.data().date));
        setCheckInDates(dates);
        setTotalCheckIns(dates.size);
        // Calculate current streak
        let s = 0;
        let d = new Date();
        while (true) {
          const key = d.toISOString().split('T')[0];
          if (dates.has(key)) { s++; d = new Date(d.getTime() - 86400000); }
          else break;
        }
        setStreak(s);
      } catch (e) { console.warn('HeatMap load:', e.message); }
      setLoading(false);
    })();
  }, [uid, gymId]);

  const cellColor = (day) => {
    if (!day.hasCheckIn) return C.s4;
    if (day.isToday) return C.accent;
    return C.accent + 'BB';
  };

  if (loading) return null;

  // Build the list of last 30 days
  const daysList = [];
  const now = new Date();
  now.setHours(0,0,0,0);
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000);
    const key = d.toISOString().split('T')[0];
    daysList.push({
      date: d,
      key: key,
      hasCheckIn: checkInDates.has(key),
      isToday: key === now.toISOString().split('T')[0]
    });
  }

  return (
    <div style={{ padding: '14px 16px 0' }}>
      <Card style={{ padding: '14px 14px 12px', overflow: 'hidden' }}>
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div>
            <Lbl text="Attendance (Last 30 Days)" style={{ marginBottom: 2 }} />
            <div style={{ fontSize: 10, color: C.muted }}>{totalCheckIns} check-in{totalCheckIns !== 1 ? 's' : ''} recorded</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontFamily: fn, fontSize: 18, fontWeight: 800, color: C.accent, lineHeight: 1 }}>{streak}</div>
            <div style={{ fontSize: 8, color: C.muted, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', marginTop: 2 }}>Streak</div>
          </div>
        </div>

        {/* 10 columns × 3 rows static grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: 6, marginBottom: 12 }}>
          {daysList.map((day, i) => (
            <div key={i} className="msg-card-scale" title={`${day.key}${day.hasCheckIn ? ' (Checked In)' : ' (Absent)'}`} style={{
              aspectRatio: '1', borderRadius: 6,
              background: cellColor(day),
              boxShadow: day.isToday && day.hasCheckIn ? `0 0 6px ${C.accent}88` : 'none',
              border: day.isToday ? `1.5px solid ${C.accent}` : `1px solid ${C.border}`,
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              cursor: 'pointer', position: 'relative'
            }}>
              <span style={{
                fontSize: 8, fontFamily: fb, fontWeight: 800,
                color: day.hasCheckIn ? '#111' : C.muted
              }}>
                {day.date.getDate()}
              </span>
            </div>
          ))}
        </div>

        {/* Legend */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: C.s4 }} />
            <span style={{ fontSize: 8, color: C.muted, fontFamily: fb }}>Absent</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: C.accent }} />
            <span style={{ fontSize: 8, color: C.muted, fontFamily: fb }}>Checked In</span>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ─── Store Section (Member View) ──────────────────────────────────────────────
const CAT_ICONS_M = { Protein: 'Protein', Creatine: 'Creatine', Vitamins: 'Vitamins', 'Pre-Workout': 'Pre-Workout', BCAA: 'BCAA', 'Fat Burner': 'Fat Burner', Accessories: 'Accessories', Other: 'Other' };
const PAYMENT_METHODS = [
  { key: 'qr', label: 'Scan & Pay', sub: 'Scan QR at the counter' },
  { key: 'razorpay', label: 'Online Pay', sub: 'Pay via Razorpay' },
  { key: 'bank', label: 'Bank Transfer', sub: 'Direct bank transfer' },
];

export default function StoreSection({ gymId, user, setBackHandler }) {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterCat, setFilterCat] = useState('All');
  const [selected, setSelected] = useState(null);
  const [gymInfo, setGymInfo] = useState(null);

  useEffect(() => {
    if (selected && setBackHandler) {
      setBackHandler(() => () => {
        setSelected(null);
        return true;
      });
    } else if (setBackHandler) {
      setBackHandler(null);
    }
    return () => { if (setBackHandler) setBackHandler(null); };
  }, [selected, setBackHandler]);

  useEffect(() => {
    if (!gymId) { setLoading(false); return; }
    (async () => {
      try {
        const db = await import('../shared/firebase.js').then(m => m.getFBFirestore());
        const [prodSnap, gymSnap] = await Promise.all([
          db.collection(`gyms/${gymId}/store_products`).orderBy('createdAt', 'desc').get(),
          db.doc(`gyms/${gymId}`).get(),
        ]);
        setProducts(prodSnap.docs.map(d => ({ id: d.id, ...d.data() })));
        if (gymSnap.exists) setGymInfo(gymSnap.data());
      } catch (e) { console.warn('Store load:', e.message); }
      setLoading(false);
    })();
  }, [gymId]);

  const cats = ['All', ...([...new Set(products.map(p => p.category))].filter(Boolean))];
  const filtered = filterCat === 'All' ? products : products.filter(p => p.category === filterCat);

  if (loading) return (
    <div style={{ padding: '40px 0', textAlign: 'center' }}>
      <div style={{ display: 'flex', justifyContent: 'center' }}><AnimatedSpinner size={32} color={C.accent} /></div>
    </div>
  );

  if (selected) {
    return <ProductDetailSheet product={selected} gymId={gymId} user={user} gymInfo={gymInfo} onClose={() => setSelected(null)} />;
  }

  return (
    <div style={{ paddingBottom: 24 }}>
      {/* Header */}
      <Hd t="Gym Store" s={`${gymInfo?.name || 'Your Gym'} · Supplements & More`} />

      {/* Category filter */}
      {cats.length > 1 && (
        <div style={{ padding: '0 16px', marginBottom: 14, display: 'flex', gap: 7, overflowX: 'auto' }}>
          {cats.map(c => (
            <button key={c} onClick={() => setFilterCat(c)} style={{
              padding: '6px 14px', borderRadius: 20, whiteSpace: 'nowrap', flexShrink: 0,
              background: filterCat === c ? C.accent + '20' : C.s2,
              border: `1px solid ${filterCat === c ? C.accent : C.border}`,
              color: filterCat === c ? C.accent : C.sub,
              fontSize: 11, fontFamily: fn, fontWeight: 700, cursor: 'pointer',
            }}>
              {c !== 'All' ? (CAT_ICONS_M[c] || '') + ' ' : ''}{c}
            </button>
          ))}
        </div>
      )}

      {filtered.length === 0 ? (
        <div style={{ padding: '48px 24px', textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}><EmptyStoreIllustration size={80} /></div>
          <div style={{ fontFamily: fn, fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 6 }}>
            {products.length === 0 ? 'No products yet' : 'No products in this category'}
          </div>
          <div style={{ fontSize: 13, color: C.muted, lineHeight: 1.55 }}>
            {products.length === 0
              ? 'Your gym owner hasn\'t listed any products yet. Check back soon!'
              : 'Try a different category.'}
          </div>
        </div>
      ) : (
        <div style={{ padding: '0 16px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {filtered.map(p => (
            <button key={p.id} onClick={() => setSelected(p)} style={{
              background: !C.isLight ? 'rgba(26, 26, 26, 0.40)' : 'rgba(255, 255, 255, 0.45)',
              backdropFilter: 'blur(20px)',
              WebkitBackdropFilter: 'blur(20px)',
              border: `1px solid ${!C.isLight ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)'}`,
              borderRadius: 16,
              overflow: 'hidden', cursor: 'pointer', textAlign: 'left', padding: 0,
              transition: 'border-color 0.2s, transform 0.15s',
            }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = C.accent + '55'; e.currentTarget.style.transform = 'scale(1.02)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.transform = 'scale(1)'; }}
            >
              {/* Image */}
              <div style={{ width: '100%', aspectRatio: '1', background: C.s3, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderBottom: `1px solid ${C.border}` }}>
                {p.imageUrl
                  ? <img src={p.imageUrl} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { e.currentTarget.style.display = 'none'; }} />
                  : <ProductCategoryIcon category={p.category} size={36} color={C.accent} />
                }
              </div>
              {/* Info */}
              <div style={{ padding: '10px 10px 12px' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: C.text, lineHeight: 1.3, marginBottom: 4, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                  {p.name}
                </div>
                <div style={{ fontFamily: fn, fontSize: 15, fontWeight: 800, color: C.accent, marginBottom: 5 }}>
                  ₹{p.price?.toLocaleString?.()}
                </div>
                <div style={{
                  display: 'inline-flex', padding: '2px 7px', borderRadius: 5, fontSize: 8,
                  fontFamily: fb, fontWeight: 700, whiteSpace: 'nowrap',
                  background: p.inStock ? C.green + '18' : C.red + '18',
                  color: p.inStock ? C.green : C.red,
                  border: `1px solid ${p.inStock ? C.green + '33' : C.red + '33'}`,
                }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ width: 6, height: 6, borderRadius: '50%', background: p.inStock ? C.green : C.red, display: 'inline-block' }} />
                    {p.inStock ? 'IN STOCK' : 'OUT OF STOCK'}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Product Detail Sheet ─────────────────────────────────────────────────────
function ProductDetailSheet({ product, gymId, user, gymInfo, onClose }) {
  const [payMethod, setPayMethod] = useState('qr');
  const [quantity, setQuantity] = useState(1);
  const [placing, setPlacing] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [placedOrder, setPlacedOrder] = useState(null);
  const [legalPage, setLegalPage] = useState(null);

  const unitPrice = Number(product.price) || 0;
  const totalAmount = unitPrice * quantity;

  const handlePlaceOrder = async () => {
    if (!gymId || !user?.uid || user.uid === 'demo') {
      setOrderError('Please sign in with your member account to reserve an order.');
      return;
    }
    if (unitPrice <= 0) {
      setOrderError('Invalid product price. Please contact the gym desk.');
      return;
    }
    setPlacing(true);
    setOrderError('');
    try {
      const { getFBFirestore, serverTimestamp } = await import('../shared/firebase.js');
      const db = await getFBFirestore();
      const orderRef = db.collection(`gyms/${gymId}/store_orders`).doc();
      const orderData = {
        gymId,
        memberUid: user.uid,
        memberName: user.name || user.email || 'Member',
        productId: product.id,
        productName: product.name,
        price: unitPrice,
        quantity,
        totalAmount,
        paymentMethod: payMethod || 'qr',
        status: 'pending',
        createdAt: serverTimestamp(),
      };
      await orderRef.set(orderData);
      setPlacedOrder({ id: orderRef.id, ...orderData });
    } catch (e) {
      console.warn('[MSG] store order create:', e);
      setOrderError(e?.message || 'Could not place order. Please try again.');
    }
    setPlacing(false);
  };

  return (
    <div style={{ paddingBottom: 24 }}>
      {/* Back */}
      <div style={{ padding: '16px 16px 0', display: 'flex', alignItems: 'center', gap: 10 }}>
        <button onClick={onClose} style={{ background: C.s3, border: `1px solid ${C.border}`, borderRadius: 10, padding: '7px 14px', cursor: 'pointer', fontSize: 13, color: C.sub }}>← Back</button>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{product.name}</div>
      </div>

      {/* Image */}
      <div style={{ margin: '14px 16px 0', borderRadius: 16, overflow: 'hidden', aspectRatio: '16/9', background: C.s3, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {product.imageUrl
          ? <img src={product.imageUrl} alt={product.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          : <ProductCategoryIcon category={product.category} size={64} color={C.accent} />
        }
      </div>

      {/* Product Info */}
      <div style={{ padding: '16px 16px 0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
          <div>
            <div style={{ fontFamily: fn, fontSize: 20, fontWeight: 800, color: C.text, lineHeight: 1.2, marginBottom: 4 }}>{product.name}</div>
            <div style={{ fontSize: 11, color: C.muted }}>{product.category}</div>
          </div>
          <div style={{ fontFamily: fn, fontSize: 26, fontWeight: 800, color: C.accent }}>₹{unitPrice.toLocaleString()}</div>
        </div>

        <div style={{
          display: 'inline-flex', padding: '3px 10px', borderRadius: 7, fontSize: 9,
          fontFamily: fb, fontWeight: 700, marginBottom: 12,
          background: product.inStock ? C.green + '18' : C.red + '18',
          color: product.inStock ? C.green : C.red,
          border: `1px solid ${product.inStock ? C.green + '33' : C.red + '33'}`,
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: product.inStock ? C.green : C.red, display: 'inline-block' }} />
            {product.inStock ? 'IN STOCK' : 'OUT OF STOCK'}
          </span>
        </div>

        {product.description && (
          <Card style={{ padding: '12px 14px', marginBottom: 16 }}>
            <Lbl text="Description" style={{ marginBottom: 6 }} />
            <div style={{ fontSize: 13, color: C.sub, lineHeight: 1.6 }}>{product.description}</div>
          </Card>
        )}

        {/* Order Confirmation Card */}
        {placedOrder ? (
          <Card style={{ padding: '18px 16px', background: C.green + '10', border: `1.5px solid ${C.green}55`, marginTop: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <CheckCircleIcon size={24} color={C.green} />
              <div>
                <div style={{ fontFamily: fn, fontSize: 16, fontWeight: 800, color: C.text }}>Order Reserved!</div>
                <div style={{ fontSize: 11, color: C.sub }}>Show this ID at the gym desk</div>
              </div>
            </div>
            <div style={{ background: C.bg, border: `1px solid ${C.border}`, borderRadius: 10, padding: '10px 12px', marginBottom: 12 }}>
              <div style={{ fontSize: 10, fontFamily: fb, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.06em' }}>Order ID</div>
              <div style={{ fontFamily: fn, fontSize: 15, fontWeight: 800, color: C.accent, marginTop: 2, letterSpacing: '0.04em' }}>
                {placedOrder.id.slice(0, 8).toUpperCase()}
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: C.sub, marginBottom: 4 }}>
              <span>{placedOrder.productName} × {placedOrder.quantity}</span>
              <strong style={{ color: C.text }}>₹{placedOrder.totalAmount.toLocaleString()}</strong>
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginBottom: 14 }}>
              Status: Pending · Pay at {gymInfo?.name || 'gym'} front desk ({placedOrder.paymentMethod?.toUpperCase()})
            </div>
            <button onClick={onClose} style={{
              width: '100%', padding: '12px', background: C.accent, border: 'none', borderRadius: 12,
              color: '#111', fontFamily: fn, fontWeight: 800, fontSize: 13, cursor: 'pointer',
            }}>
              Back to Store
            </button>
          </Card>
        ) : product.inStock && (
          <div style={{ marginBottom: 8 }}>
            {/* Quantity selector */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14, padding: '10px 14px', background: C.s2, border: `1px solid ${C.border}`, borderRadius: 12 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>Quantity</div>
                <div style={{ fontSize: 11, color: C.muted }}>Total: ₹{totalAmount.toLocaleString()}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button onClick={() => setQuantity(q => Math.max(1, q - 1))} disabled={quantity <= 1} style={{
                  width: 30, height: 30, borderRadius: 8, background: C.s3, border: `1px solid ${C.border}`,
                  color: C.text, fontSize: 16, fontWeight: 700, cursor: quantity <= 1 ? 'not-allowed' : 'pointer',
                  opacity: quantity <= 1 ? 0.4 : 1,
                }}>−</button>
                <span style={{ fontFamily: fn, fontSize: 15, fontWeight: 800, color: C.text, minWidth: 20, textAlign: 'center' }}>{quantity}</span>
                <button onClick={() => setQuantity(q => Math.min(5, q + 1))} disabled={quantity >= 5} style={{
                  width: 30, height: 30, borderRadius: 8, background: C.s3, border: `1px solid ${C.border}`,
                  color: C.text, fontSize: 16, fontWeight: 700, cursor: quantity >= 5 ? 'not-allowed' : 'pointer',
                  opacity: quantity >= 5 ? 0.4 : 1,
                }}>+</button>
              </div>
            </div>

            <div style={{ fontFamily: fn, fontSize: 14, fontWeight: 800, color: C.text, marginBottom: 10 }}>Preferred Payment Method</div>
            <div style={{ fontSize: 12, color: C.muted, marginBottom: 10, lineHeight: 1.5 }}>
              Reserve your order now and pay at the gym desk when picking up.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {PAYMENT_METHODS.map(pm => (
                <button key={pm.key} onClick={() => setPayMethod(pm.key)} style={{
                  display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px',
                  background: payMethod === pm.key ? C.accent + '15' : C.s2,
                  border: `1px solid ${payMethod === pm.key ? C.accent : C.border}`,
                  borderRadius: 12, cursor: 'pointer', textAlign: 'left',
                  transition: 'border-color 0.2s, background 0.2s',
                }}>
                  <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><PaymentMethodIcon method={pm.key} size={22} color={payMethod === pm.key ? C.accent : C.muted} /></span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>{pm.label}</div>
                    <div style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>{pm.sub}</div>
                  </div>
                  {payMethod === pm.key && <CheckIcon size={16} color={C.accent} />}
                </button>
              ))}
            </div>

            {orderError && (
              <div style={{ marginTop: 12, padding: '10px 12px', background: C.red + '18', border: `1px solid ${C.red}44`, borderRadius: 10, fontSize: 12, color: C.red, display: 'flex', alignItems: 'center', gap: 6 }}>
                <WarningIcon size={14} color={C.red} /> <span>{orderError}</span>
              </div>
            )}

            <button
              onClick={handlePlaceOrder}
              disabled={placing}
              style={{
                marginTop: 14, width: '100%', padding: '14px',
                background: C.accent, border: 'none', borderRadius: 12,
                color: '#111', fontFamily: fn, fontWeight: 800, fontSize: 14,
                cursor: placing ? 'wait' : 'pointer', opacity: placing ? 0.7 : 1,
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}
            >
              <CreditCardIcon size={16} color="#111" />
              <span>{placing ? 'Reserving Order…' : `Place Order / Reserve at Desk · ₹${totalAmount.toLocaleString()}`}</span>
            </button>

            <div style={{ marginTop: 10, fontSize: 11, color: C.muted, textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
              <LocationPinIcon size={12} color={C.muted} />
              <span>Pick up and complete payment at the front desk</span>
            </div>
            <LegalFooterLinks onOpen={setLegalPage} compact keys={['terms', 'refund', 'shipping', 'contact']} style={{ marginTop: 12 }} />
          </div>
        )}
      </div>
      <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
    </div>
  );
}

// ─── Membership Status Card ───────────────────────────────────────────────────
export function MembershipCard({ uid, gymId, setBackHandler }) {
  const [membership, setMembership] = useState(null);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showPlans, setShowPlans] = useState(false);

  useEffect(() => {
    if (showPlans && setBackHandler) {
      setBackHandler(() => () => {
        setShowPlans(false);
        return true;
      });
    } else if (setBackHandler) {
      setBackHandler(null);
    }
    return () => { if (setBackHandler) setBackHandler(null); };
  }, [showPlans, setBackHandler]);

  useEffect(() => {
    if (!uid || !gymId || gymId === 'demo-gym') { setLoading(false); return; }
    (async () => {
      try {
        const db = await import('../shared/firebase.js').then(m => m.getFBFirestore());
        const [memberSnap, planSnap] = await Promise.all([
          db.doc(`members/${gymId}_${uid}`).get(),
          db.collection(`gyms/${gymId}/membership_plans`).where('isActive', '==', true).get(),
        ]);
        if (memberSnap.exists) {
          const mData = memberSnap.data();
          setMembership(mData);
          if (mData.membershipEndDate) {
            import('../shared/NotificationService.js')
              .then(ns => ns.scheduleLocalMembershipReminders({
                endDate: mData.membershipEndDate,
                planName: mData.membershipPlanName || 'Gym Membership',
              }))
              .catch(() => {});
          }
        }
        setPlans(planSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      } catch (e) { console.warn('Membership load:', e.message); }
      setLoading(false);
    })();
  }, [uid, gymId]);

  if (loading || !membership) return null;

  const { membershipEndDate, membershipPlanName } = membership;
  if (!membershipEndDate) {
    return (
      <div style={{ padding: '10px 16px 0' }}>
        <button onClick={() => setShowPlans(true)} style={{
          width: '100%', padding: '12px 16px', background: C.s2,
          border: `1.5px dashed ${C.border}`, borderRadius: 14, cursor: 'pointer',
          display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left',
        }}>
          <CreditCardIcon size={22} color={C.accent} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: C.text }}>No active membership</div>
            <div style={{ fontSize: 11, color: C.accent, marginTop: 2, fontWeight: 600 }}>View plans →</div>
          </div>
        </button>
        {showPlans && <PlansBottomSheet plans={plans} onClose={() => setShowPlans(false)} />}
      </div>
    );
  }

  const end = membershipEndDate?.toDate ? membershipEndDate.toDate() : new Date(membershipEndDate);
  const daysLeft = Math.ceil((end - new Date()) / 86400000);
  const expired = daysLeft < 0;
  const expiringSoon = !expired && daysLeft <= 7;
  const color = expired ? C.red : expiringSoon ? C.orange : C.green;

  return (
    <div style={{ padding: '10px 16px 0' }}>
      <Card style={{
        padding: '13px 16px',
        background: color + '0D',
        border: `1.5px solid ${color}44`,
        animation: expiringSoon || expired ? 'msg-pulse-border 2s infinite' : 'none',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{
            width: 40, height: 40, borderRadius: 12, flexShrink: 0,
            background: color + '20', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20,
          }}>
            {expired ? <WarningIcon size={16} color={C.red} /> : expiringSoon ? <ClockIcon size={16} color={C.orange} /> : <CheckCircleIcon size={16} color={C.green} />}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>
              {membershipPlanName || 'Membership'}
            </div>
            <div style={{ fontSize: 11, color, fontWeight: 700, marginTop: 2 }}>
              {expired
                ? `Expired ${Math.abs(daysLeft)} day${Math.abs(daysLeft) !== 1 ? 's' : ''} ago`
                : daysLeft === 0 ? 'Expires today!'
                : `${daysLeft} day${daysLeft !== 1 ? 's' : ''} remaining`
              }
            </div>
            <div style={{ fontSize: 10, color: C.muted, marginTop: 1 }}>
              Valid until {end.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
            </div>
          </div>
          {(expired || expiringSoon) && (
            <button onClick={() => setShowPlans(true)} style={{
              background: color, border: 'none', borderRadius: 10,
              padding: '7px 12px', color: '#111', fontFamily: fn, fontWeight: 800, fontSize: 11, cursor: 'pointer',
            }}>Renew</button>
          )}
        </div>
      </Card>
      {showPlans && <PlansBottomSheet plans={plans} onClose={() => setShowPlans(false)} />}
    </div>
  );
}

function PlansBottomSheet({ plans, onClose }) {
  const [selPlan, setSelPlan] = useState(null);
  const [payMethod, setPayMethod] = useState(null);
  const [legalPage, setLegalPage] = useState(null);

  return (
    <div className="msg-apple-backdrop" style={{ position: 'fixed', inset: 0, zIndex: 400, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'flex-end' }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="msg-apple-sheet" style={{ background: C.s1, borderRadius: '24px 24px 0 0', width: '100%', maxHeight: '80dvh', overflowY: 'auto', padding: '20px 20px calc(env(safe-area-inset-bottom,0) + 24px)' }}>
        <div style={{ fontFamily: fn, fontSize: 18, fontWeight: 800, color: C.text, marginBottom: 4 }}>Membership Plans</div>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 16 }}>Contact gym to activate after payment.</div>

        {plans.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '24px 0', color: C.muted, fontSize: 13 }}>No plans available yet. Ask your gym owner to set them up.</div>
        ) : plans.map(plan => (
          <button key={plan.id} onClick={() => setSelPlan(selPlan?.id === plan.id ? null : plan)} style={{
            width: '100%', padding: '14px', background: selPlan?.id === plan.id ? C.accent + '15' : C.s2,
            border: `1px solid ${selPlan?.id === plan.id ? C.accent : C.border}`,
            borderRadius: 14, marginBottom: 9, cursor: 'pointer', textAlign: 'left',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <div style={{ fontFamily: fn, fontSize: 15, fontWeight: 800, color: C.text }}>{plan.name}</div>
                <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{plan.durationDays} days</div>
              </div>
              <div style={{ fontFamily: fn, fontSize: 20, fontWeight: 800, color: C.accent }}>₹{plan.price?.toLocaleString?.()}</div>
            </div>
            {plan.features?.length > 0 && (
              <div style={{ marginTop: 8 }}>
                {plan.features.filter(Boolean).map((f, i) => (
                  <div key={i} style={{ fontSize: 11, color: C.sub, padding: '2px 0', display: 'flex', alignItems: 'center', gap: 6 }}><CheckIcon size={12} color={C.green} />{f}</div>
                ))}
              </div>
            )}
          </button>
        ))}

        {selPlan && (
          <div style={{ marginTop: 6 }}>
            <div style={{ fontFamily: fn, fontSize: 13, fontWeight: 800, color: C.text, marginBottom: 10 }}>Choose Payment Method</div>
            {PAYMENT_METHODS.map(pm => (
              <button key={pm.key} onClick={() => setPayMethod(payMethod === pm.key ? null : pm.key)} style={{
                display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', width: '100%',
                background: payMethod === pm.key ? C.accent + '15' : C.s2,
                border: `1px solid ${payMethod === pm.key ? C.accent : C.border}`,
                borderRadius: 12, cursor: 'pointer', textAlign: 'left', marginBottom: 7,
              }}>
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><PaymentMethodIcon method={pm.key} size={20} color={payMethod === pm.key ? C.accent : C.muted} /></span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: C.text }}>{pm.label}</div>
                  <div style={{ fontSize: 10, color: C.muted }}>{pm.sub}</div>
                </div>
                {payMethod === pm.key && <CheckIcon size={16} color={C.accent} />}
              </button>
            ))}
            {payMethod && (
              <button style={{
                width: '100%', marginTop: 8, padding: '14px', background: C.accent,
                border: 'none', borderRadius: 14, color: '#111', fontFamily: fn, fontWeight: 800, fontSize: 14, cursor: 'pointer',
              }} onClick={() => alert(`Please visit the gym or contact staff to complete your ₹${selPlan.price?.toLocaleString?.()} payment via ${payMethod}. Staff will activate your plan.`)}>
                Proceed to Pay ₹{selPlan.price?.toLocaleString?.()}
              </button>
            )}
          </div>
        )}
        <LegalFooterLinks onOpen={setLegalPage} compact keys={['terms', 'refund', 'shipping', 'contact']} style={{ marginTop: 14 }} />
      </div>
      <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />
    </div>
  );
}

// ─── Explore Section (Re-exported from dedicated ExploreSection.jsx) ─────────
export { default as ExploreSection } from './ExploreSection.jsx';
