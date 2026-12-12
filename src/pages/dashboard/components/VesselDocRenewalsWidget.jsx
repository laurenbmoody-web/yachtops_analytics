import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Icon from '../../../components/AppIcon';
import LogoSpinner from '../../../components/LogoSpinner';
import { useTenant } from '../../../contexts/TenantContext';
import { useAuth } from '../../../contexts/AuthContext';
import { fetchVesselDocExpirySummary, fetchCrewDocExpirySummary, fetchOwnDocExpirySummary, getFileUrl, getExpiryStatus } from '../../vessel-documents/vesselDocuments';
import { fmtDate } from '../../vessel-documents/guides/guides';
import './doc-renewals.css';

// Documents on the dashboard. Command/Chief: a three-up RAG summary of ship's
// papers and crew certs, with the soonest-expiring ones opening directly.
// HODs and crew: the same for their own certificates. Everyone gets a way
// straight into the folders they may open.
const VesselDocRenewalsWidget = () => {
  const navigate = useNavigate();
  const { activeTenantId, currentTenantMember } = useTenant();
  const { user } = useAuth();
  const userId = user?.id || null;
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  // Ship's papers and other people's certificates are a Command/Chief concern.
  const tier = String(
    currentTenantMember?.permission_tier
    || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('cargo_tenant_member_role') : '')
    || '',
  ).toUpperCase();
  const isSenior = tier === 'COMMAND' || tier === 'CHIEF';

  const load = useCallback(async () => {
    if (!activeTenantId || !tier) return;
    setError(false);
    try {
      if (!isSenior) { setDocs(await fetchOwnDocExpirySummary(userId)); return; }
      const [vessel, crew] = await Promise.all([
        fetchVesselDocExpirySummary({ tenantId: activeTenantId }),
        fetchCrewDocExpirySummary({ tenantId: activeTenantId }),
      ]);
      setDocs([...(vessel || []), ...(crew || [])]);
    } catch (err) {
      console.error('[VesselDocRenewalsWidget] error:', err);
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [activeTenantId, tier, isSenior, userId]);

  useEffect(() => { load(); }, [load]);

  // Keep it honest — refetch when the crew returns to the tab (a cert may have
  // been renewed in the vault meanwhile).
  useEffect(() => {
    const onFocus = () => { if (activeTenantId) load(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load, activeTenantId]);

  if (!tier) return null;

  const open = (folder) => navigate(`/vessel-documents${folder ? `?open=${folder}` : ''}`);
  const openDoc = async (d) => {
    if (d.kind === 'crew' && d.userId) { navigate(`/profile/${d.userId}?tab=documents`); return; }
    const url = d.storage_path ? await getFileUrl(d.storage_path).catch(() => null) : null;
    if (url) window.open(url, '_blank', 'noopener'); else open('vessel');
  };
  const links = isSenior
    ? [['vessel', 'Vessel', 'Ship'], ['crew', 'Crew', 'Users'], ['departments', 'Departments', 'BookOpen']]
    : [['departments', 'Guides & SOPs', 'BookOpen'], ['crew', 'My documents', 'User']];

  const ranked = docs.map((d) => ({ ...d, st: getExpiryStatus(d.expiry_date) }));
  const expired = ranked.filter((d) => d.st?.level === 'expired');
  const lapsing = ranked.filter((d) => d.st?.level === 'red' || d.st?.level === 'amber');
  const valid = ranked.filter((d) => d.st?.level === 'green');
  // Attention = expired + lapsing, most-overdue first.
  const attention = [...expired, ...lapsing].sort((a, b) => (a.st?.days ?? 0) - (b.st?.days ?? 0));

  let statusText = 'All current';
  let attn = false;
  if (loading) statusText = 'Loading…';
  else if (error) statusText = 'Couldn’t load';
  else if (expired.length) { statusText = `${expired.length} expired`; attn = true; }
  else if (lapsing.length) { statusText = `${lapsing.length} expiring soon`; attn = true; }
  else if (docs.length) statusText = 'All current';
  else statusText = isSenior ? 'Nothing tracked yet' : 'No certificates with an expiry date yet';

  return (
    <div className="ce-card dr rounded-xl p-5">
      <div className="dr-head">
        <div>
          <h3 className="ce-title">Documents</h3>
          <p className={`dr-status${attn ? ' att' : ''}`}>{statusText}</p>
        </div>
        <button type="button" className="ce-link" onClick={() => open()}>View all</button>
      </div>

      {loading ? (
        <div className="dr-load"><LogoSpinner size={32} /></div>
      ) : error ? (
        <div className="dr-err">
          <Icon name="AlertTriangle" size={16} />
          Couldn’t load expiry dates.
          <button type="button" className="dr-retry" onClick={load}>Retry</button>
        </div>
      ) : (
        <>
          <div className="dr-stats">
            <div className="dr-stat">
              <div className={`dr-num${expired.length ? '' : ' zero'}`} data-sev={expired.length ? 'expired' : ''}>{expired.length}</div>
              <div className="dr-lbl">Expired</div>
            </div>
            <div className="dr-stat">
              <div className={`dr-num${lapsing.length ? '' : ' zero'}`} data-sev={lapsing.length ? 'amber' : ''}>{lapsing.length}</div>
              <div className="dr-lbl">≤ 90 days</div>
            </div>
            <div className="dr-stat">
              <div className="dr-num" data-sev="ok">{valid.length}</div>
              <div className="dr-lbl">Current</div>
            </div>
          </div>

          {attention.length > 0 && (
            <div className="dr-list">
              {attention.slice(0, 4).map((d) => (
                <button type="button" key={d.id} className="dr-row" onClick={() => openDoc(d)} title={d.name}>
                  <span className="dr-dot" data-sev={d.st?.level} />
                  <span className="dr-main">
                    <span className="dr-name">{d.name}</span>
                    <span className="dr-date">Expires {fmtDate(d.expiry_date)}</span>
                  </span>
                  <span className="dr-when" data-sev={d.st?.level}>{d.st?.label}</span>
                </button>
              ))}
              {attention.length > 4 && (
                <button type="button" className="dr-more" onClick={() => open(isSenior ? null : 'crew')}>+{attention.length - 4} more</button>
              )}
            </div>
          )}
        </>
      )}

      <div className="dr-links">
        {links.map(([folder, label, icon]) => (
          <button type="button" key={folder} className="dr-link" onClick={() => open(folder)}>
            <Icon name={icon} size={14} /> {label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default VesselDocRenewalsWidget;
