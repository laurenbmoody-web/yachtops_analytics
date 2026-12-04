import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/AppIcon';

// Inline quick actions for a job card — assign, due date, priority — so the
// everyday changes happen straight from the card without opening the drawer.
// Each button opens a small popover anchored to it. Completion stays the
// card's existing left-hand checkbox.

const PRIORITIES = [
  { key: 'high', label: 'High', color: '#C0453C' },
  { key: 'medium', label: 'Medium', color: '#C08A2E' },
  { key: 'low', label: 'Low', color: '#4F8A5B' },
];

const initialsOf = (name) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts[1]?.[0] || '')).toUpperCase();
};

const pad = (n) => String(n).padStart(2, '0');
const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ukShort = (iso) => {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('T')[0].split('-');
  return `${d}/${m}`;
};

// A small popover anchored to a button, portalled to the body so it is never
// clipped by the card. Closes on outside click or Escape.
function Popover({ anchorRef, onClose, children }) {
  const popRef = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const el = anchorRef?.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = 240;
    let left = r.right - width;
    left = Math.max(10, Math.min(left, window.innerWidth - width - 10));
    // Bound the popover to the viewport and scroll inside it, so a long list
    // (people + teams) is never clipped off the bottom of the screen. Flip it
    // above the anchor when there's more room up there.
    const gap = 6;
    const margin = 12;
    const spaceBelow = window.innerHeight - r.bottom - margin;
    const spaceAbove = r.top - margin;
    const flipUp = spaceBelow < 240 && spaceAbove > spaceBelow;
    const maxH = Math.max(160, Math.min(440, (flipUp ? spaceAbove : spaceBelow) - gap));
    if (flipUp) {
      setPos({ bottom: window.innerHeight - r.top + gap, left, width, maxH });
    } else {
      setPos({ top: r.bottom + gap, left, width, maxH });
    }
  }, [anchorRef]);

  useEffect(() => {
    const onDown = (e) => {
      if (popRef.current && !popRef.current.contains(e.target) && !anchorRef?.current?.contains(e.target)) onClose();
    };
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey); };
  }, [anchorRef, onClose]);

  if (!pos) return null;
  return createPortal(
    <div
      ref={popRef}
      className="tj-qa-pop"
      style={{
        top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width,
        maxHeight: pos.maxH, overflowY: 'auto',
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

export default function JobQuickActions({ job, teamMembers = [], departments = [], onUpdate }) {
  const [open, setOpen] = useState(null); // 'assign' | 'due' | 'priority'
  const [revealed, setRevealed] = useState(false); // touch: ⋯ expands the rail
  const assignRef = useRef(null);
  const dueRef = useRef(null);
  const prioRef = useRef(null);

  // A job can be on more than one person (it may take a few to get it done).
  const assigneeIds = (Array.isArray(job?.assignees) && job.assignees.length)
    ? job.assignees
    : (job?.assigned_to ? [job.assigned_to] : []);
  const memberOf = (id) => teamMembers.find((m) => m?.id === id || m?.user_id === id) || null;
  const assignedMembers = assigneeIds.map(memberOf); // may contain nulls (not loaded)
  const assignedCount = assigneeIds.length;
  // Other teams you can hand the whole job to (not the job's own department).
  const otherDepts = (departments || []).filter((d) => d?.id && d?.id !== job?.department_id);
  const targetTeamId = job?.target_department_id || null;
  const toggleTeam = (id) => onUpdate?.(job?.id, { target_department_id: targetTeamId === id ? null : id });
  const priority = ['high', 'medium', 'low'].includes(job?.priority) ? job.priority : null;
  const prioMeta = PRIORITIES.find((p) => p.key === priority) || null;
  const due = job?.dueDate || job?.due_date || null;

  const close = () => setOpen(null);
  const toggle = (which) => (e) => { e.stopPropagation(); setOpen((o) => (o === which ? null : which)); };

  const pick = (patch) => { onUpdate?.(job?.id, patch); close(); };

  // Assign is multi-select: tapping a name adds or removes them, and the
  // popover stays open so you can put a job on a few people at once.
  const toggleAssignee = (id) => {
    const next = assigneeIds.includes(id)
      ? assigneeIds.filter((x) => x !== id)
      : [...assigneeIds, id];
    onUpdate?.(job?.id, { assignees: next });
  };

  // Department crew first, then everyone else — the people you'd reach for.
  const sortedMembers = [...teamMembers].sort((a, b) => {
    const ad = a?.department_id === job?.department_id ? 0 : 1;
    const bd = b?.department_id === job?.department_id ? 0 : 1;
    if (ad !== bd) return ad - bd;
    return String(a?.name || '').localeCompare(String(b?.name || ''));
  });

  const quickDue = (offsetDays) => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    return toISO(d);
  };

  return (
    <div className={`tj-qa${open ? ' is-open' : ''}${revealed ? ' revealed' : ''}`} onClick={(e) => e.stopPropagation()}>
      {/* Touch only: a single ⋯ that reveals the rail, so phone cards stay calm.
          Hidden on pointer devices (CSS), where the rail shows on hover. */}
      <button
        type="button"
        className="tj-qa-more"
        title={revealed ? 'Hide actions' : 'Quick actions'}
        aria-label="Quick actions"
        aria-expanded={revealed}
        onClick={(e) => { e.stopPropagation(); setRevealed((v) => !v); }}
      >
        <Icon name="MoreHorizontal" size={16} />
      </button>

      {/* Assign — shows who's on the job (stays visible without hovering) */}
      <button
        ref={assignRef}
        type="button"
        className={`tj-qa-btn${open === 'assign' ? ' active' : ''}${assignedCount ? ' persist ava' : ''}`}
        title={assignedCount
          ? `Assigned to ${assignedMembers.map((m) => m?.name || 'someone').join(', ')}`
          : 'Assign'}
        aria-label={assignedCount ? 'Change who this is assigned to' : 'Assign'}
        onClick={toggle('assign')}
      >
        {assignedCount === 0
          ? <Icon name="UserPlus" size={14} />
          : (
            <span className="tj-qa-stack">
              {assignedMembers.slice(0, 2).map((m, i) => (
                <span key={i} className="tj-qa-ava xs">{m ? initialsOf(m.name) : '?'}</span>
              ))}
              {assignedCount > 2 && <span className="tj-qa-count">+{assignedCount - 2}</span>}
            </span>
          )}
      </button>

      {/* Due date */}
      <button
        ref={dueRef}
        type="button"
        className={`tj-qa-btn${open === 'due' ? ' active' : ''}${due ? ' has' : ''}`}
        title={due ? `Due ${ukShort(due)}` : 'Set due date'}
        aria-label="Set due date"
        onClick={toggle('due')}
      >
        <Icon name="Calendar" size={14} />
      </button>

      {/* Priority */}
      <button
        ref={prioRef}
        type="button"
        className={`tj-qa-btn${open === 'priority' ? ' active' : ''}`}
        title={prioMeta ? `${prioMeta.label} priority` : 'Set priority'}
        aria-label="Set priority"
        onClick={toggle('priority')}
        style={prioMeta ? { color: prioMeta.color } : undefined}
      >
        <Icon name="Flag" size={14} />
      </button>

      {open === 'assign' && (
        <Popover anchorRef={assignRef} onClose={close}>
          <p className="tj-qa-ph">Assign to{assignedCount > 0 ? ` · ${assignedCount} on it` : ''}</p>
          <div className="tj-qa-list">
            {sortedMembers.length === 0 && <p className="tj-qa-empty">No crew found</p>}
            {sortedMembers.map((m) => {
              const id = m?.id || m?.user_id;
              const on = assigneeIds.includes(id);
              return (
                <button key={id} type="button" className={`tj-qa-row${on ? ' on' : ''}`}
                  onClick={() => toggleAssignee(id)}>
                  <span className="tj-qa-ava sm">{initialsOf(m?.name)}</span>
                  <span className="tj-qa-name">{m?.name}</span>
                  {on
                    ? <Icon name="Check" size={14} />
                    : <span className="tj-qa-add"><Icon name="Plus" size={13} /></span>}
                </button>
              );
            })}
          </div>
          {otherDepts.length > 0 && (
            <>
              <p className="tj-qa-ph sub">Send to a team</p>
              <div className="tj-qa-list">
                {otherDepts.map((d) => {
                  const on = targetTeamId === d.id;
                  return (
                    <button key={d.id} type="button" className={`tj-qa-row${on ? ' on' : ''}`}
                      onClick={() => toggleTeam(d.id)}>
                      <span className="tj-qa-ava sm team"><Icon name="Users" size={12} /></span>
                      <span className="tj-qa-name">{d.name} team</span>
                      {on
                        ? <Icon name="Check" size={14} />
                        : <span className="tj-qa-add"><Icon name="Plus" size={13} /></span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          {(assignedCount > 0 || targetTeamId) && (
            <button type="button" className="tj-qa-clear"
              onClick={() => pick({ assignees: [], target_department_id: null })}>
              <Icon name="UserMinus" size={13} />Clear all
            </button>
          )}
        </Popover>
      )}

      {open === 'due' && (
        <Popover anchorRef={dueRef} onClose={close}>
          <p className="tj-qa-ph">Due date</p>
          <div className="tj-qa-dues">
            <button type="button" className="tj-qa-due" onClick={() => pick({ dueDate: quickDue(0) })}>Today</button>
            <button type="button" className="tj-qa-due" onClick={() => pick({ dueDate: quickDue(1) })}>Tomorrow</button>
            <button type="button" className="tj-qa-due" onClick={() => pick({ dueDate: quickDue(7) })}>In a week</button>
          </div>
          <label className="tj-qa-date">
            <span>Pick a date</span>
            <input
              type="date"
              value={due ? String(due).split('T')[0] : ''}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => pick({ dueDate: e.target.value || null })}
            />
          </label>
          {due && (
            <button type="button" className="tj-qa-clear" onClick={() => pick({ dueDate: null })}>
              <Icon name="X" size={13} />Clear due date
            </button>
          )}
        </Popover>
      )}

      {open === 'priority' && (
        <Popover anchorRef={prioRef} onClose={close}>
          <p className="tj-qa-ph">Priority</p>
          <div className="tj-qa-list">
            {PRIORITIES.map((p) => (
              <button key={p.key} type="button" className={`tj-qa-row${priority === p.key ? ' on' : ''}`}
                onClick={() => pick({ priority: p.key })}>
                <span className="tj-qa-prio" style={{ background: p.color }} />
                <span className="tj-qa-name">{p.label}</span>
                {priority === p.key && <Icon name="Check" size={14} />}
              </button>
            ))}
          </div>
          {priority && (
            <button type="button" className="tj-qa-clear" onClick={() => pick({ priority: null })}>
              <Icon name="X" size={13} />No priority
            </button>
          )}
        </Popover>
      )}
    </div>
  );
}
