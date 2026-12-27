import React, { useState, useEffect, useCallback, useRef, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { dateLocale } from '../../../utils/dateFormat';
import Icon from '../../../components/AppIcon';
import LogoSpinner from '../../../components/LogoSpinner';
import ModalShell from '../../../components/ui/ModalShell';
import '../../team-jobs-management/job-modals.css';
import '../duty-sets.css';
import { supabase } from '../../../lib/supabaseClient';
import { dutyOccursOn } from '../utils/dutyRecurrence';
import { exportSchedulePdf } from '../utils/schedulePdf';
import { buildStatusPeriods, getStatusForDay } from '../../../utils/crewStatus';

// ── One consistent colour per duty ──
// Not chunky pills — just a dot + the duty name tinted, so the same duty keeps
// the same colour every day and you can trace how it flows across the week.
// Deep, readable tones on white (brand terracotta sits in the set).
const DUTY_COLORS = [
  '#2563EB', '#059669', '#C65A1A', '#7C3AED', '#DB2777',
  '#0891B2', '#CA8A04', '#4F46E5', '#DC2626', '#0D9488',
];
const getDutyColor = (templateId, templates) => {
  // A duty can carry its own chosen colour (set in the New/Edit modal); fall
  // back to a stable by-order colour so older duties still look right.
  const t = templates?.find(x => x?.id === templateId);
  if (t?.color) return t.color;
  const idx = templates?.findIndex(x => x?.id === templateId);
  return DUTY_COLORS[(idx >= 0 ? idx : 0) % DUTY_COLORS.length];
};
// Soft tint of a duty colour for the chip background
const tint = (hex, a = 0.12) => {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return `rgba(28,27,58,${a})`;
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

// ── Sync a team_job for a rotation assignment ──
// Creates a new job if none exists, updates if one already exists.
// Returns the job id.
const syncJobForAssignment = async ({ assignmentId, linkedJobId, tenantId, departmentId, memberId, dateKey, templateName, createdBy }) => {
  if (!tenantId || !memberId || !dateKey || !templateName) {
    console.error('[RotationCalendar] syncJobForAssignment: missing required fields', { tenantId, memberId, dateKey, templateName, createdBy });
    return null;
  }

  try {
    // Use the SECURITY DEFINER RPC to bypass RLS and ensure created_by is always set
    const { data: jobId, error } = await supabase
      ?.rpc('sync_rotation_job', {
        p_assignment_id: assignmentId || null,
        p_tenant_id: tenantId,
        p_department_id: departmentId || null,
        p_member_id: memberId,
        p_date: dateKey,
        p_title: templateName,
        p_created_by: createdBy,
      });

    if (error) {
      console.error('[RotationCalendar] syncJob RPC error:', error?.message, error);
      return null;
    }

    console.log('[RotationCalendar] syncJob RPC success, job id:', jobId);
    return jobId || null;
  } catch (err) {
    console.error('[RotationCalendar] syncJobForAssignment exception:', err);
    return null;
  }
};

// ── Delete the linked team_job for a rotation assignment ──
const deleteJobForAssignment = async (linkedJobId) => {
  if (!linkedJobId) return;
  try {
    await supabase
      ?.from('team_jobs')
      ?.delete()
      ?.eq('id', linkedJobId)
      ?.eq('source', 'rotation');
  } catch (err) {
    console.warn('[RotationCalendar] deleteJobForAssignment error:', err);
  }
};

const RotationCalendar = ({ templates, bundles, departmentId, tenantId, currentUserId, memberFilter = '', memberSort = 'default', canEdit = true, departmentName = '', vesselName = '' }) => {
  const [selectedWeek, setSelectedWeek] = useState(0);
  const [members, setMembers] = useState([]);
  const [includedMemberIds, setIncludedMemberIds] = useState([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [assignments, setAssignments] = useState({});
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [assignModal, setAssignModal] = useState(null); // { memberId, date }
  const [movePrompt, setMovePrompt] = useState(null); // confirm moving a duty off another crew member
  const [moving, setMoving] = useState(false);
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [autoRotating, setAutoRotating] = useState(false);
  const [clearingWeek, setClearingWeek] = useState(false);
  const [dragOverKey, setDragOverKey] = useState(null); // `${memberId}__${dateKey}` being dragged over
  const [dragging, setDragging] = useState(false);
  const [hideEmpty, setHideEmpty] = useState(false); // declutter: hide crew with no duties this week
  const editBtnRef = useRef(null);
  const [menuPos, setMenuPos] = useState(null); // fixed-position coords for the portaled crew menu

  // Anchor the (portaled) crew menu under its button, re-measuring on open and
  // while the page scrolls/resizes so it stays put and is never clipped by the
  // schedule card's overflow.
  useLayoutEffect(() => {
    if (!dropdownOpen) { setMenuPos(null); return; }
    const place = () => {
      const r = editBtnRef.current?.getBoundingClientRect();
      if (!r) return;
      const width = 262;
      // keep it on-screen: prefer left-aligned to the button, nudge in if needed
      let left = r.left;
      if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
      if (left < 8) left = 8;
      setMenuPos({ top: r.bottom + 6, left });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [dropdownOpen]);

  // ── Generate week dates ──
  const getWeekDates = (weekOffset = 0) => {
    const today = new Date();
    const currentDay = today?.getDay();
    const monday = new Date(today);
    monday?.setDate(today?.getDate() - (currentDay === 0 ? 6 : currentDay - 1) + weekOffset * 7);
    const dates = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d?.setDate(monday?.getDate() + i);
      dates?.push(d);
    }
    return dates;
  };

  const weekDates = getWeekDates(selectedWeek);
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  const formatDateKey = (date) => {
    const y = date?.getFullYear();
    const m = String(date?.getMonth() + 1)?.padStart(2, '0');
    const d = String(date?.getDate())?.padStart(2, '0');
    return `${y}-${m}-${d}`;
  };

  // ── Fetch department members ──
  const fetchMembers = useCallback(async () => {
    if (!departmentId || !tenantId) return;
    setLoadingMembers(true);
    try {
      const { data: tmData, error: tmError } = await supabase
        ?.from('tenant_members')
        ?.select('id, user_id, department_id, role_id, custom_role_id, org_row, org_order')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.eq('active', true);

      if (tmError) throw tmError;

      const userIds = tmData?.map(tm => tm?.user_id)?.filter(Boolean);
      if (!userIds?.length) {
        setMembers([]);
        setIncludedMemberIds([]);
        setLoadingMembers(false);
        return;
      }

      const { data: profilesData } = await supabase
        ?.from('profiles')
        ?.select('id, full_name, first_name, last_name')
        ?.in('id', userIds);

      const memberList = tmData?.map(tm => {
        const profile = profilesData?.find(p => p?.id === tm?.user_id);
        const name = profile?.full_name ||
          [profile?.first_name, profile?.last_name]?.filter(Boolean)?.join(' ') ||
          'Unknown';
        // org_row / org_order come from the Crew-management org chart: row 1 is
        // the most senior rank, and org_order places people within a row. Used
        // for the "Position (senior first)" sort so the schedule can mirror the
        // crew hierarchy. Nulls sort last.
        return {
          id: tm?.id,
          user_id: tm?.user_id,
          name,
          orgRow: tm?.org_row ?? null,
          orgOrder: tm?.org_order ?? null,
        };
      })?.filter(m => m?.name !== 'Unknown' || true);

      setMembers(memberList);
      setIncludedMemberIds(memberList?.map(m => m?.id));
    } catch (err) {
      console.warn('[RotationCalendar] fetchMembers error:', err);
    } finally {
      setLoadingMembers(false);
    }
  }, [departmentId, tenantId]);

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  // ── Fetch assignments for visible week ──
  const fetchAssignments = useCallback(async () => {
    if (!departmentId || !tenantId || !weekDates?.length) return;
    const startDate = formatDateKey(weekDates?.[0]);
    const endDate = formatDateKey(weekDates?.[6]);
    try {
      const { data, error } = await supabase
        ?.from('rotation_assignments')
        ?.select('id, member_id, date, duty_set_template_id, department_id, linked_job_id')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.gte('date', startDate)
        ?.lte('date', endDate);

      if (error) throw error;

      // A person can hold more than one duty set on a day — stairs and bridge,
      // say — so each cell keeps a list. The crew decide the pairing on the
      // day; nothing here is tied to a particular weekday.
      const map = {};
      data?.forEach(a => {
        const key = `${a?.member_id}__${a?.date}`;
        (map[key] = map[key] || [])?.push(a);
      });
      setAssignments(map);
    } catch (err) {
      console.warn('[RotationCalendar] fetchAssignments error:', err);
    }
  }, [departmentId, tenantId, selectedWeek]);

  useEffect(() => {
    fetchAssignments();
  }, [fetchAssignments]);

  // ── Toggle whether a member is in the Auto-fill rotation ──
  // This no longer hides them from the grid — it only controls who Auto-fill
  // rotates duties through. Unchecked crew still show (and can be hand-assigned).
  const toggleMember = (memberId) => {
    setIncludedMemberIds(prev =>
      prev?.includes(memberId)
        ? prev?.filter(id => id !== memberId)
        : [...prev, memberId]
    );
  };

  // Does this member hold any duty in the visible week? (drives "hide empty")
  const memberHasWeek = (memberId) =>
    weekDates?.some(d => (assignments?.[`${memberId}__${formatDateKey(d)}`] || [])?.length > 0);

  // Who Auto-fill rotates through (checked in the crew menu)
  const rotationMembers = members?.filter(m => includedMemberIds?.includes(m?.id)) || [];

  // Who shows on the grid — everyone, filtered by the crew search, sorted, and
  // (optionally) with empty rows hidden. Independent of the rotation set.
  const visibleMembers = (() => {
    let list = members || [];
    const q = memberFilter?.toLowerCase()?.trim();
    if (q) list = list.filter(m => m?.name?.toLowerCase()?.includes(q));
    if (hideEmpty) list = list.filter(m => memberHasWeek(m?.id));
    if (memberSort === 'name-asc') list = [...list].sort((a, b) => String(a?.name || '').localeCompare(String(b?.name || '')));
    else if (memberSort === 'name-desc') list = [...list].sort((a, b) => String(b?.name || '').localeCompare(String(a?.name || '')));
    else if (memberSort === 'position') {
      // Senior first, following the Crew-management org chart: org_row (rank)
      // then org_order (position within the row), name as a final tiebreak.
      // Anyone without an org position sorts to the bottom.
      const rank = (m) => ({
        row: m?.orgRow ?? Number.POSITIVE_INFINITY,
        ord: m?.orgOrder ?? Number.POSITIVE_INFINITY,
      });
      list = [...list].sort((a, b) => {
        const ra = rank(a), rb = rank(b);
        if (ra.row !== rb.row) return ra.row - rb.row;
        if (ra.ord !== rb.ord) return ra.ord - rb.ord;
        return String(a?.name || '').localeCompare(String(b?.name || ''));
      });
    }
    return list;
  })();

  // ── Handle day cell click ──
  const handleDayClick = (memberId, date) => {
    if (!canEdit) return; // view-only (e.g. a chief looking at another department)
    setAssignModal({ memberId, date });
  };

  // ── Toggle one duty set on a cell ──
  // Adding a second does not replace the first: a cell holds as many duty sets
  // as the crew agreed for that day. Passing null clears the cell entirely.
  const handleToggleAssignment = async (templateId) => {
    if (!assignModal || !tenantId || !departmentId) return;
    setSavingAssignment(true);
    const dateKey = formatDateKey(assignModal?.date);
    const key = `${assignModal?.memberId}__${dateKey}`;
    const current = assignments?.[key] || [];
    // assignModal.memberId is tenant_members.id; jobs are keyed by auth user id
    const memberRecord = members?.find(m => m?.id === assignModal?.memberId);
    const memberUserId = memberRecord?.user_id || assignModal?.memberId;

    try {
      if (templateId === null) {
        // Clear the whole cell
        for (const a of current) {
          await deleteJobForAssignment(a?.linked_job_id);
          await supabase?.from('rotation_assignments')?.delete()?.eq('id', a?.id);
        }
        setAssignments(prev => { const next = { ...prev }; delete next?.[key]; return next; });
        setAssignModal(null);
        return;
      }

      const existing = current?.find(a => a?.duty_set_template_id === templateId);

      if (existing) {
        // Already on this cell — take it off
        await deleteJobForAssignment(existing?.linked_job_id);
        await supabase?.from('rotation_assignments')?.delete()?.eq('id', existing?.id);
        setAssignments(prev => ({
          ...prev,
          [key]: (prev?.[key] || [])?.filter(a => a?.id !== existing?.id),
        }));
        return;
      }

      // Already on someone else that day → confirm a move rather than
      // duplicating (a duty is one person's job per day), same as the drag
      // path. Close the picker and hand over to the move confirm.
      const elsewhere = findDutyElsewhere(templateId, assignModal?.date, assignModal?.memberId);
      if (elsewhere) {
        setMovePrompt({
          templateId,
          templateName: getTemplateName(templateId),
          fromMember: elsewhere.member,
          assignment: elsewhere.assignment,
          toMemberId: assignModal?.memberId,
          toMember: memberRecord,
          date: assignModal?.date,
        });
        setAssignModal(null);
        return;
      }

      // Add it alongside whatever is already there
      const { data: inserted } = await supabase
        ?.from('rotation_assignments')
        ?.insert({
          tenant_id: tenantId,
          department_id: departmentId,
          member_id: assignModal?.memberId,
          date: dateKey,
          duty_set_template_id: templateId,
        })
        ?.select()
        ?.single();

      if (!inserted) return;

      const templateName = templates?.find(t => t?.id === templateId)?.name || null;
      const jobId = await syncJobForAssignment({
        assignmentId: inserted?.id,
        linkedJobId: null,
        tenantId,
        departmentId,
        memberId: memberUserId,
        dateKey,
        templateName,
        createdBy: currentUserId,
      });

      if (jobId) {
        await supabase
          ?.from('rotation_assignments')
          ?.update({ linked_job_id: jobId })
          ?.eq('id', inserted?.id);
      }

      setAssignments(prev => ({
        ...prev,
        [key]: [...(prev?.[key] || []), { ...inserted, linked_job_id: jobId || null }],
      }));
    } catch (err) {
      console.warn('[RotationCalendar] toggleAssignment error:', err);
    } finally {
      setSavingAssignment(false);
    }
  };

  // ── Add one duty to a specific cell (no-op if already there) ──
  // Shared by the drag-and-drop drop handler. Returns the inserted row.
  const addDutyToCell = async (templateId, memberId, date) => {
    if (!templateId || !memberId || !date || !tenantId || !departmentId) return null;
    const dateKey = formatDateKey(date);
    const key = `${memberId}__${dateKey}`;
    const current = assignments?.[key] || [];
    if (current?.some(a => a?.duty_set_template_id === templateId)) return null; // already placed
    const memberRecord = members?.find(m => m?.id === memberId);
    const memberUserId = memberRecord?.user_id || memberId;
    const { data: inserted } = await supabase
      ?.from('rotation_assignments')
      ?.insert({
        tenant_id: tenantId,
        department_id: departmentId,
        member_id: memberId,
        date: dateKey,
        duty_set_template_id: templateId,
      })
      ?.select()
      ?.single();
    if (!inserted) return null;
    const templateName = templates?.find(t => t?.id === templateId)?.name || null;
    const jobId = await syncJobForAssignment({
      assignmentId: inserted?.id,
      linkedJobId: null,
      tenantId,
      departmentId,
      memberId: memberUserId,
      dateKey,
      templateName,
      createdBy: currentUserId,
    });
    if (jobId) {
      await supabase?.from('rotation_assignments')?.update({ linked_job_id: jobId })?.eq('id', inserted?.id);
    }
    const row = { ...inserted, linked_job_id: jobId || null };
    setAssignments(prev => ({ ...prev, [key]: [...(prev?.[key] || []), row] }));
    return row;
  };

  // ── Drag-and-drop: drag a duty from the palette onto a day cell ──
  const handlePaletteDragStart = (templateId) => (e) => {
    try { e.dataTransfer.setData('text/plain', String(templateId)); } catch {}
    if (e?.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
    setDragging(true);
  };
  const handleCellDragOver = (memberId, date) => (e) => {
    if (!canEdit) return;
    e.preventDefault();
    if (e?.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    const key = `${memberId}__${formatDateKey(date)}`;
    if (dragOverKey !== key) setDragOverKey(key);
  };
  // Is this duty already on a DIFFERENT crew member that day? A duty is one
  // person's job per day, so dropping it elsewhere should move it, not clone it.
  const findDutyElsewhere = (templateId, date, exceptMemberId) => {
    const dateKey = formatDateKey(date);
    for (const m of (members || [])) {
      if (m?.id === exceptMemberId) continue;
      const hit = (assignments?.[`${m?.id}__${dateKey}`] || [])
        ?.find(a => String(a?.duty_set_template_id) === String(templateId));
      if (hit) return { member: m, assignment: hit };
    }
    return null;
  };

  const handleCellDrop = (memberId, date) => async (e) => {
    if (!canEdit) return;
    e.preventDefault();
    setDragOverKey(null);
    setDragging(false);
    const templateId = e?.dataTransfer?.getData('text/plain');
    if (!templateId) return;

    // Already on this same person that day → nothing to do.
    const dateKey = formatDateKey(date);
    const here = assignments?.[`${memberId}__${dateKey}`] || [];
    if (here?.some(a => String(a?.duty_set_template_id) === String(templateId))) return;

    // Already on someone else that day → confirm a move rather than duplicating.
    const elsewhere = findDutyElsewhere(templateId, date, memberId);
    if (elsewhere) {
      setMovePrompt({
        templateId,
        templateName: getTemplateName(templateId),
        fromMember: elsewhere.member,
        assignment: elsewhere.assignment,
        toMemberId: memberId,
        toMember: members?.find(m => m?.id === memberId),
        date,
      });
      return;
    }

    setSavingAssignment(true);
    try {
      await addDutyToCell(templateId, memberId, date);
    } catch (err) {
      console.warn('[RotationCalendar] drop error:', err);
    } finally {
      setSavingAssignment(false);
    }
  };

  // Confirmed move: take the duty off the other crew member (and its linked job)
  // then place it on the target, so it stays one-person-per-day.
  const performMove = async () => {
    if (!movePrompt) return;
    const { assignment, toMemberId, templateId, date } = movePrompt;
    const dateKey = formatDateKey(date);
    const fromKey = `${assignment?.member_id}__${dateKey}`;
    setMoving(true);
    try {
      await deleteJobForAssignment(assignment?.linked_job_id);
      await supabase?.from('rotation_assignments')?.delete()?.eq('id', assignment?.id);
      setAssignments(prev => ({
        ...prev,
        [fromKey]: (prev?.[fromKey] || [])?.filter(a => a?.id !== assignment?.id),
      }));
      await addDutyToCell(templateId, toMemberId, date);
      setMovePrompt(null);
    } catch (err) {
      console.warn('[RotationCalendar] move error:', err);
    } finally {
      setMoving(false);
    }
  };

  const getAssignmentsForCell = (memberId, date) => {
    const key = `${memberId}__${formatDateKey(date)}`;
    return assignments?.[key] || [];
  };

  const getTemplateName = (templateId) => {
    return templates?.find(t => t?.id === templateId)?.name || null;
  };

  // Export the week on screen (current sort / filters) to a PDF.
  const handleExportPdf = async () => {
    await exportSchedulePdf({
      vesselName,
      departmentName,
      weekDates,
      members: visibleMembers,
      dutiesForCell: (memberId, date) =>
        getAssignmentsForCell(memberId, date)
          ?.map(a => ({
            name: getTemplateName(a?.duty_set_template_id),
            color: getDutyColor(a?.duty_set_template_id, templates),
          }))
          ?.filter(x => x?.name),
    });
  };

  // ── Auto Rotate ──
  const handleAutoRotate = async () => {
    if (!templates?.length || !rotationMembers?.length || !weekDates?.length) return;
    setAutoRotating(true);
    try {
      // ── Step 0: Re-fetch current week assignments fresh to avoid stale state ──
      const currentStartDate = formatDateKey(weekDates?.[0]);
      const currentEndDate = formatDateKey(weekDates?.[6]);

      const { data: currentWeekData } = await supabase
        ?.from('rotation_assignments')
        ?.select('id, member_id, date, duty_set_template_id, linked_job_id')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.gte('date', currentStartDate)
        ?.lte('date', currentEndDate);

      // Build a fresh map of existing assignments for this week
      const currentAssignmentsMap = {};
      (currentWeekData || [])?.forEach(a => {
        const key = `${a?.member_id}__${a?.date}`;
        (currentAssignmentsMap[key] = currentAssignmentsMap[key] || [])?.push(a);
      });

      // ── Step 1: Fetch previous week's assignments to determine rotation continuity ──
      const prevWeekDates = getWeekDates(selectedWeek - 1);
      const prevStartDate = formatDateKey(prevWeekDates?.[0]);
      const prevEndDate = formatDateKey(prevWeekDates?.[6]);

      const { data: prevWeekData } = await supabase
        ?.from('rotation_assignments')
        ?.select('member_id, date, duty_set_template_id')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.gte('date', prevStartDate)
        ?.lte('date', prevEndDate)
        ?.in('member_id', rotationMembers?.map(m => m?.id));

      // ── Step 2: who holds each duty on each day already (manual/existing) ──
      // A duty is done once per day by one person, so if it is already placed
      // that day we leave it and continue the rotation after whoever has it.
      const holderByDutyDate = {}; // `${dutyId}__${date}` → member_id
      Object.values(currentAssignmentsMap)?.forEach(rows =>
        (rows || [])?.forEach(a => {
          holderByDutyDate[`${a?.duty_set_template_id}__${a?.date}`] = a?.member_id;
        })
      );

      // ── Build the rotation UNITS ──
      // A bundle is a set of duties the chief wants done together by one person
      // (dayheads + captain's cabin, say). Each bundle rotates as ONE unit — the
      // whole bundle lands on the same crew member for a given day. Any duty not
      // in a bundle is its own unit and rotates on its own, exactly as before.
      // The chief owns balance by deciding what goes in a bundle; Auto-fill only
      // cycles the units fairly through the crew.
      const templateById = {};
      templates?.forEach(t => { if (t?.id) templateById[t?.id] = t; });
      const bundleIdsOf = (b) => (b?.template_ids || b?.templateIds || [])?.filter(id => templateById[id]) || [];

      const claimed = new Set();
      const units = []; // { key, templateIds: [] }
      (bundles || [])?.forEach(b => {
        const ids = bundleIdsOf(b)?.filter(id => !claimed.has(id)) || [];
        ids?.forEach(id => claimed.add(id));
        if (ids?.length) units.push({ key: `bundle__${b?.id}`, templateIds: ids });
      });
      templates?.forEach(t => {
        if (t?.id && !claimed.has(t?.id)) units.push({ key: `loose__${t?.id}`, templateIds: [t?.id] });
      });

      // Each unit rotates through the crew independently. Start after whoever
      // did it most recently last week (continuity), else spread the units
      // across the crew so they don't all start on the same person.
      const memberIds = rotationMembers?.map(m => m?.id) || [];
      const unitOfTemplate = {}; // templateId → unit.key
      units?.forEach(u => u?.templateIds?.forEach(id => { unitOfTemplate[id] = u?.key; }));
      const prevByUnit = {}; // unit.key → most recent prev-week row for any duty in the unit
      (prevWeekData || [])?.forEach(a => {
        const ukey = unitOfTemplate[a?.duty_set_template_id];
        if (!ukey) return;
        const cur = prevByUnit[ukey];
        if (!cur || String(a?.date) > String(cur?.date)) prevByUnit[ukey] = a;
      });
      const unitPointer = {};
      units?.forEach((u, i) => {
        const prev = prevByUnit[u?.key];
        const prevIdx = prev ? memberIds.indexOf(prev?.member_id) : -1;
        unitPointer[u?.key] = memberIds.length
          ? (prevIdx >= 0 ? (prevIdx + 1) % memberIds.length : i % memberIds.length)
          : 0;
      });

      // ── Availability: skip crew who are away on a given day ──
      // We read each member's full status timeline (formal changes AND the dated
      // leave spans painted on the crew calendar) and ask getStatusForDay what
      // their status is on THAT specific day. So a dated leave with a return
      // date is honoured: the crew member is skipped only while away and picked
      // up again from the day they're back. A plain open-ended "on leave" with
      // no return keeps them out until their status is set back to active.
      const userIdByMember = {};
      rotationMembers?.forEach(m => { userIdByMember[m?.id] = m?.user_id || null; });
      const availUserIds = [...new Set(Object.values(userIdByMember)?.filter(Boolean))];
      const periodsByUser = {};
      if (availUserIds.length) {
        const { data: statusRows } = await supabase
          ?.from('crew_status_history')
          ?.select('user_id, new_status, changed_at')
          ?.eq('tenant_id', tenantId)
          ?.in('user_id', availUserIds)
          ?.order('changed_at', { ascending: true });
        const byUser = {};
        (statusRows || [])?.forEach(r => { (byUser[r?.user_id] = byUser[r?.user_id] || [])?.push(r); });
        Object.entries(byUser)?.forEach(([uid, rows]) => { periodsByUser[uid] = buildStatusPeriods(rows); });
      }
      // Available = Active (or no status history at all). Any leave/travel
      // status makes the member unavailable for that date.
      const availableOn = (memberId, date) => {
        const uid = userIdByMember[memberId];
        const periods = uid ? periodsByUser[uid] : null;
        if (!periods || !periods.length) return true;
        const status = getStatusForDay(periods, date);
        return !status || status === 'active';
      };

      // ── Step 3: for each unit, fill its DUE days this week, rotating crew ──
      // The whole unit (bundle or lone duty) lands on one crew member per day,
      // only for the duties that are actually due that day (recurrence decides
      // WHICH, the bundle decides WHO). The unit's pointer advances once per day
      // it is performed, so the bundle moves through the crew as a single thing.
      const newAssignments = {};
      const inserts = [];

      if (memberIds.length) {
        units?.forEach(unit => {
          weekDates?.forEach(date => {
            const dateKey = formatDateKey(date);
            // Which duties in this unit are due today?
            const dueIds = unit?.templateIds?.filter(id =>
              dutyOccursOn(templateById[id]?.recurrence, date)) || [];
            if (!dueIds?.length) return;

            // If any of the unit's due duties is already on the board that day
            // (manual placement), keep the bundle together on that holder.
            let memberId = null;
            for (const id of dueIds) {
              const h = holderByDutyDate[`${id}__${dateKey}`];
              if (h) { memberId = h; break; }
            }

            if (memberId) {
              const hIdx = memberIds.indexOf(memberId);
              if (hIdx >= 0) unitPointer[unit?.key] = (hIdx + 1) % memberIds.length;
            } else {
              // Next AVAILABLE crew member in the rotation; skip anyone on leave
              // that day. If everyone is away, leave the unit unassigned.
              for (let k = 0; k < memberIds.length; k++) {
                const idx = (unitPointer[unit?.key] + k) % memberIds.length;
                if (availableOn(memberIds[idx], date)) {
                  memberId = memberIds[idx];
                  unitPointer[unit?.key] = (idx + 1) % memberIds.length;
                  break;
                }
              }
            }
            if (!memberId) return;

            // Place every due duty in the unit that isn't already on the board.
            dueIds?.forEach(id => {
              if (holderByDutyDate[`${id}__${dateKey}`]) return; // already placed
              const cellKey = `${memberId}__${dateKey}`;
              const row = {
                tenant_id: tenantId,
                department_id: departmentId,
                member_id: memberId,
                date: dateKey,
                duty_set_template_id: id,
              };
              inserts?.push(row);
              (newAssignments[cellKey] = newAssignments[cellKey] || [])?.push(row);
              holderByDutyDate[`${id}__${dateKey}`] = memberId; // guard duplicates
            });
          });
        });
      }

      if (!inserts?.length) {
        setAssignments(prev => ({ ...prev, ...currentAssignmentsMap }));
        setAutoRotating(false);
        return;
      }

      // Insert all new assignments in one batch
      const { data: inserted, error } = await supabase
        ?.from('rotation_assignments')
        ?.insert(inserts)
        ?.select();

      if (error) throw error;

      // ── Create linked jobs for each newly inserted assignment ──
      const jobLinkUpdates = [];
      for (const row of (inserted || [])) {
        const templateName = templates?.find(t => t?.id === row?.duty_set_template_id)?.name || null;
        if (!templateName) continue;
        // Look up the auth user_id for this member (tenant_members.id → user_id)
        const memberRecord = members?.find(m => m?.id === row?.member_id);
        const memberUserId = memberRecord?.user_id || row?.member_id;
        const jobId = await syncJobForAssignment({
          assignmentId: row?.id,
          linkedJobId: null,
          tenantId,
          departmentId,
          memberId: memberUserId,
          dateKey: row?.date,
          templateName,
          createdBy: currentUserId,
        });
        if (jobId) {
          jobLinkUpdates?.push({ id: row?.id, linked_job_id: jobId });
        }
      }

      // Batch-update rotation_assignments with linked_job_id
      for (const upd of jobLinkUpdates) {
        await supabase
          ?.from('rotation_assignments')
          ?.update({ linked_job_id: upd?.linked_job_id })
          ?.eq('id', upd?.id);
      }

      // Merge inserted rows (with real IDs) into state
      const insertedMap = {};
      inserted?.forEach(row => {
        const key = `${row?.member_id}__${row?.date}`;
        const jobLink = jobLinkUpdates?.find(u => u?.id === row?.id);
        (insertedMap[key] = insertedMap[key] || [])?.push({
          ...row, linked_job_id: jobLink?.linked_job_id || null,
        });
      });

      // A cell can now hold an existing duty AND a newly rotated one, so merge
      // the arrays per cell rather than overwriting.
      setAssignments(prev => {
        const merged = { ...prev, ...currentAssignmentsMap };
        Object.entries(insertedMap)?.forEach(([key, rows]) => {
          merged[key] = [...(merged[key] || []), ...rows];
        });
        return merged;
      });
    } catch (err) {
      console.warn('[RotationCalendar] autoRotate error:', err);
    } finally {
      setAutoRotating(false);
    }
  };

  // ── Clear Week ──
  const handleClearWeek = async () => {
    if (!weekDates?.length || !tenantId || !departmentId) return;
    setClearingWeek(true);
    try {
      const startDate = formatDateKey(weekDates?.[0]);
      const endDate = formatDateKey(weekDates?.[6]);

      // Fetch assignments for this week to get linked_job_ids before deleting
      const { data: weekAssignments } = await supabase
        ?.from('rotation_assignments')
        ?.select('id, linked_job_id')
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.gte('date', startDate)
        ?.lte('date', endDate);

      // Delete all linked rotation-generated jobs
      const linkedJobIds = (weekAssignments || [])
        ?.map(a => a?.linked_job_id)
        ?.filter(Boolean);

      for (const jobId of linkedJobIds) {
        await deleteJobForAssignment(jobId);
      }

      // Delete all rotation assignments for this week
      const { error } = await supabase
        ?.from('rotation_assignments')
        ?.delete()
        ?.eq('tenant_id', tenantId)
        ?.eq('department_id', departmentId)
        ?.gte('date', startDate)
        ?.lte('date', endDate);

      if (error) throw error;

      // Clear all assignments for this week from local state
      setAssignments(prev => {
        const next = { ...prev };
        weekDates?.forEach(date => {
          const dateKey = formatDateKey(date);
          members?.forEach(member => {
            const key = `${member?.id}__${dateKey}`;
            delete next?.[key];
          });
        });
        return next;
      });
    } catch (err) {
      console.warn('[RotationCalendar] clearWeek error:', err);
    } finally {
      setClearingWeek(false);
    }
  };

  return (
    <div className="rc">
      {/* Duty palette — drag a duty (or a whole bundle) onto any day cell */}
      {canEdit && templates?.length > 0 && (
        <div className="rc-palette">
          <span className="rc-palette-label">
            <Icon name="Hand" size={13} />
            Drag onto the schedule
          </span>
          <div className="rc-palette-chips">
            {templates?.map(template => (
              <span
                key={template?.id}
                className="rc-chip"
                draggable
                onDragStart={handlePaletteDragStart(template?.id)}
                onDragEnd={() => { setDragging(false); setDragOverKey(null); }}
                title="Drag onto a day"
              >
                <span className="rc-chip-dot" style={{ background: getDutyColor(template?.id, templates) }} />
                {template?.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Calendar grid */}
      <div className="rc-grid">
        {/* Week bar — lives inside the schedule's own border so the ‹ date ›
            stepper and the week actions read as one unit with the grid */}
        <div className="rc-gridbar">
          <div className="rc-stepper">
            <button
              className="rc-stepbtn"
              onClick={() => setSelectedWeek(prev => prev - 1)}
              title="Previous week"
            >
              <Icon name="ChevronLeft" size={16} />
            </button>
            <span className="rc-stepwk">
              {(() => {
                const d0 = weekDates?.[0], d6 = weekDates?.[6];
                if (!d0 || !d6) return '';
                const mon = (d) => d.toLocaleDateString(dateLocale(), { month: 'short' });
                const y = d6.getFullYear();
                return d0.getMonth() === d6.getMonth()
                  ? `${d0.getDate()}–${d6.getDate()} ${mon(d6)} ${y}`
                  : `${d0.getDate()} ${mon(d0)} – ${d6.getDate()} ${mon(d6)} ${y}`;
              })()}
            </span>
            <button
              className="rc-stepbtn"
              onClick={() => setSelectedWeek(prev => prev + 1)}
              title="Next week"
            >
              <Icon name="ChevronRight" size={16} />
            </button>
          </div>
          <div className="rc-gridbar-actions">
            {/* Export is read-only — available even when viewing another dept */}
            <button
              onClick={handleExportPdf}
              disabled={!visibleMembers?.length}
              className="dsr-btn ghost"
              title="Export this week's schedule to PDF"
            >
              <Icon name="Download" size={15} />
              <span className="hidden sm:inline">Export PDF</span>
            </button>
            {canEdit && (
              <>
                <button
                  onClick={handleClearWeek}
                  disabled={clearingWeek || autoRotating}
                  className="dsr-btn ghost"
                  title="Remove all duty assignments for this week"
                >
                  {clearingWeek ? <LogoSpinner size={15} /> : <Icon name="Trash2" size={15} />}
                  <span className="hidden sm:inline">{clearingWeek ? 'Clearing…' : 'Clear week'}</span>
                </button>
                <button
                  onClick={handleAutoRotate}
                  disabled={autoRotating || clearingWeek || !templates?.length || !rotationMembers?.length}
                  className="dsr-btn primary"
                  title="Auto-fill empty slots for this week, cycling duties through the crew"
                >
                  {autoRotating ? <LogoSpinner size={15} /> : <Icon name="RefreshCw" size={15} />}
                  <span>{autoRotating ? 'Filling…' : 'Auto-fill'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scrollable week grid — the week bar above stays put on mobile */}
        <div className="rc-scroll">
        {/* Header row */}
        <div className="rc-row rc-row-head">
          <div className="rc-cell rc-namecell rc-headcell">
            <span className="rc-headlabel">Team member</span>
            <button
              ref={editBtnRef}
              onClick={() => setDropdownOpen(prev => !prev)}
              className={`rc-editbtn${dropdownOpen ? ' on' : ''}`}
              title={dropdownOpen ? 'Close member selector' : 'Select members'}
            >
              <Icon name={dropdownOpen ? 'Check' : 'Users'} size={14} />
            </button>
            {dropdownOpen && menuPos && createPortal(
              <>
              <div className="rc-membermenu-backdrop" onClick={() => setDropdownOpen(false)} />
              <div
                className="rc-membermenu"
                style={{ position: 'fixed', top: menuPos.top, left: menuPos.left }}
                onClick={e => e?.stopPropagation()}
              >
                <div className="rc-membermenu-head">
                  <span>Auto-fill rotation</span>
                  <button onClick={() => setDropdownOpen(false)} title="Close">
                    <Icon name="X" size={13} />
                  </button>
                </div>
                <p className="rc-membermenu-note">
                  <Icon name="Info" size={12} />
                  Tick the crew you want to include in Auto-fill.
                </p>
                <div className="rc-membermenu-list">
                  {loadingMembers ? (
                    <div className="jm-loading" style={{ padding: '20px 10px' }}>
                      <LogoSpinner size={18} className="mx-auto mb-2" />
                      <p>Loading…</p>
                    </div>
                  ) : members?.length === 0 ? (
                    <p className="rc-membermenu-empty">No members found in this department.</p>
                  ) : (
                    members?.map(member => (
                      <label key={member?.id} className="rc-memberrow">
                        <input
                          type="checkbox"
                          checked={includedMemberIds?.includes(member?.id)}
                          onChange={() => toggleMember(member?.id)}
                        />
                        <span className="box">
                          {includedMemberIds?.includes(member?.id) && <Icon name="Check" size={11} />}
                        </span>
                        <span className="jm-avatar">
                          {member?.name?.split(' ')?.map(n => n?.[0])?.slice(0, 2)?.join('')}
                        </span>
                        <span className="name">{member?.name}</span>
                      </label>
                    ))
                  )}
                </div>
                <label className="rc-membermenu-toggle">
                  <input
                    type="checkbox"
                    checked={hideEmpty}
                    onChange={() => setHideEmpty(prev => !prev)}
                  />
                  <span className="box">
                    {hideEmpty && <Icon name="Check" size={11} />}
                  </span>
                  <span className="txt">
                    <span className="lbl">Hide empty rows</span>
                    <span className="sub">Only show crew with duties this week</span>
                  </span>
                </label>
                <div className="rc-membermenu-foot">
                  {includedMemberIds?.length} of {members?.length} in rotation
                </div>
              </div>
              </>,
              document.body
            )}
          </div>
          {dayNames?.map((day, idx) => (
            <div key={day} className="rc-cell rc-headcell rc-daycol">
              <span className="rc-dayname">{day}</span>
              <span className="rc-daynum">{weekDates?.[idx]?.getDate()}</span>
            </div>
          ))}
        </div>

        {/* Loading state */}
        {loadingMembers && (
          <div className="jm-loading">
            <LogoSpinner size={24} className="mx-auto mb-2" />
            <p>Loading members…</p>
          </div>
        )}

        {/* Member rows */}
        {!loadingMembers && visibleMembers?.map(member => {
          const inRotation = includedMemberIds?.includes(member?.id);
          return (
          <div key={member?.id} className={`rc-row${inRotation ? '' : ' rc-row--norot'}`}>
            <div className="rc-cell rc-namecell">
              <span className="jm-avatar lg">
                {member?.name?.split(' ')?.map(n => n?.[0])?.slice(0, 2)?.join('')}
              </span>
              <span className="rc-namewrap">
                <span className="rc-membername">{member?.name}</span>
                {!inRotation && <span className="rc-norot-tag">Not in Auto-fill</span>}
              </span>
            </div>
            {weekDates?.map((date, idx) => {
              // One cell, every duty that person holds that day, shown as soft
              // colour chips — each duty tinted in its own colour so the week
              // reads at a glance and a cell with two duties stays clear.
              const cell = getAssignmentsForCell(member?.id, date);
              const entries = cell?.map(a => ({
                id: a?.id,
                name: getTemplateName(a?.duty_set_template_id),
                color: getDutyColor(a?.duty_set_template_id, templates),
              }))?.filter(e => e?.name);
              const cellKey = `${member?.id}__${formatDateKey(date)}`;
              const isOver = dragOverKey === cellKey;
              return (
                <div
                  key={idx}
                  onClick={() => handleDayClick(member?.id, date)}
                  onDragOver={handleCellDragOver(member?.id, date)}
                  onDragLeave={() => { if (dragOverKey === cellKey) setDragOverKey(null); }}
                  onDrop={handleCellDrop(member?.id, date)}
                  className={`rc-cell rc-daycell${entries?.length ? ' filled' : ''}${isOver ? ' dragover' : ''}${canEdit ? '' : ' ro'}`}
                  title={canEdit
                    ? (entries?.length
                      ? `${entries?.map(e => e?.name)?.join(' + ')} — click to change`
                      : `Assign duty to ${member?.name} on ${date?.toLocaleDateString(dateLocale())}`)
                    : entries?.map(e => e?.name)?.join(' + ')}
                >
                  {entries?.length > 0 ? (
                    <span className="rc-dutystack">
                      {entries?.map(e => (
                        <span key={e?.id} className="rc-dutychip" style={{ background: tint(e?.color), color: e?.color }}>
                          <span className="dot" style={{ background: e?.color }} />
                          {e?.name}
                        </span>
                      ))}
                    </span>
                  ) : (
                    canEdit ? <span className="rc-addhint"><Icon name="Plus" size={13} /></span> : null
                  )}
                </div>
              );
            })}
          </div>
          );
        })}

        {/* Empty state */}
        {!loadingMembers && visibleMembers?.length === 0 && (
          <div className="jm-empty">
            <div className="jm-empty-ico"><Icon name="Users" size={20} /></div>
            <p className="jm-empty-t">No members to display</p>
            <p className="jm-empty-s">
              {members?.length === 0
                ? 'No active members found in this department.'
                : hideEmpty
                  ? 'No crew have duties this week. Switch off “Hide empty rows” to see everyone.'
                  : 'No crew match your search.'}
            </p>
          </div>
        )}
        </div>
      </div>

      {/* Mobile floating action bar — Export / Clear / Auto-fill ride a single
          pill at the bottom, so the week bar above is just the ‹ date › stepper
          and the actions read as one unit instead of a split row. Hidden on
          desktop, where they live in the grid bar. */}
      <div className="rc-actionbar-fade" aria-hidden="true" />
      <div className="rc-actionbar">
        <button
          onClick={handleExportPdf}
          disabled={!visibleMembers?.length}
          className="rc-ab-btn"
          title="Export this week's schedule to PDF"
        >
          <Icon name="Download" size={16} />
          <span>Export</span>
        </button>
        {canEdit && (
          <>
            <button
              onClick={handleClearWeek}
              disabled={clearingWeek || autoRotating}
              className="rc-ab-btn"
              title="Remove all duty assignments for this week"
            >
              {clearingWeek ? <LogoSpinner size={16} /> : <Icon name="Trash2" size={16} />}
              <span>{clearingWeek ? 'Clearing…' : 'Clear'}</span>
            </button>
            <button
              onClick={handleAutoRotate}
              disabled={autoRotating || clearingWeek || !templates?.length || !rotationMembers?.length}
              className="rc-ab-btn key"
              title="Auto-fill empty slots for this week, cycling duties through the crew"
            >
              {autoRotating ? <LogoSpinner size={16} /> : <Icon name="RefreshCw" size={16} />}
              <span>{autoRotating ? 'Filling…' : 'Auto-fill'}</span>
            </button>
          </>
        )}
      </div>

      {/* Duty Set Assignment Modal */}
      {assignModal && (
        <DutySetAssignModal
          member={members?.find(m => m?.id === assignModal?.memberId)}
          date={assignModal?.date}
          templates={templates}
          bundles={bundles}
          currentAssignments={getAssignmentsForCell(assignModal?.memberId, assignModal?.date)}
          saving={savingAssignment}
          onClose={() => setAssignModal(null)}
          onToggle={handleToggleAssignment}
        />
      )}

      {/* Move-duty confirm — a duty is one person's job per day */}
      {movePrompt && (
        <ModalShell onClose={() => !moving && setMovePrompt(null)} isBusy={moving} panelClassName="jm-panel sm">
          <div className="jm-head">
            <div>
              <p className="jm-eyebrow">Move duty</p>
              <h3 className="jm-title">Already assigned</h3>
              <p className="jm-sub">
                {movePrompt?.date?.toLocaleDateString(dateLocale(), { weekday: 'long', month: 'long', day: 'numeric' })}
              </p>
            </div>
          </div>
          <div className="rc-moveprompt">
            <p>
              <strong>{movePrompt?.templateName}</strong> is already on{' '}
              <strong>{movePrompt?.fromMember?.name}</strong> that day. Move it to{' '}
              <strong>{movePrompt?.toMember?.name}</strong>?
            </p>
          </div>
          <div className="jm-foot">
            <span className="spacer" />
            <button className="dsr-btn ghost" onClick={() => setMovePrompt(null)} disabled={moving}>
              Cancel
            </button>
            <button className="dsr-btn primary" onClick={performMove} disabled={moving}>
              {moving ? <LogoSpinner size={15} /> : <Icon name="ArrowRightLeft" size={15} />}
              <span>{moving ? 'Moving…' : `Move to ${movePrompt?.toMember?.name?.split(' ')?.[0] || 'crew'}`}</span>
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
};

// ── Duty Set Assignment Modal ──
// ── Duty Set Assignment Modal ──
// Multi-select: a person can hold more than one duty set on a day (stairs and
// bridge, say). Which pairing is up to the crew on the day, so nothing here is
// tied to a weekday — tick as many as apply.
const DutySetAssignModal = ({ member, date, templates, currentAssignments = [], saving, onClose, onToggle }) => {
  const dateLabel = date?.toLocaleDateString(dateLocale(), { weekday: 'long', month: 'long', day: 'numeric' });
  const selectedIds = (currentAssignments || [])?.map(a => a?.duty_set_template_id);
  const selectedNames = templates
    ?.filter(t => selectedIds?.includes(t?.id))
    ?.map(t => t?.name);

  return (
    <ModalShell onClose={onClose} isBusy={saving} panelClassName="jm-panel sm">
      <div className="jm-head">
        <div>
          <h3 className="jm-title">Add a <em>duty</em></h3>
          <p className="jm-sub">{member?.name} · {dateLabel}</p>
        </div>
        <button onClick={onClose} className="jm-x" title="Close">
          <Icon name="X" size={18} />
        </button>
      </div>

      <div className="jm-body">
        {templates?.length === 0 ? (
          <div className="jm-empty">
            <div className="jm-empty-ico"><Icon name="FileText" size={20} /></div>
            <p className="jm-empty-t">No templates yet</p>
            <p className="jm-empty-s">Create a duty set template for this department first.</p>
          </div>
        ) : (
          <>
            <p className="jm-hint" style={{ marginTop: 0, marginBottom: 12 }}>
              Tick every duty this person is covering. More than one is fine.
            </p>
            <div className="rc-picklist">
              {templates?.map((template) => {
                const isSelected = selectedIds?.includes(template?.id);
                return (
                  <button
                    key={template?.id}
                    onClick={() => onToggle(template?.id)}
                    disabled={saving}
                    className={`rc-pick${isSelected ? ' on' : ''}`}
                  >
                    <span className={`rc-pickbox${isSelected ? ' on' : ''}`}>
                      {isSelected && <Icon name="Check" size={11} />}
                    </span>
                    <span className="main">
                      <span className="t">{template?.name}</span>
                      <span className="s">
                        {template?.category} · {template?.taskCount ?? template?.tasks?.length ?? 0} tasks
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>

      <div className="jm-foot">
        {saving ? (
          <span className="rc-saving">
            <span className="jm-spin sm" />
            Saving…
          </span>
        ) : (
          <>
            {selectedNames?.length > 0 && (
              <button className="jm-btn danger" onClick={() => onToggle(null)}>
                <Icon name="Trash2" size={15} />
                Clear day
              </button>
            )}
            <div className="spacer" />
            <button className="jm-btn primary" onClick={onClose}>
              {selectedNames?.length > 0 ? `Done · ${selectedNames?.join(' + ')}` : 'Done'}
            </button>
          </>
        )}
      </div>
    </ModalShell>
  );
};

export default RotationCalendar;
