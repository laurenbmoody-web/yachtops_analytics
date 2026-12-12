// One guide, read. A drawer, so it can open over the list it came from (and,
// from the dailies, over the checklist) without losing your place.

import React, { useEffect, useState } from 'react';
import Icon from '../../../components/AppIcon';
import ModalShell from '../../../components/ui/ModalShell';
import { cleanBody, guidePaths, kindLabel } from './guideModel';
import { fmtDate, signPaths } from './guides';
import './guides.css';

const GuideReader = ({ guide, departmentName, canEdit = false, onEdit, onClose }) => {
  const body = cleanBody(guide?.body);
  const [urls, setUrls] = useState({});
  const [fileError, setFileError] = useState('');

  useEffect(() => {
    let live = true;
    setUrls({});
    const paths = guidePaths(guide);
    if (paths.length) signPaths(paths).then((u) => { if (live) setUrls(u); }).catch(() => {});
    return () => { live = false; };
  }, [guide]);

  const openFile = async () => {
    setFileError('');
    let url = null;
    // Signed links lapse after an hour; ask again in case this has sat open.
    try { url = (await signPaths([guide.file_path]))[guide.file_path]; } catch { /* handled below */ }
    if (url) window.open(url, '_blank', 'noopener');
    else setFileError('Couldn’t open the file. It needs a connection.');
  };

  return (
    <ModalShell onClose={onClose} variant="drawer" panelClassName="gd-drawer">
      <div className="gd" role="dialog" aria-modal="true" aria-label={guide.title}>
        <div className="gd-top">
          <p className="gd-label">
            {kindLabel(guide.kind)} · {departmentName}
            {guide.status === 'draft' && <span className="gd-draft">Draft</span>}
          </p>
          <div className="gd-top-actions">
            {canEdit && (
              <button type="button" className="gd-btn ghost" onClick={onEdit}><Icon name="Pencil" size={14} /> Edit</button>
            )}
            <button type="button" className="gd-x" onClick={onClose} aria-label="Close"><Icon name="X" size={18} /></button>
          </div>
        </div>

        <h2 className="gd-title">{guide.title}</h2>
        {guide.summary && <p className="gd-summary">{guide.summary}</p>}

        {body.warning && (
          <div className="gd-warning">
            <Icon name="AlertTriangle" size={16} />
            <p><strong>Never do this</strong>{body.warning}</p>
          </div>
        )}

        {guide.file_path && (
          <>
            <button type="button" className="gd-file" onClick={openFile}>
              <Icon name="FileText" size={18} />
              <span>{guide.file_name || 'Open document'}</span>
              <Icon name="ExternalLink" size={14} />
            </button>
            {fileError && <p className="gd-error">{fileError}</p>}
          </>
        )}

        {body.products.length > 0 && (
          <section className="gd-section">
            <p className="gd-label">You’ll need</p>
            <ul className="gd-products">{body.products.map((p) => <li key={p}>{p}</li>)}</ul>
          </section>
        )}

        {body.steps.length > 0 && (
          <section className="gd-section">
            <p className="gd-label">Steps</p>
            <ol className="gd-steps">
              {body.steps.map((s, i) => (
                <li key={s.id} className="gd-step">
                  <span className="gd-num">{i + 1}</span>
                  <div className="gd-step-main">
                    {s.text && <p>{s.text}</p>}
                    {s.photo_path && (urls[s.photo_path]
                      ? <img src={urls[s.photo_path]} alt={s.text || `Step ${i + 1}`} loading="lazy" />
                      : <span className="gd-photo-wait"><Icon name="Image" size={16} /> Photo needs a connection</span>)}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        <p className="gd-foot">Last updated {fmtDate(guide.updated_at)}</p>
      </div>
    </ModalShell>
  );
};

export default GuideReader;
