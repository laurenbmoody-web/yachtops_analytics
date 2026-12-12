// Write or upload a guide. Two shapes: written (steps, photos, products, a
// warning) or a document you already have. Switching between them in an
// unsaved form loses nothing; only the chosen shape is stored.

import React, { useMemo, useRef, useState } from 'react';
import Icon from '../../../components/AppIcon';
import ModalShell from '../../../components/ui/ModalShell';
import { newId } from '../../../lib/offline/ids';
import { fileToCompressedDataUrl } from '../../team-jobs-management/utils/jobPhotos';
import { GUIDE_KINDS, canEditGuides, cleanBody, guidePaths } from './guideModel';
import { MAX_FILE_BYTES, deleteGuide, saveGuide, signPaths } from './guides';
import './guides.css';

const blankStep = () => ({ id: newId(), text: '', photo_path: null, photo: null });

const GuideEditor = ({ guide = null, tenantId, access, departments, defaultDepartmentId = null, defaultShared = false, onSaved, onDeleted, onClose }) => {
  const start = useMemo(() => cleanBody(guide?.body), [guide]);
  const [mode, setMode] = useState(guide?.file_path ? 'file' : 'written');
  const [title, setTitle] = useState(guide?.title || '');
  const [kind, setKind] = useState(guide?.kind || 'sop');
  const [departmentId, setDepartmentId] = useState(guide ? (guide.department_id || '') : (defaultDepartmentId || ''));
  const [shared, setShared] = useState(guide ? !!guide.shared_with_all : defaultShared);
  const [summary, setSummary] = useState(guide?.summary || '');
  const [warning, setWarning] = useState(start.warning);
  const [products, setProducts] = useState(start.products.join(', '));
  const [steps, setSteps] = useState(start.steps.length ? start.steps : [blankStep()]);
  const [file, setFile] = useState(null);
  const [urls, setUrls] = useState({});
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const savedRef = useRef(guide);       // the row to update on a retry
  const fileRef = useRef(null);
  const photoRef = useRef(null);
  const photoStep = useRef(null);

  React.useEffect(() => {
    const paths = guidePaths(guide);
    if (paths.length) signPaths(paths).then(setUrls).catch(() => {});
  }, [guide]);

  const edit = (fn) => (v) => { setDirty(true); setError(''); fn(v); };
  const setStep = (id, patch) => edit(setSteps)((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const moveStep = (i, by) => edit(setSteps)((all) => {
    const next = [...all]; const [s] = next.splice(i, 1); next.splice(i + by, 0, s); return next;
  });

  const pickPhoto = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f || !photoStep.current) return;
    if (!f.type.startsWith('image/')) { setError('Choose an image for the step photo.'); return; }
    const photo = await fileToCompressedDataUrl(f);
    setStep(photoStep.current, { photo });
  };
  const pickFile = (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) { setError('That file is over 50 MB. Try a smaller version.'); return; }
    edit(setFile)(f);
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
  };

  const save = async (status) => {
    if (!title.trim()) { setError('Give the guide a title.'); return; }
    if (mode === 'file' && !file && !guide?.file_path) { setError('Choose a document to upload.'); return; }
    const kept = mode === 'written' ? steps.filter((s) => s.text.trim() || s.photo || s.photo_path) : [];
    if (status === 'published' && mode === 'written' && !kept.length) { setError('Add at least one step before publishing.'); return; }
    setBusy(status); setError('');
    const fields = {
      title: title.trim(),
      kind,
      department_id: departmentId || null,
      shared_with_all: departmentId ? shared : false,
      summary: summary.trim() || null,
      status,
      body: {
        warning: warning.trim(),
        products: mode === 'written' ? products.split(/[,\n]/) : [],
      },
      ...(mode === 'written' ? { file_path: null, file_name: null, mime_type: null, size_bytes: null } : {}),
    };
    try {
      onSaved(await saveGuide({ existing: savedRef.current, tenantId, fields, steps: kept, file: mode === 'file' ? file : null }));
    } catch (e) {
      console.error('[guides] save failed', e);
      if (e.saved) savedRef.current = e.saved;
      setError('That didn’t save. Check your connection and try again; nothing you typed is lost.');
      setBusy('');
    }
  };

  const remove = async () => {
    setBusy('delete'); setError('');
    try { await deleteGuide(guide); onDeleted(guide); } catch (e) {
      setError(e?.message || 'Couldn’t delete the guide.'); setBusy('');
    }
  };

  const deptOptions = departments.filter((d) => canEditGuides(access, d.id));

  return (
    <ModalShell onClose={onClose} isDirty={dirty} isBusy={!!busy} panelClassName="gd-panel">
      <div className="gd" role="dialog" aria-modal="true" aria-label={guide ? 'Edit guide' : 'New guide'}>
        <div className="gd-top">
          <h2 className="gd-title sm">{guide ? 'Edit guide' : 'New guide'}</h2>
          <button type="button" className="gd-x" disabled={!!busy} aria-label="Close"
            onClick={() => { if (!dirty || window.confirm('Discard changes?')) onClose(); }}><Icon name="X" size={18} /></button>
        </div>

        <div className="gd-form">
          <label className="gd-field"><span className="gd-label">Title <i className="req">required</i></span>
            <input className="gd-input" value={title} autoFocus={!guide} placeholder="e.g. Laundry SOP" onChange={(e) => edit(setTitle)(e.target.value)} />
          </label>

          <div className="gd-field"><span className="gd-label">Type</span>
            <div className="gd-pills">{GUIDE_KINDS.map((k) => (
              <button type="button" key={k.id} aria-pressed={kind === k.id} className={`gd-pill${kind === k.id ? ' on' : ''}`} onClick={() => edit(setKind)(k.id)}>{k.label}</button>
            ))}</div>
          </div>

          {(access.isCommand || deptOptions.length > 1) && (
            <label className="gd-field"><span className="gd-label">Department</span>
              <select className="gd-input" value={departmentId} onChange={(e) => edit(setDepartmentId)(e.target.value)}>
                {access.isCommand && <option value="">Whole vessel</option>}
                {deptOptions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </label>
          )}
          {departmentId && (
            <label className="gd-check"><input type="checkbox" checked={shared} onChange={(e) => edit(setShared)(e.target.checked)} /> All crew can read this, not just the department</label>
          )}

          <label className="gd-field"><span className="gd-label">Intro <i>optional</i></span>
            <textarea className="gd-input" rows={2} value={summary} placeholder="What this covers and when to use it" onChange={(e) => edit(setSummary)(e.target.value)} />
          </label>

          <div className="gd-field"><span className="gd-label">Content</span>
            <div className="gd-pills">
              <button type="button" aria-pressed={mode === 'written'} className={`gd-pill${mode === 'written' ? ' on' : ''}`} onClick={() => edit(setMode)('written')}>Write it here</button>
              <button type="button" aria-pressed={mode === 'file'} className={`gd-pill${mode === 'file' ? ' on' : ''}`} onClick={() => edit(setMode)('file')}>Upload a document</button>
            </div>
          </div>

          {mode === 'file' ? (
            <div className="gd-field">
              <button type="button" className="gd-file" onClick={() => fileRef.current?.click()}>
                <Icon name="Upload" size={17} /><span>{file?.name || guide?.file_name || 'Choose a PDF, Word file or image'}</span>
              </button>
              <p className="gd-hint">Uploaded documents need a connection to open. Written guides can be read offline.</p>
            </div>
          ) : (
            <>
              <div className="gd-field"><span className="gd-label">Steps</span>
                {steps.map((s, i) => (
                  <div className="gd-edit-step" key={s.id}>
                    <span className="gd-num">{i + 1}</span>
                    <div className="gd-step-main">
                      <textarea className="gd-input" rows={2} value={s.text} aria-label={`Step ${i + 1}`} placeholder="What to do" onChange={(e) => setStep(s.id, { text: e.target.value })} />
                      {(s.photo || s.photo_path) && (
                        <div className="gd-thumb">
                          {(s.photo || urls[s.photo_path]) ? <img src={s.photo || urls[s.photo_path]} alt="" /> : <span className="gd-photo-wait">Photo saved</span>}
                          <button type="button" className="gd-link" onClick={() => setStep(s.id, { photo: null, photo_path: null })}>Remove photo</button>
                        </div>
                      )}
                    </div>
                    <div className="gd-step-tools">
                      <button type="button" title="Add a photo" aria-label={`Add a photo to step ${i + 1}`} onClick={() => { photoStep.current = s.id; photoRef.current?.click(); }}><Icon name="Camera" size={15} /></button>
                      <button type="button" title="Move up" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => moveStep(i, -1)}><Icon name="ChevronUp" size={15} /></button>
                      <button type="button" title="Move down" aria-label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => moveStep(i, 1)}><Icon name="ChevronDown" size={15} /></button>
                      <button type="button" title="Remove step" aria-label={`Remove step ${i + 1}`} onClick={() => edit(setSteps)((all) => (all.length > 1 ? all.filter((x) => x.id !== s.id) : [blankStep()]))}><Icon name="X" size={15} /></button>
                    </div>
                  </div>
                ))}
                <button type="button" className="gd-link add" onClick={() => edit(setSteps)((all) => [...all, blankStep()])}><Icon name="Plus" size={14} /> Add step</button>
              </div>
              <label className="gd-field"><span className="gd-label">Products and kit <i>optional</i></span>
                <input className="gd-input" value={products} placeholder="Separate with commas" onChange={(e) => edit(setProducts)(e.target.value)} />
              </label>
            </>
          )}

          <label className="gd-field"><span className="gd-label">Never do this <i>optional</i></span>
            <textarea className="gd-input" rows={2} value={warning} placeholder="e.g. Never use vinegar on the marble" onChange={(e) => edit(setWarning)(e.target.value)} />
          </label>
        </div>

        {error && <p className="gd-error" role="alert">{error}</p>}

        {confirmDelete ? (
          <div className="gd-actions">
            <span className="gd-hint grow">Delete this guide for everyone? This can’t be undone.</span>
            <button type="button" className="gd-btn ghost" disabled={!!busy} onClick={() => setConfirmDelete(false)}>Keep it</button>
            <button type="button" className="gd-btn danger" disabled={!!busy} onClick={remove}>{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
          </div>
        ) : (
          <div className="gd-actions">
            {guide && <button type="button" className="gd-link danger grow" disabled={!!busy} onClick={() => setConfirmDelete(true)}>Delete</button>}
            <button type="button" className="gd-btn ghost" disabled={!!busy} onClick={() => save('draft')}>{busy === 'draft' ? 'Saving…' : guide?.status === 'published' ? 'Unpublish to draft' : 'Save draft'}</button>
            <button type="button" className="gd-btn" disabled={!!busy} onClick={() => save('published')}>{busy === 'published' ? 'Saving…' : guide?.status === 'published' ? 'Save' : 'Publish'}</button>
          </div>
        )}
        <input ref={fileRef} type="file" hidden accept=".pdf,.doc,.docx,image/*" onChange={pickFile} />
        <input ref={photoRef} type="file" hidden accept="image/*" onChange={pickPhoto} />
      </div>
    </ModalShell>
  );
};

export default GuideEditor;
