import React, { useState, useMemo } from 'react';
import Icon from '../../../components/AppIcon';
import ModalShell from '../../../components/ui/ModalShell';
import '../../team-jobs-management/job-modals.css';
import '../duty-sets.css';
import { DAYS, ORDINALS, WEEKDAYS, REPEATS_OPTIONS, DUTY_COLORS } from './recurrenceOptions';
import { uploadDutyReferencePhoto } from '../utils/dutyPhoto';

const DEFAULT_DUTIES = [
  'Daily Service',
  'Weekly Maintenance',
  'Guest Turnover',
  'Other',
];

const CreateTemplateModal = ({ onClose, onCreate, existingTemplates = [] }) => {
  // Derive duties (categories) that actually have templates
  const usedDuties = useMemo(() => {
    const cats = new Set(existingTemplates?.map(t => t?.category).filter(Boolean));
    return Array.from(cats);
  }, [existingTemplates]);

  const [formData, setFormData] = useState({
    name: '',
    category: usedDuties?.[0] || 'Daily Service',
    estimatedDuration: 30,
    description: '',
    color: '',
    referencePhoto: '',
    tasks: [],
    recurrence: {
      type: 'daily',
      weekDays: [],
      fortnightWeek: 'A',
      monthlyMode: 'day',
      monthDay: 1,
      nthOrdinal: '1',
      nthWeekday: 'Monday',
      everyXDays: 1,
    },
  });

  const [newTask, setNewTask] = useState({ text: '' });
  const [photoBusy, setPhotoBusy] = useState(false);

  const onPickPhoto = async (e) => {
    const file = e?.target?.files?.[0];
    if (!file) return;
    setPhotoBusy(true);
    try {
      const url = await uploadDutyReferencePhoto(file);
      if (url) setFormData(prev => ({ ...prev, referencePhoto: url }));
    } catch (err) {
      console.warn('[CreateTemplateModal] photo upload failed:', err?.message);
    } finally {
      setPhotoBusy(false);
      if (e?.target) e.target.value = '';
    }
  };

  // Inline duty (category) state — seed only from used duties
  const [duties, setDuties] = useState(
    usedDuties?.length > 0 ? usedDuties : DEFAULT_DUTIES
  );
  const [addingCat, setAddingCat] = useState(false);
  const [newDutyInput, setNewDutyInput] = useState('');

  const handleAddDuty = () => {
    const trimmed = newDutyInput?.trim();
    if (!trimmed) return;
    if (!duties?.includes(trimmed)) setDuties(prev => [...prev, trimmed]);
    setFormData(prev => ({ ...prev, category: trimmed }));
    setNewDutyInput('');
    setAddingCat(false);
  };

  const handleAddTask = () => {
    if (!newTask?.text?.trim()) return;
    const task = { id: `task-${Date.now()}`, text: newTask?.text?.trim() };
    setFormData(prev => ({ ...prev, tasks: [...prev?.tasks, task] }));
    setNewTask({ text: '' });
  };

  const handleRemoveTask = (taskId) => {
    setFormData(prev => ({
      ...prev,
      tasks: prev?.tasks?.filter(t => t?.id !== taskId),
    }));
  };

  const toggleWeekDay = (day) => {
    setFormData(prev => {
      const days = prev?.recurrence?.weekDays?.includes(day)
        ? prev?.recurrence?.weekDays?.filter(d => d !== day)
        : [...prev?.recurrence?.weekDays, day];
      return { ...prev, recurrence: { ...prev?.recurrence, weekDays: days } };
    });
  };

  const updateRecurrence = (field, value) => {
    setFormData(prev => ({
      ...prev,
      recurrence: { ...prev?.recurrence, [field]: value },
    }));
  };

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!formData?.name?.trim() || formData?.tasks?.length === 0) return;
    onCreate({ ...formData });
  };

  const rec = formData?.recurrence;
  const showDays = rec?.type === 'weekly' || rec?.type === 'fortnightly';

  return (
    <ModalShell
      onClose={onClose}
      isDirty={!!formData?.name?.trim() || formData?.tasks?.length > 0}
      panelClassName="jm-panel md"
    >
      <div className="jm-head dsr-tpl-head">
        <div>
          <h2 className="jm-title">New <em>duty</em></h2>
        </div>
        <button onClick={onClose} className="jm-x" title="Close">
          <Icon name="X" size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="jm-body" id="dsr-create-template-form">
        {/* Name */}
        <div className="dsr-tpl-arow">
          <span className="dsr-tpl-k">Name<span className="req">required</span></span>
          <div className="dsr-tpl-v">
            <input
              id="ctpl-name"
              autoFocus
              type="text"
              className="jm-input"
              placeholder="e.g. Crew mess"
              value={formData?.name}
              onChange={(e) => setFormData(prev => ({ ...prev, name: e?.target?.value }))}
            />
          </div>
        </div>

        {/* Repeats */}
        <div className="dsr-tpl-arow">
          <span className="dsr-tpl-k">Repeats</span>
          <div className="dsr-tpl-v">
            <select
              className="jm-select"
              value={rec?.type || ''}
              onChange={(e) => updateRecurrence('type', e?.target?.value)}
            >
              {REPEATS_OPTIONS?.map(o => (
                <option key={o?.value} value={o?.value}>{o?.label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Weekly / fortnightly — day picker */}
        {showDays && (
          <div className="dsr-tpl-arow top">
            <span className="dsr-tpl-k">Days</span>
            <div className="dsr-tpl-v">
              <div className="dsr-days">
                {DAYS?.map(d => (
                  <button
                    key={d?.key}
                    type="button"
                    onClick={() => toggleWeekDay(d?.key)}
                    className={`dsr-dtg${rec?.weekDays?.includes(d?.key) ? ' on' : ''}`}
                  >
                    {d?.label?.slice(0, 1)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Fortnightly — which week */}
        {rec?.type === 'fortnightly' && (
          <div className="dsr-tpl-arow">
            <span className="dsr-tpl-k">Week</span>
            <div className="dsr-tpl-v">
              <div className="dsr-days" style={{ maxWidth: 200 }}>
                {['A', 'B']?.map(w => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => updateRecurrence('fortnightWeek', w)}
                    className={`dsr-dtg${rec?.fortnightWeek === w ? ' on' : ''}`}
                  >
                    Week {w}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Monthly pattern */}
        {rec?.type === 'monthly' && (
          <div className="dsr-tpl-block">
            <span className="dsr-tpl-blabel">Monthly pattern</span>
            <div className="dsr-days" style={{ maxWidth: 320, marginBottom: rec?.monthlyMode ? 14 : 0 }}>
              <button
                type="button"
                onClick={() => updateRecurrence('monthlyMode', 'day')}
                className={`dsr-dtg${rec?.monthlyMode === 'day' ? ' on' : ''}`}
              >
                Day of month
              </button>
              <button
                type="button"
                onClick={() => updateRecurrence('monthlyMode', 'nth')}
                className={`dsr-dtg${rec?.monthlyMode === 'nth' ? ' on' : ''}`}
              >
                Nth weekday
              </button>
            </div>

            {rec?.monthlyMode === 'day' && (
              <div className="dsr-tpl-inlinerow">
                <span className="txt">Day</span>
                <input
                  type="number"
                  min={1}
                  max={31}
                  className="jm-input narrow"
                  style={{ width: 78 }}
                  value={rec?.monthDay}
                  onChange={(e) => updateRecurrence('monthDay', parseInt(e?.target?.value) || 1)}
                />
                <span className="txt">of the month</span>
              </div>
            )}

            {rec?.monthlyMode === 'nth' && (
              <div className="dsr-tpl-inlinerow">
                <span className="txt">The</span>
                <select
                  className="jm-select auto"
                  style={{ width: 'auto' }}
                  value={rec?.nthOrdinal}
                  onChange={(e) => updateRecurrence('nthOrdinal', e?.target?.value)}
                >
                  {ORDINALS?.map(o => (
                    <option key={o?.value} value={o?.value}>{o?.label}</option>
                  ))}
                </select>
                <select
                  className="jm-select auto"
                  style={{ width: 'auto' }}
                  value={rec?.nthWeekday}
                  onChange={(e) => updateRecurrence('nthWeekday', e?.target?.value)}
                >
                  {WEEKDAYS?.map(w => (
                    <option key={w?.value} value={w?.value}>{w?.label}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}

        {/* Custom — every X days */}
        {rec?.type === 'custom' && (
          <div className="dsr-tpl-arow">
            <span className="dsr-tpl-k">Every</span>
            <div className="dsr-tpl-v dsr-tpl-inlinerow">
              <input
                type="number"
                min={1}
                className="jm-input"
                style={{ width: 78 }}
                value={rec?.everyXDays}
                onChange={(e) => updateRecurrence('everyXDays', parseInt(e?.target?.value) || 1)}
              />
              <span className="txt">days</span>
            </div>
          </div>
        )}

        {/* Category */}
        <div className="dsr-tpl-arow">
          <span className="dsr-tpl-k">Category</span>
          <div className="dsr-tpl-v">
            {addingCat ? (
              <div className="dsr-tpl-newcat">
                <input
                  autoFocus
                  type="text"
                  className="jm-input"
                  value={newDutyInput}
                  onChange={(e) => setNewDutyInput(e?.target?.value)}
                  onKeyDown={(e) => {
                    if (e?.key === 'Enter') { e?.preventDefault(); handleAddDuty(); }
                    if (e?.key === 'Escape') { setAddingCat(false); setNewDutyInput(''); }
                  }}
                  placeholder="New category name…"
                />
                <button type="button" className="dsr-tpl-iconbtn key" onClick={handleAddDuty} disabled={!newDutyInput?.trim()} title="Add category">
                  <Icon name="Check" size={16} />
                </button>
                <button type="button" className="dsr-tpl-iconbtn" onClick={() => { setAddingCat(false); setNewDutyInput(''); }} title="Cancel">
                  <Icon name="X" size={16} />
                </button>
              </div>
            ) : (
              <select
                className="jm-select"
                value={formData?.category || ''}
                onChange={(e) => {
                  if (e?.target?.value === '__new__') { setAddingCat(true); return; }
                  setFormData(prev => ({ ...prev, category: e?.target?.value }));
                }}
              >
                {duties?.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
                <option value="__new__">+ New category…</option>
              </select>
            )}
          </div>
        </div>

        {/* Estimated duration */}
        <div className="dsr-tpl-arow">
          <span className="dsr-tpl-k">Duration<span className="opt">optional</span></span>
          <div className="dsr-tpl-v">
            <span className="dsr-dur">
              <input
                type="number"
                min={5}
                value={formData?.estimatedDuration}
                onChange={(e) => setFormData(prev => ({ ...prev, estimatedDuration: parseInt(e?.target?.value) }))}
              />
              <span className="u">minutes</span>
            </span>
          </div>
        </div>

        {/* Colour — the chip colour on the schedule */}
        <div className="dsr-tpl-arow top">
          <span className="dsr-tpl-k">Colour<span className="opt">optional</span></span>
          <div className="dsr-tpl-v">
            <div className="dsr-swatches">
              {DUTY_COLORS?.map(c => (
                <button
                  key={c}
                  type="button"
                  className={`dsr-sw${formData?.color === c ? ' on' : ''}`}
                  style={{ background: c }}
                  onClick={() => setFormData(prev => ({ ...prev, color: prev?.color === c ? '' : c }))}
                  title={formData?.color === c ? 'Selected — tap to clear' : 'Use this colour'}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Reference photo — "what good looks like" */}
        <div className="dsr-tpl-arow top">
          <span className="dsr-tpl-k">Photo<span className="opt">optional</span></span>
          <div className="dsr-tpl-v">
            <div className="dsr-tpl-photo">
              {formData?.referencePhoto ? (
                <>
                  <img src={formData?.referencePhoto} className="dsr-tpl-thumb" alt="Reference" />
                  <label className="dsr-tpl-photobtn">
                    {photoBusy ? 'Uploading…' : 'Replace'}
                    <input type="file" accept="image/*" hidden onChange={onPickPhoto} disabled={photoBusy} />
                  </label>
                  <button type="button" className="dsr-tpl-photoremove" onClick={() => setFormData(prev => ({ ...prev, referencePhoto: '' }))}>
                    Remove
                  </button>
                </>
              ) : (
                <label className="dsr-tpl-photobtn">
                  <Icon name="ImagePlus" size={16} />
                  {photoBusy ? 'Uploading…' : 'Add photo'}
                  <input type="file" accept="image/*" hidden onChange={onPickPhoto} disabled={photoBusy} />
                </label>
              )}
            </div>
          </div>
        </div>

        {/* Notes */}
        <div className="dsr-tpl-notes">
          <label className="jm-label" htmlFor="ctpl-notes">Notes<span className="opt">optional</span></label>
          <textarea
            id="ctpl-notes"
            className="dsr-tpl-note"
            placeholder="How it should be done, standards, anything the crew should know…"
            value={formData?.description}
            onChange={(e) => setFormData(prev => ({ ...prev, description: e?.target?.value }))}
          />
        </div>

        {/* Tasks */}
        <div className="dsr-tpl-tasks">
          <div className="dsr-tpl-taskhead">
            <span className="jm-label">Tasks<span className="req">at least one</span></span>
            {formData?.tasks?.length > 0 && (
              <span className="cnt">{formData?.tasks?.length} added</span>
            )}
          </div>

          {formData?.tasks?.map(task => (
            <div key={task?.id} className="dsr-trow">
              <span className="pip" />
              <span className="tt">{task?.text}</span>
              <button
                type="button"
                onClick={() => handleRemoveTask(task?.id)}
                className="rx"
                title="Remove task"
              >
                <Icon name="X" size={15} />
              </button>
            </div>
          ))}

          <div className="dsr-tpl-addrow">
            <input
              type="text"
              placeholder="Add a task…"
              value={newTask?.text}
              onChange={(e) => setNewTask({ text: e?.target?.value })}
              onKeyDown={(e) => { if (e?.key === 'Enter') { e?.preventDefault(); handleAddTask(); } }}
            />
            <button
              type="button"
              className="dsr-tpl-addbtn"
              onClick={handleAddTask}
              disabled={!newTask?.text?.trim()}
            >
              Add
            </button>
          </div>
        </div>
      </form>

      <div className="jm-foot">
        <button type="button" className="jm-btn ghost" onClick={onClose}>Cancel</button>
        <div className="spacer" />
        <button
          type="submit"
          form="dsr-create-template-form"
          className="jm-btn primary"
          disabled={!formData?.name?.trim() || formData?.tasks?.length === 0}
        >
          Create duty
        </button>
      </div>
    </ModalShell>
  );
};

export default CreateTemplateModal;
