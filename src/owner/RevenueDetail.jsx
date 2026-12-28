import { useState, useEffect, useMemo } from 'react';
import { BarChart, Bar, XAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { C, fn, fb } from '../shared/theme.js';
import { BarChartIcon } from '../components/visuals/index.js';
import { getFBFirestore } from '../shared/firebase.js';

export default function RevenueDetail({ gymId, onBack, hideHeader }) {
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!gymId) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    getFBFirestore().then(db => {
      db.collection(`gyms/${gymId}/payments`)
        .orderBy('createdAt', 'desc')
        .limit(200)
        .get()
        .then(snap => {
          if (!active) return;
          setPayments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
          setLoading(false);
        })
        .catch(err => {
          if (!active) return;
          setError(err?.message || 'Failed to load revenue ledger.');
          setLoading(false);
        });
    }).catch(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [gymId]);

  const { todayTotal, monthTotal, allTimeTotal, chartData } = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    let t = 0, m = 0, all = 0;
    const byDay = {};
    payments.forEach(p => {
      const amt = Number(p.amount) || 0;
      const d = p.date || '';
      all += amt;
      if (d === today) t += amt;
      if (d.startsWith(month)) m += amt;
      if (d) byDay[d] = (byDay[d] || 0) + amt;
    });
    const days = Object.keys(byDay).sort().slice(-14).map(d => ({
      day: d.slice(5),
      amount: byDay[d],
    }));
    return { todayTotal: t, monthTotal: m, allTimeTotal: all, chartData: days };
  }, [payments]);

  return (
    <div style={{ background: C.bg, minHeight: '100vh', color: C.text, fontFamily: fn, paddingBottom: 100 }}>
      {!hideHeader && (
        <div style={{ padding: 'calc(env(safe-area-inset-top, 0px) + 20px) 20px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button onClick={onBack} className="msg-press" style={{ background: 'none', border: 'none', color: C.text, padding: 0, cursor: 'pointer', display: 'flex' }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
            </button>
            <div style={{ fontFamily: fb, fontSize: 20, fontWeight: 700, color: C.text }}>Revenue Details</div>
          </div>
        </div>
      )}

      {loading ? (
        <div style={{ padding: '40px 0', textAlign: 'center', color: C.sub }}>Loading revenue ledger...</div>
      ) : error ? (
        <div style={{ padding: '40px 20px', textAlign: 'center', color: C.red, fontSize: 13 }}>{error}</div>
      ) : payments.length === 0 ? (
        <div style={{ padding: '60px 20px', textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 16 }}><BarChartIcon size={48} color={C.muted} /></div>
          <div style={{ fontFamily: fb, fontSize: 18, color: C.text, marginBottom: 8 }}>No Payments Recorded Yet</div>
          <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.5, maxWidth: 260, margin: '0 auto' }}>
            Assign a membership plan with &ldquo;Record Payment&rdquo; enabled to populate your revenue ledger and charts.
          </div>
        </div>
      ) : (
        <div style={{ padding: '0 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* KPI strip */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            {[
              { label: 'Today', val: todayTotal, color: C.accent },
              { label: 'This Month', val: monthTotal, color: C.green },
              { label: 'Total (Last 200)', val: allTimeTotal, color: C.blue },
            ].map(k => (
              <div key={k.label} style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 14, padding: '12px 10px' }}>
                <div style={{ fontSize: 9, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: C.muted }}>{k.label}</div>
                <div style={{ fontSize: 18, fontFamily: fb, fontWeight: 800, color: k.color, marginTop: 4 }}>₹{k.val.toLocaleString('en-IN')}</div>
              </div>
            ))}
          </div>

          {/* Daily bar chart */}
          {chartData.length > 0 && (
            <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '16px 12px 8px' }}>
              <div style={{ fontFamily: fb, fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 12, paddingLeft: 6 }}>Daily Revenue (Last 14 Active Days)</div>
              <ResponsiveContainer width="100%" height={180}>
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false} />
                  <XAxis dataKey="day" tick={{ fill: C.muted, fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(v) => [`₹${Number(v).toLocaleString('en-IN')}`, 'Revenue']}
                    contentStyle={{ background: C.s2, border: `1px solid ${C.border}`, borderRadius: 10, fontSize: 12 }}
                  />
                  <Bar dataKey="amount" fill={C.accent} radius={[6, 6, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Transactions list */}
          <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '16px' }}>
            <div style={{ fontFamily: fb, fontSize: 13, fontWeight: 700, color: C.text, marginBottom: 12 }}>Recent Transactions</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {payments.map((p, idx) => (
                <div key={p.id} style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '10px 0', borderBottom: idx < payments.length - 1 ? `1px solid ${C.border}` : 'none',
                }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontFamily: fb, fontWeight: 600, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.memberName || 'Member'}</div>
                    <div style={{ fontSize: 11, color: C.sub, marginTop: 2 }}>{p.planName || 'Plan'} · {p.method || 'Cash'} · {p.date}</div>
                  </div>
                  <div style={{ fontFamily: fb, fontSize: 14, fontWeight: 800, color: C.green, flexShrink: 0 }}>+₹{Number(p.amount || 0).toLocaleString('en-IN')}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
