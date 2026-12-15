import React, { useState } from 'react';
import Icon from '../../../components/AppIcon';
import ModalShell from '../../../components/ui/ModalShell';
import '../../team-jobs-management/job-modals.css';
import '../duty-sets.css';

// Create / edit a reusable duty bundle: a name and the duties that belong to
// it. Auto-fill rotates the bundle through the crew as one unit.
const BundleModal = ({ bundle, templates = [], onClose, onSave, onDelete }) => {
  const isEdit = !!bundle?.id;
  const [name, setName] = useState(bundle?.name || '');
  const [selected, setSelected] = useState(() => new Set(bundle?.template_ids || []));
  const [saving, setSaving] = useState(false);

  const toggle = (id) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const canSave = name.trim().length > 0 && selected.size > 0 && !saving;

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    await onSave({ id: bundle?.id || null, name, templateIds: [...selected] });
    setSaving(false);
  };

  return (
    <ModalShell onClose={onClose} isBusy={saving} panelClassName="jm-panel sm">
      <div className="jm-head">
        <div>
          <p className="jm-eyebrow">Duties</p>
          <h2 className="jm-title">{isEdit ? 'Edit bundle' : 'New bundle'}</h2>
          <p className="jm-sub">Group the duties that should go to one person.</p>
        </div>
        <button onClick={onClose} className="jm-x" title="Close">
          <Icon name="X" size={18} />
        </button>
      </div>

      <div className="jm-body">
        <div className="jm-section">
          <label className="jm-label" htmlFor="bundle-name">Name<span className="req">required</span></label>
          <input
            id="bundle-name"
            type="text"
            className="jm-input"
            placeholder="e.g. Dayheads + Captain's Cabin"
            value={name}
            onChange={(e) => setName(e?.target?.value)}
            autoFocus
          />
        </div>

        <div className="jm-section">
          <label className="jm-label">Duties in this bundle<span className="req">required</span></label>
          {templates.length === 0 ? (
            <p className="jm-hint">No duties in this department yet — create some first.</p>
          ) : (
            <div className="dsr-bundlepick">
              {templates.map(t => {
                const on = selected.has(t?.id);
                return (
                  <button
                    type="button"
                    key={t?.id}
                    className={`dsr-bundlepick-row${on ? ' on' : ''}`}
                    onClick={() => toggle(t?.id)}
                  >
                    <span className="dsr-bundlepick-check">{on && <Icon name="Check" size={12} />}</span>
                    <span className="dsr-bundlepick-name">{t?.name}</span>
                    <span className="dsr-bundlepick-meta">
                      {t?.category} · {t?.taskCount ?? t?.tasks?.length ?? 0} tasks
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="jm-foot">
        {isEdit && onDelete ? (
          <button
            type="button"
            className="jm-btn danger"
            disabled={saving}
            onClick={() => { onDelete(bundle?.id); onClose(); }}
          >
            <Icon name="Trash2" size={15} />
            Delete
          </button>
        ) : (
          <button type="button" className="jm-btn ghost" onClick={onClose}>Cancel</button>
        )}
        <div className="spacer" />
        <button type="button" className="jm-btn primary" disabled={!canSave} onClick={submit}>
          <Icon name="Check" size={15} />
          {isEdit ? 'Save bundle' : 'Create bundle'}
        </button>
      </div>
    </ModalShell>
  );
};

export default BundleModal;
