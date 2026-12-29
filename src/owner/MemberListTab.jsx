import { useState, useEffect } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import {
  AnimatedWarning,
  CopyIcon,
  CheckIcon,
  RefreshIcon,
} from '../components/visuals/index.js';
import { Card, Lbl, StatusBadge, ModalShell, Spinner, Skeleton } from '../shared/primitives.jsx';
import { getFBFirestore } from '../shared/firebase.js';
import { useIsDesktop } from '../shared/useIsDesktop.js';
import MemberDetailSheet from './MemberDetailSheet.jsx';
import AlertsTab from './AlertsTab.jsx';
import RevenueDetail from './RevenueDetail.jsx';

function getJsDate(field) {
  if (!field) return null;
  if (typeof field.toDate === 'function') return field.toDate();
  if (field.seconds) return new Date(field.seconds * 1000);
  const d = new Date(field);
  return isNaN(d.getTime()) ? null : d;
}

export default function MemberListTab({ gymId, gymCode = '', setBackHandler, onViewMemberProfile, subTab, setSubTab, initialActiveTab }) {
  const isDesktop = useIsDesktop();
  const _subTab = subTab || 'directory';
  const _setSubTab = setSubTab || (() => {});
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(null); // member for detail sheet
  const [activeTab, setActiveTab] = useState(initialActiveTab || 'All');
  const [showAddModal, setShowAddModal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialActiveTab) {
      setActiveTab(initialActiveTab);
    }
  }, [initialActiveTab]);

  useEffect(() => {
    if ((selected || showAddModal) && setBackHandler) {
      setBackHandler(() => () => {
        setSelected(null);
        setShowAddModal(false);
        return true;
      });
    } else if (setBackHandler) {
      setBackHandler(null);
    }
    return () => { if (setBackHandler) setBackHandler(null); };
  }, [selected, showAddModal, setBackHandler]);

  useEffect(() => { if (gymId) loadMembers(); }, [gymId]);

  async function loadMembers() {
    setLoading(true);
    setError(null);
    try {
      const db = await getFBFirestore();
      const snap = await db.collection('members')
        .where('gymId', '==', gymId)
        .orderBy('joinedAt', 'desc')
        .get();
      setMembers(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) {
      console.warn('MemberList load error:', e.message);
      setError('Failed to load member roster. Please check your connection.');
    }
    setLoading(false);
  }

  const handleCopyCode = () => {
    if (!gymCode) return;
    navigator.clipboard.writeText(gymCode).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  function computeStatus(member) {
    const date = getJsDate(member.lastActiveAt);
    const la = date ? date.getTime() : 0;
    const now = Date.now();
    if (!la || now - la > 7 * 86400000) return 'inactive';
    if (now - la > 3 * 86400000) return 'at-risk';
    return 'active';
  }

  function lastSeenText(member) {
    const date = getJsDate(member.lastActiveAt);
    if (!date) return 'Never';
    const diff = Date.now() - date.getTime();
    if (diff < 3600000) return 'Just now';
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return `${Math.floor(diff / 86400000)}d ago`;
  }

  const filtered = members.filter(m => {
    const q = query.toLowerCase();
    const matchesQuery = (m.name || '').toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q) || (m.phone || '').includes(q);
    if (!matchesQuery) return false;
    const status = computeStatus(m);
    if (activeTab === 'Active') return status === 'active';
    if (activeTab === 'At-Risk') return status === 'at-risk';
    if (activeTab === 'Inactive') return status === 'inactive';
    if (activeTab === 'Freeze') return status === 'freeze';
    return true;
  });

  // remove early return for loading

  if (selected) {
    return <MemberDetailSheet member={selected} gymId={gymId} onClose={() => setSelected(null)} />;
  }

  return (
    <div style={{ paddingBottom: isDesktop ? 32 : 100, background: isDesktop ? 'transparent' : C.bg, minHeight: isDesktop ? 'auto' : '100vh' }}>
      {/* Sub-Nav */}
      <div style={{ padding: isDesktop ? '0 0 16px' : '0 20px', marginBottom: isDesktop ? 0 : 16, display: 'flex', gap: 12, overflowX: 'auto' }} className="msg-scroll">
        {[
          { id: 'directory', label: 'Directory' },
          { id: 'alerts', label: 'At-Risk Alerts' },
          { id: 'stats', label: 'Revenue Stats' }
        ].map(t => (
          <button key={t.id} onClick={() => _setSubTab(t.id)} style={{
            background: _subTab === t.id ? C.text : C.s1,
            color: _subTab === t.id ? C.bg : C.text,
            border: `1px solid ${_subTab === t.id ? C.text : C.border}`,
            padding: '8px 16px', borderRadius: 20, fontFamily: fb, fontSize: 13,
            cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0
          }}>
            {t.label}
          </button>
        ))}
      </div>

      {_subTab === 'alerts' && <AlertsTab gymId={gymId} onViewMemberProfile={onViewMemberProfile} hideHeader={true} />}
      {_subTab === 'stats' && <RevenueDetail gymId={gymId} hideHeader={true} />}

      {_subTab === 'directory' && isDesktop && (
        <div>
          {/* Desktop Toolbar */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: 16, marginBottom: 18, flexWrap: 'wrap',
          }}>
            <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 420 }}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={C.sub} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)' }}>
                <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
              <input
                value={query} onChange={e => setQuery(e.target.value)}
                placeholder="Search members by name, email, or phone..."
                style={{
                  width: '100%', boxSizing: 'border-box',
                  background: C.s1, border: `1px solid ${C.border}`, borderRadius: 12,
                  padding: '11px 14px 11px 40px',
                  color: C.text, fontSize: 13.5, fontFamily: fn, outline: 'none',
                }}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 4, background: C.s1, border: `1px solid ${C.border}`, borderRadius: 12, padding: 4 }}>
                {['All', 'Active', 'At-Risk', 'Inactive', 'Freeze'].map(t => (
                  <button key={t} onClick={() => setActiveTab(t)} style={{
                    background: activeTab === t ? `${C.accent}22` : 'transparent',
                    border: 'none', padding: '7px 14px', borderRadius: 8,
                    color: activeTab === t ? C.accent : C.sub,
                    fontFamily: fb, fontSize: 12.5, fontWeight: activeTab === t ? 700 : 500,
                    cursor: 'pointer', whiteSpace: 'nowrap',
                  }}>
                    {t}
                  </button>
                ))}
              </div>
              <button onClick={() => setShowAddModal(true)} style={{
                background: C.accent, borderRadius: 12, padding: '10px 18px',
                color: '#111', fontFamily: fb, fontSize: 13, fontWeight: 800, border: 'none',
                display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', whiteSpace: 'nowrap',
              }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
                Add Member
              </button>
            </div>
          </div>

          {/* Desktop Data Table */}
          {error ? (
            <div style={{ textAlign: 'center', padding: '48px 20px', background: C.s1, borderRadius: 16, border: `1px solid ${C.border}` }}>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><AnimatedWarning size={32} /></div>
              <div style={{ fontFamily: fb, fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 4 }}>Unable to load roster</div>
              <div style={{ color: C.sub, fontSize: 13, fontFamily: fn, marginBottom: 16 }}>{error}</div>
              <button onClick={loadMembers} style={{ background: C.accent, color: '#111', border: 'none', borderRadius: 12, padding: '10px 24px', fontFamily: fn, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><RefreshIcon size={14} color="#111" /> Retry</button>
            </div>
          ) : loading ? (
            <div style={{ background: C.s1, borderRadius: 16, border: `1px solid ${C.border}`, padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {[1, 2, 3, 4, 5, 6].map(i => (
                <div key={i} style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
                  <Skeleton circle size={36} stagger={i} />
                  <Skeleton width="25%" height={14} stagger={i} />
                  <Skeleton width="15%" height={14} stagger={i} />
                  <Skeleton width="18%" height={14} stagger={i} />
                  <Skeleton width="12%" height={14} stagger={i} />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div style={{ color: C.muted, fontSize: 14, textAlign: 'center', padding: '48px 0', background: C.s1, borderRadius: 16, border: `1px solid ${C.border}` }}>
              No members found.
            </div>
          ) : (
            <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontFamily: fn }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${C.border}` }}>
                    {['Member', 'Member ID', 'Phone', 'Plan & Expiry', 'Status', 'Last Active', 'Action'].map(h => (
                      <th key={h} style={{
                        padding: '13px 16px', fontSize: 11, fontFamily: fb, fontWeight: 700,
                        color: C.sub, textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap',
                        textAlign: h === 'Action' ? 'right' : 'left',
                      }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(m => {
                    const statusText = (m.status || 'active') === 'inactive' ? 'Inactive' : 'Active';
                    const statusColor = statusText === 'Active' ? C.green : C.sub;
                    const endDate = getJsDate(m.membershipEndDate);
                    return (
                      <tr
                        key={m.id}
                        className="msg-table-row"
                        onClick={() => onViewMemberProfile ? onViewMemberProfile(m) : setSelected(m)}
                        style={{ borderBottom: `1px solid ${C.border}`, cursor: 'pointer' }}
                      >
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                            <div style={{
                              width: 36, height: 36, borderRadius: '50%', flexShrink: 0,
                              background: C.s2, border: `1px solid ${C.border}`,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                              fontFamily: fn, fontSize: 13, fontWeight: 700, color: C.text,
                            }}>
                              {(m.name || '?').charAt(0).toUpperCase()}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13.5, fontFamily: fb, fontWeight: 700, color: C.text, whiteSpace: 'nowrap' }}>
                                {m.name || 'Unnamed Member'}
                              </div>
                              <div style={{ fontSize: 11.5, color: C.sub, whiteSpace: 'nowrap' }}>
                                {m.email || '—'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px', fontSize: 12.5, fontFamily: fb, fontWeight: 600, color: C.sub, whiteSpace: 'nowrap' }}>
                          {m.memberCode || '—'}
                        </td>
                        <td style={{ padding: '12px 16px', fontSize: 12.5, color: C.text, whiteSpace: 'nowrap' }}>
                          {m.phone || '—'}
                        </td>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                          <div style={{ fontSize: 12.5, fontFamily: fb, fontWeight: 600, color: C.text }}>
                            {m.membershipPlanName || 'No active plan'}
                          </div>
                          {endDate && (
                            <div style={{ fontSize: 11, color: C.sub }}>
                              Expires {endDate.toLocaleDateString('en-IN')}
                            </div>
                          )}
                        </td>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                          <span style={{
                            display: 'inline-block', padding: '4px 10px', borderRadius: 99,
                            background: statusColor + '20', color: statusColor,
                            fontSize: 11, fontFamily: fb, fontWeight: 700,
                          }}>
                            {statusText}
                          </span>
                        </td>
                        <td style={{ padding: '12px 16px', fontSize: 12.5, color: C.sub, whiteSpace: 'nowrap' }}>
                          {lastSeenText(m)}
                        </td>
                        <td style={{ padding: '12px 16px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <span style={{ fontSize: 12, fontFamily: fb, fontWeight: 700, color: C.accent }}>
                            View →
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {_subTab === 'directory' && !isDesktop && (
        <>
          {/* Search */}
      <div style={{ padding: '0 20px', marginBottom: 16 }}>
        <div style={{ position: 'relative' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.sub} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)' }}>
            <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input
            value={query} onChange={e => setQuery(e.target.value)}
            placeholder="Search members..."
            style={{
              width: '100%', boxSizing: 'border-box',
              background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, 
              padding: '16px 48px 16px 44px',
              color: C.text, fontSize: 14, fontFamily: fn, outline: 'none',
            }}
          />
          <button style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', padding: 0, color: C.sub, display: 'flex' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg>
          </button>
        </div>
      </div>

      {/* Add Member Button */}
      <div style={{ padding: '0 20px', marginBottom: 20 }}>
        <button onClick={() => setShowAddModal(true)} style={{
          width: '100%', background: C.accent, borderRadius: 16, padding: '16px',
          color: C.text, fontFamily: fb, fontSize: 16, fontWeight: 700, border: 'none',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, cursor: 'pointer'
        }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          Add Member
        </button>
      </div>

      {/* Filter Tabs */}
      <div style={{ padding: '0 20px', marginBottom: 24, display: 'flex', gap: 16, borderBottom: `1px solid ${C.border}`, overflowX: 'auto' }} className="msg-scroll">
        {['All', 'Active', 'At-Risk', 'Inactive', 'Freeze'].map(t => (
          <button key={t} onClick={() => setActiveTab(t)} style={{
            background: activeTab === t ? 'rgba(229,57,53,0.15)' : 'none',
            border: 'none', padding: '8px 16px', borderRadius: '8px 8px 0 0',
            color: activeTab === t ? C.text : C.sub,
            fontFamily: fb, fontSize: 13, fontWeight: activeTab === t ? 600 : 500,
            cursor: 'pointer', position: 'relative', whiteSpace: 'nowrap'
          }}>
            {t}
            {activeTab === t && <div style={{ position: 'absolute', bottom: -1, left: 0, right: 0, height: 2, background: C.accent }} />}
          </button>
        ))}
      </div>

          {/* Member List */}
          <div style={{ padding: '0 20px' }}>
            {error ? (
              <div style={{ textAlign: 'center', padding: '48px 20px' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 8 }}><AnimatedWarning size={32} /></div>
                <div style={{ fontFamily: fb, fontSize: 16, fontWeight: 700, color: C.text, marginBottom: 4 }}>Unable to load roster</div>
                <div style={{ color: C.sub, fontSize: 13, fontFamily: fn, marginBottom: 16 }}>{error}</div>
                <button onClick={loadMembers} style={{ background: C.accent, color: '#111', border: 'none', borderRadius: 12, padding: '10px 24px', fontFamily: fn, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><RefreshIcon size={14} color="#111" /> Retry</button>
              </div>
            ) : loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {[1, 2, 3, 4, 5].map(i => (
                  <div key={i} style={{ display: 'flex', gap: 16, alignItems: 'center', padding: '16px 0', borderBottom: `1px solid ${C.border}` }}>
                    <Skeleton circle size={48} stagger={i} />
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <Skeleton width="60%" height={16} stagger={i} />
                      <Skeleton width="40%" height={12} stagger={i} />
                    </div>
                  </div>
                ))}
              </div>
            ) : filtered.length === 0 ? (
          <div style={{ color: C.muted, fontSize: 14, textAlign: 'center', padding: '32px 0' }}>
            No members found.
          </div>
        ) : (
          <div className="msg-cascade">
            {filtered.map(m => {
              // Use the actual subscription status to match MemberDetailSheet
              const statusText = (m.status || 'active') === 'inactive' ? 'Inactive' : 'Active';
              const statusColor = statusText === 'Active' ? C.accent : C.sub;
              
              return (
                <button key={m.id} onClick={() => onViewMemberProfile ? onViewMemberProfile(m) : setSelected(m)} className="msg-press" style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: 16,
                  padding: '12px 0', background: 'none', border: 'none', borderBottom: `1px solid ${C.border}`,
                  cursor: 'pointer', textAlign: 'left',
                }}>
              {/* Avatar */}
              <div style={{
                width: 48, height: 48, borderRadius: '50%', flexShrink: 0,
                background: C.s1, border: `1px solid ${C.border}`, overflow: 'hidden',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontFamily: fn, fontSize: 16, fontWeight: 700, color: C.text,
              }}>
                {(m.name || '?').charAt(0).toUpperCase()}
              </div>
              
              {/* Info */}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontFamily: fb, fontWeight: 600, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }}>
                  {m.name || 'Unnamed Member'}
                </div>
                <div style={{ fontSize: 13, fontFamily: fn, color: C.sub }}>
                  {m.membershipPlanName || 'No active plan'} · {lastSeenText(m)}
                </div>
              </div>
              
              {/* Status */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexShrink: 0 }}>
                <div style={{ fontSize: 12, fontFamily: fb, color: statusColor, fontWeight: 600 }}>
                  {statusText}
                </div>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={C.sub} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
              </div>
            </button>
          );
        })}
          </div>
        )}
      </div>
    </>
  )}

      {showAddModal && (
        <ModalShell title="Add Gym Member" onClose={() => setShowAddModal(false)}>
          <div style={{ padding: '24px 20px', display: 'flex', flexDirection: 'column', gap: 20, fontFamily: fn }}>
            <div style={{ fontSize: 14, color: C.sub, lineHeight: 1.6 }}>
              Members join your gym themselves by entering your unique code or scanning the QR code below on their own devices.
            </div>
            
            <div style={{
              background: `linear-gradient(135deg, ${C.accent}20, ${C.accent}08)`,
              border: `2px solid ${C.accent}55`, borderRadius: 20,
              padding: '24px 20px', textAlign: 'center'
            }}>
              <div style={{ fontSize: 10, fontFamily: fb, fontWeight: 700, color: C.muted, textTransform: 'uppercase', letterSpacing: '0.1em', marginBottom: 16 }}>
                Gym Code & QR
              </div>
              
              {gymCode && (
                <div style={{ background: '#fff', padding: 12, borderRadius: 12, display: 'inline-block', marginBottom: 20 }}>
                  <img 
                    src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${gymCode}`} 
                    alt="Gym QR Code" 
                    style={{ width: 180, height: 180, display: 'block' }}
                  />
                </div>
              )}

              <div style={{ fontFamily: fn, fontSize: 42, fontWeight: 800, color: C.accent, letterSpacing: '0.4em', lineHeight: 1, paddingLeft: '0.4em' }}>
                {gymCode || '——'}
              </div>
            </div>

            <button onClick={handleCopyCode} style={{
              width: '100%', padding: '16px',
              background: copied ? C.green + '18' : C.s1,
              border: `1px solid ${copied ? C.green : C.border}`,
              borderRadius: 16, color: copied ? C.green : C.text,
              fontFamily: fb, fontWeight: 700, fontSize: 14, cursor: 'pointer',
              transition: 'all 0.25s',
            }}>
              {copied ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, justifyContent: 'center' }}><CheckIcon size={14} color="#000" strokeWidth={3} /> Copied to clipboard!</span> : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><CopyIcon size={13} color="#000" />Copy Gym Code</span>}
            </button>

            <div style={{ background: C.s1, border: `1px solid ${C.border}`, borderRadius: 16, padding: '20px' }}>
              <div style={{ fontSize: 11, color: C.muted, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 12 }}>Instructions for Members</div>
              {[
                ['1', 'Download the MSG app on their phone.'],
                ['2', 'Sign in and select "I\'m a Gym Member".'],
                ['3', `Scan the QR above or enter code: ${gymCode || '——'}`],
              ].map(([num, text]) => (
                <div key={text} style={{ display: 'flex', gap: 12, marginBottom: 10, alignItems: 'flex-start', fontSize: 13, color: C.sub, lineHeight: 1.5 }}>
                  <span style={{
                    width: 20, height: 20, borderRadius: '50%', background: C.accent + '22',
                    border: `1px solid ${C.accent}44`, color: C.accent,
                    fontSize: 11, fontFamily: fb, fontWeight: 800,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1
                  }}>{num}</span>
                  <span>{text}</span>
                </div>
              ))}
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
