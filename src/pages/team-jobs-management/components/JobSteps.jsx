import React, { useCallback, useEffect, useRef, useState } from 'react';
import Icon from '../../../components/AppIcon';
import {
  loadJobSteps,
  addJobStep,
  setJobStepDone,
  renameJobStep,
  removeJobStep,
} from '../utils/jobSteps';
import { logActivity } from '../utils/jobActivity';
import '../job-modals.css';

/**
 * Steps — the small pieces inside one job, the way To Do does them.
 *
 * Ticking one is instant and optimistic; the write follows. Adding keeps the
 * field focused so a job can be broken into five steps without reaching for
 * the mouse, which is the only reason anyone bothers to break one down at all.
 *
 * Distinct from the duty set checklist, which comes from a rotation template
 * and is the same every time that round comes round. These belong to this job.
 */
const JobSteps = ({ job, activeTenantId, currentUserId, userName = null, canInteract = true, onStateChange, clearRef }) => {
  // Steps are part of the job's story, so adding / ticking / removing one is
  // recorded in the activity log the same way the other edits are. Best-effort:
  // a failed log never blocks the step change itself.
  const logStep = (summary) => logActivity({
    job, tenantId: activeTenantId, kind: 'step', field: 'steps',
    summary, userId: currentUserId, userName,
  });
  const [steps, setSteps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [addFocused, setAddFocused] = useState(false);
  const inputRef = useRef(null);

  const jobId = job?.supabase_id || job?.id || null;

  const refresh = useCallback(async () => {
    if (!jobId || !activeTenantId) { setLoading(false); return; }
    try {
      setSteps(await loadJobSteps({ job, tenantId: activeTenantId }));
      setError(null);
    } catch (err) {
      console.warn('[JobSteps] load failed:', err);
      setError('Could not load this job’s steps.');
    } finally {
      setLoading(false);
    }
    // the job object is rebuilt each render; its id decides what to load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, activeTenantId]);

  useEffect(() => { refresh(); }, [refresh]);

  // Report the count up so the collapsed Steps row can read back "2 of 3 done".
  useEffect(() => {
    onStateChange?.({ total: steps?.length || 0, done: steps?.filter(s => s?.done)?.length || 0 });
    // onStateChange is guarded against no-op updates by the parent
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps]);

  // Clear every step — wired to the × on the collapsed row via clearRef.
  const clearAll = useCallback(async () => {
    const ids = (steps || [])?.map(s => s?.id)?.filter(Boolean);
    if (ids?.length === 0) return;
    setSteps([]);
    try {
      await Promise.all(ids.map(id => removeJobStep({ stepId: id })));
    } catch (err) {
      console.warn('[JobSteps] clear all failed:', err);
      setError('Could not clear the steps.');
      refresh();
    }
  }, [steps, refresh]);

  useEffect(() => {
    if (clearRef) clearRef.current = clearAll;
    return () => { if (clearRef) clearRef.current = null; };
  }, [clearRef, clearAll]);

  const handleAdd = async () => {
    const text = draft?.trim();
    if (!text || adding) return;
    setAdding(true);
    try {
      const step = await addJobStep({
        job, tenantId: activeTenantId, text, userId: currentUserId, after: steps,
      });
      if (step) setSteps(prev => [...prev, step]);
      logStep(`added the step “${text}”`);
      setDraft('');
      setError(null);
      inputRef?.current?.focus();
    } catch (err) {
      console.warn('[JobSteps] add failed:', err);
      setError('That step did not save. Try again.');
    } finally {
      setAdding(false);
    }
  };

  const handleToggle = async (step) => {
    const next = !step?.done;
    setSteps(prev => prev?.map(s => (s?.id === step?.id ? { ...s, done: next } : s)));
    try {
      await setJobStepDone({ stepId: step?.id, done: next, userId: currentUserId });
      logStep(next ? `ticked off the step “${step?.text}”` : `reopened the step “${step?.text}”`);
    } catch (err) {
      console.warn('[JobSteps] toggle failed:', err);
      setSteps(prev => prev?.map(s => (s?.id === step?.id ? { ...s, done: !next } : s)));
      setError('That tick did not save.');
    }
  };

  const handleRename = async (step, text) => {
    const clean = String(text || '')?.trim();
    if (!clean || clean === step?.text) return;
    setSteps(prev => prev?.map(s => (s?.id === step?.id ? { ...s, text: clean } : s)));
    try {
      await renameJobStep({ stepId: step?.id, text: clean });
    } catch (err) {
      console.warn('[JobSteps] rename failed:', err);
      setError('That change did not save.');
    }
  };

  const handleRemove = async (step) => {
    setSteps(prev => prev?.filter(s => s?.id !== step?.id));
    try {
      await removeJobStep({ stepId: step?.id });
      logStep(`removed the step “${step?.text}”`);
    } catch (err) {
      console.warn('[JobSteps] remove failed:', err);
      setError('Could not remove that step.');
      refresh();
    }
  };

  if (loading) return null;

  const done = steps?.filter(s => s?.done)?.length || 0;

  return (
    <div className="cd-steps">
      {steps?.length > 0 && (
        <div className="cd-steplist">
          {steps?.map(step => (
            <div key={step?.id} className={`cd-step${step?.done ? ' done' : ''}`}>
              <button
                type="button"
                className={`cd-stepcheck${step?.done ? ' on' : ''}`}
                disabled={!canInteract}
                onClick={() => handleToggle(step)}
                title={step?.done ? 'Not done after all' : 'Mark this step done'}
                aria-pressed={step?.done}
              >
                {step?.done && <Icon name="Check" size={11} />}
              </button>

              {canInteract ? (
                <input
                  type="text"
                  className="cd-steptext"
                  defaultValue={step?.text}
                  onBlur={(e) => handleRename(step, e?.target?.value)}
                  onKeyDown={(e) => { if (e?.key === 'Enter') e?.currentTarget?.blur(); }}
                  aria-label="Step"
                />
              ) : (
                <span className="cd-steptext ro">{step?.text}</span>
              )}

              {canInteract && (
                <button
                  type="button"
                  className="cd-stepx"
                  onClick={() => handleRemove(step)}
                  title="Remove this step"
                >
                  <Icon name="X" size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {canInteract && (
        /* The new-step row is a tick box and a blank line — no "Add a step"
            text. It isn't counted in the total until it has text and is saved
            (Enter), which keeps the field focused for the next one. */
        <div className="cd-stepadd">
          <span className="cd-stepcheck add" aria-hidden="true" onClick={() => inputRef?.current?.focus()} />
          <input
            ref={inputRef}
            type="text"
            className="cd-stepinput"
            /* The ghost text clears the moment the line is clicked into, not
                only once a letter is typed. */
            placeholder={addFocused ? '' : 'Add step'}
            aria-label="New step"
            value={draft}
            onFocus={() => setAddFocused(true)}
            onBlur={() => setAddFocused(false)}
            onChange={(e) => setDraft(e?.target?.value)}
            onKeyDown={(e) => {
              if (e?.key === 'Enter') { e?.preventDefault(); handleAdd(); }
              if (e?.key === 'Escape') setDraft('');
            }}
          />
          {adding && <span className="jm-spin sm cd-stepadding" />}
        </div>
      )}

      {steps?.length > 0 && (
        <p className="cd-stepcount">{done} of {steps?.length} done</p>
      )}

      {error && (
        <p className="jm-err">
          <Icon name="AlertCircle" size={11} />
          {error}
        </p>
      )}
    </div>
  );
};

export default JobSteps;
