import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from '../../../components/AppIcon';
import '../job-modals.css';

/**
 * Editorial searchable multi-select for crew assignees.
 *
 * Replaces the generic <Select multiple searchable> in the Jobs modals so
 * every control in a panel reads as one system. Selected people show as
 * removable chips; the menu filters as you type.
 *
 * Department-first (optional): pass `ownDeptId` and give each option a `dept`
 * (its department id) and the menu shows YOUR team first, keeps the search
 * reaching everyone on board, and offers an "Add from another team" row that
 * opens the other departments grouped — the collaborate / handover case,
 * without a toggle. Command tier (`allByDefault`) sees the whole crew grouped
 * from the start. With no `ownDeptId` it stays the old flat list, so the
 * other callers are unchanged.
 *
 * Props:
 *   options      - [{ value, label, description?, dept? }]
 *   value        - array of selected `value`s (or a single value / null)
 *   onChange     - fn(nextValueArray) — always called with an array
 *   multiple     - allow more than one selection (default true)
 *   ownDeptId    - the viewer's / job's department id → enables grouping
 *   allByDefault - show the whole crew grouped up front (command tier)
 *   placeholder, disabled, emptyLabel
 */
const AssigneePicker = ({
  options = [],
  value,
  onChange,
  multiple = true,
  ownDeptId = null,
  allByDefault = false,
  placeholder = 'Select crew…',
  disabled = false,
  emptyLabel = 'No crew match that search',
}) => {
  const [open, setOpen] = useState(false);
  // Drawn on document.body. Inside the job drawer this menu was clipped by
  // the scrolling panel: its search field showed and the crew underneath did
  // not, which read as an empty list rather than a hidden one.
  const [rect, setRect] = useState(null);
  const [flipUp, setFlipUp] = useState(false);
  const [query, setQuery] = useState('');
  // "Add from another team" — stays folded until asked for, so the common
  // case (assign within your own department) is the whole list.
  const [expandOther, setExpandOther] = useState(false);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);

  const grouped = !!ownDeptId;

  const selected = useMemo(() => {
    if (Array.isArray(value)) return value;
    return value === null || value === undefined || value === '' ? [] : [value];
  }, [value]);

  const selectedOptions = selected
    ?.map(v => options?.find(o => o?.value === v) || { value: v, label: String(v) })
    ?.filter(Boolean);

  const filtered = useMemo(() => {
    const q = query?.trim()?.toLowerCase();
    if (!q) return options;
    return options?.filter(o =>
      `${o?.label || ''} ${o?.description || ''}`?.toLowerCase()?.includes(q)
    );
  }, [options, query]);

  // Your team vs everyone else, for the grouped view.
  const ownTeam = useMemo(
    () => (grouped ? options?.filter(o => o?.dept && o?.dept === ownDeptId) : []),
    [grouped, options, ownDeptId],
  );
  const otherByDept = useMemo(() => {
    if (!grouped) return [];
    const map = new Map();
    options?.forEach(o => {
      if (o?.dept && o?.dept === ownDeptId) return;
      const key = o?.description || 'Other';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(o);
    });
    return [...map.entries()];
  }, [grouped, options, ownDeptId]);
  const otherCount = useMemo(
    () => otherByDept.reduce((n, [, arr]) => n + arr.length, 0),
    [otherByDept],
  );

  // Close on outside click
  useEffect(() => {
    if (!open || !wrapRef?.current) { setRect(null); return undefined; }
    const measure = () => {
      const box = wrapRef?.current?.getBoundingClientRect();
      if (!box) return;
      setRect(box);
      setFlipUp(window.innerHeight - box.bottom < 280);
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true); // capture: drawer scrolls too
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) { setExpandOther(false); return undefined; }
    const onDown = (e) => {
      if (wrapRef?.current && !wrapRef?.current?.contains(e?.target)) {
        setOpen(false);
        setQuery('');
      }
    };
    document?.addEventListener('mousedown', onDown);
    return () => document?.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open && inputRef?.current) inputRef?.current?.focus();
  }, [open]);

  const toggle = (optValue) => {
    if (!multiple) {
      onChange?.([optValue]);
      setOpen(false);
      setQuery('');
      return;
    }
    const next = selected?.includes(optValue)
      ? selected?.filter(v => v !== optValue)
      : [...selected, optValue];
    onChange?.(next);
  };

  const remove = (optValue) => onChange?.(selected?.filter(v => v !== optValue));

  const renderOption = (o) => {
    const on = selected?.includes(o?.value);
    return (
      <button
        type="button"
        key={o?.value}
        className={`jm-option${on ? ' on' : ''}`}
        onClick={() => toggle(o?.value)}
      >
        <span style={{ flex: 1, minWidth: 0 }}>
          {o?.label}
          {o?.description && <span className="jm-combo-desc">{o?.description}</span>}
        </span>
        {on && <Icon name="Check" size={14} />}
      </button>
    );
  };

  const renderGroup = (head, opts) => (
    <React.Fragment key={head}>
      <p className="jm-optgroup">{head}</p>
      {opts?.map(renderOption)}
    </React.Fragment>
  );

  // What fills the menu, depending on query / grouping.
  const renderMenuBody = () => {
    const q = query?.trim();
    if (q) {
      return filtered?.length === 0
        ? <p className="jm-combo-empty">{emptyLabel}</p>
        : filtered?.map(renderOption);
    }
    if (grouped && allByDefault) {
      return (
        <>
          {ownTeam?.length > 0 && renderGroup('Your team', ownTeam)}
          {otherByDept.map(([dept, opts]) => renderGroup(dept, opts))}
        </>
      );
    }
    if (grouped) {
      return (
        <>
          {ownTeam?.length > 0
            ? ownTeam.map(renderOption)
            : <p className="jm-combo-empty">No one in your team yet</p>}
          {otherCount > 0 && (
            expandOther
              ? otherByDept.map(([dept, opts]) => renderGroup(dept, opts))
              : (
                <button type="button" className="jm-addteam" onClick={() => setExpandOther(true)}>
                  <span className="jm-addteam-ico"><Icon name="Plus" size={13} /></span>
                  Add from another team
                  <Icon name="ChevronRight" size={14} className="jm-addteam-ch" />
                </button>
              )
          )}
        </>
      );
    }
    return filtered?.length === 0
      ? <p className="jm-combo-empty">{emptyLabel}</p>
      : filtered?.map(renderOption);
  };

  return (
    <div className="jm-combo" ref={wrapRef}>
      <button
        type="button"
        className={`jm-combo-control${open ? ' open' : ''}`}
        onClick={() => !disabled && setOpen(o => !o)}
        disabled={disabled}
      >
        {selectedOptions?.length === 0 ? (
          <span className="ph">{placeholder}</span>
        ) : (
          <span className="jm-combo-chips">
            {selectedOptions?.map(o => (
              <span key={o?.value} className="jm-tag accent">
                {o?.label}
                <span
                  role="button"
                  tabIndex={-1}
                  title="Remove"
                  onClick={(e) => { e?.stopPropagation(); remove(o?.value); }}
                  style={{ display: 'flex', cursor: 'pointer' }}
                >
                  <Icon name="X" size={10} />
                </span>
              </span>
            ))}
          </span>
        )}
        <Icon name="ChevronDown" size={14} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>

      {open && rect && createPortal(
        <div
          className={`jm-combo-menu portal${flipUp ? ' up' : ''}`}
          style={{
            left: rect.left,
            width: rect.width,
            ...(flipUp
              ? { bottom: window.innerHeight - rect.top + 6 }
              : { top: rect.bottom + 6 }),
          }}
          // It is outside wrapRef now, so without this the click-outside test
          // would read picking someone as clicking away.
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="jm-combo-search">
            <Icon name="Search" size={13} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              placeholder={grouped ? 'Search anyone on board…' : 'Search crew…'}
              onChange={(e) => setQuery(e?.target?.value)}
            />
          </div>
          {renderMenuBody()}
        </div>,
        document.body,
      )}
    </div>
  );
};

export default AssigneePicker;
