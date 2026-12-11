import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dateLocale } from '../../../utils/dateFormat';
import Icon from '../../../components/AppIcon';
import DateInput from '../../../components/ui/DateInput';
import ModalShell from '../../../components/ui/ModalShell';
import DutySetChecklist from './DutySetChecklist';
import AssigneePicker from './AssigneePicker';
import JobLinksPanel from './JobLinksPanel';
import { loadJobLinks } from '../utils/jobLinks';
import JobSteps from './JobSteps';
import JobReminder from './JobReminder';
import '../job-modals.css';
import '../../duty-sets-rotation-management/duty-sets.css';

import { exportAuditTrailCSV } from '../utils/cardStorage';
import { useRole } from '../../../contexts/RoleContext';
import { hasCommandAccess, hasChiefAccess, hasHODAccess, loadUsers } from '../../../utils/authStorage';
import { format } from 'date-fns';
import { canPerformAction, getDisabledTooltip } from '../utils/tierPermissions';
import { loadJobNotes, addJobNote, deleteJobNote, mergeNotes, jobHasServerNotes } from '../utils/jobNotes';
import { logActivity } from '../utils/jobActivity';
import { recurrenceLabel, parseRecurrence, buildRecurrence, WEEKDAYS } from '../utils/recurrence';
import { fileToCompressedDataUrl, uploadJobPhotos, deleteJobPhotos, signJobPhotos } from '../utils/jobPhotos';
import JobActivity from './JobActivity';

const isUUIDish = (v) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i?.test(String(v || ''));

// Size a textarea to its content, to a sensible ceiling.
const autoGrow = (el) => {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
};

const CardDetailModal = ({ 
  card, 
  currentUser, 
  isChiefStew, 
  teamMembers, 
  onClose, 
  onComplete, 
  onUpdate, 
  onDelete,
  onArchive,
  onUnarchive,
  canFullEdit = false,
  canInteract = false,
  canComplete = false,
  canDelete = false,
  canReopen = false,
  canArchive = false,
  canUnarchive = false,
  modalMode = 'FULL', // 'FULL' | 'VIEW_ONLY'
  activeTenantId = null,
  departments = [],
  // Dock into the page instead of overlaying it — set when a single board is
  // open and there is room to its right.
  docked = false,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [editedTitle, setEditedTitle] = useState(card?.title || '');
  const [editedDescription, setEditedDescription] = useState(card?.description || '');
  const [editedAssignees, setEditedAssignees] = useState(card?.assignees || []);
  const [editedDueDate, setEditedDueDate] = useState(card?.dueDate?.split('T')?.[0] || '');
  const [editedPriority, setEditedPriority] = useState(card?.priority || 'medium');
  const [editedLabels, setEditedLabels] = useState(card?.labels || []);
  const [newLabel, setNewLabel] = useState('');
  // Department, Linked to, Labels and Notes sit as a row of buttons; clicking
  // one drops it onto its own line with its detail. Closed by default (their
  // values also live in Job metadata), with a count on the button so nothing
  // is hidden.
  const [openFields, setOpenFields] = useState({ department: false, linked: false, labels: false, notes: false });
  const toggleField = (k) => setOpenFields(s => ({ ...s, [k]: !s?.[k] }));
  // A job that already has links should show them the moment it opens, not hide
  // them behind the collapsed "Linked to" button — load the count and, when
  // there is anything, open the row and badge the button.
  const [linkCount, setLinkCount] = useState(0);
  useEffect(() => {
    let alive = true;
    if (!activeTenantId) { setLinkCount(0); return undefined; }
    loadJobLinks({ job: card, tenantId: activeTenantId })
      .then(ls => {
        if (!alive) return;
        const n = Array.isArray(ls) ? ls.length : 0;
        setLinkCount(n);
        if (n > 0) setOpenFields(s => ({ ...s, linked: true }));
      })
      .catch(() => { /* links are best-effort here */ });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, card?.supabase_id, activeTenantId]);

  // The in-place description saves on blur, but dismissing the modal (backdrop,
  // Esc, Complete) while the field is focused never fires blur — so the typed
  // text was lost. Track the pending value on every keystroke and flush it on
  // unmount. descDraftRef is null whenever there is nothing unsaved.
  const descDraftRef = useRef(null);
  const cardIdRef = useRef(card?.id);
  const cardDescRef = useRef(card?.description);
  cardIdRef.current = card?.id;
  cardDescRef.current = card?.description;
  useEffect(() => () => {
    const v = descDraftRef.current;
    if (v !== null && v !== (cardDescRef.current || '')) {
      onUpdate(cardIdRef.current, { description: v || null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Steps now collapse like the other rows; JobSteps reports its count up for
  // the collapsed read-out and hands back a clear-all for the row's ×.
  const [stepSummary, setStepSummary] = useState({ total: 0, done: 0 });
  const stepsClearRef = useRef(null);
  // History reads as the job's metadata — collapsible, closed by default.
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [checklist, setChecklist] = useState(card?.checklist || []);
  const [newChecklistItem, setNewChecklistItem] = useState('');
  const [notes, setNotes] = useState(card?.notes || []);

  // Notes live in public.job_notes (shared with everyone who can see the job).
  // Any notes still on the local card, from before that table, stay visible.
  useEffect(() => {
    let cancelled = false;
    if (!jobHasServerNotes(card) || !activeTenantId) return undefined;
    loadJobNotes({ job: card, tenantId: activeTenantId })
      .then((serverNotes) => { if (!cancelled) setNotes(mergeNotes(serverNotes, card?.notes || [])); })
      .catch((err) => console.warn('[CardDetailModal] notes load failed:', err?.message || err));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card?.id, card?.supabase_id, activeTenantId]);
  const [newNote, setNewNote] = useState('');
  const [showAssistedCompletion, setShowAssistedCompletion] = useState(false);
  const [selectedCompletedBy, setSelectedCompletedBy] = useState(currentUser?.id);
  const [recurrence, setRecurrence] = useState(card?.recurrence || 'none');
  // Repeat is set as a sentence you fill in: "Repeat every [n] [days/weeks/
  // months]", with a second line for a weekday-of-the-month rule. No modes, no
  // chips — every 1 week is weekly, every 2 weeks is fortnightly, and so on.
  const _pr = parseRecurrence(card?.recurrence);
  const _initUnit = _pr.type === 'days' ? 'days'
    : _pr.type === 'weeks' ? 'weeks'
    : (_pr.type === 'months' || _pr.type === 'nthweekday') ? 'months'
    : 'weeks';
  const [repN, setRepN] = useState(_pr.n || 1);
  const [repUnit, setRepUnit] = useState(_initUnit);
  const [repNth, setRepNth] = useState(_pr.type === 'nthweekday' ? _pr.nth : 0);
  const [repWd, setRepWd] = useState(_pr.type === 'nthweekday' ? _pr.weekday : 1);
  // Apply without closing the panel, so the sentence can be adjusted in place.
  const applyRepeat = (n, unit, nth, wd) =>
    onUpdate(card?.id, { recurrence: buildRecurrence(n, unit, nth, wd) });

  // ── Photos ──
  const [photos, setPhotos] = useState(Array.isArray(card?.photos) ? card.photos : []);
  const [photoUrls, setPhotoUrls] = useState(new Map()); // stored path → display URL
  const [photoBusy, setPhotoBusy] = useState(false);
  const [lightbox, setLightbox] = useState(null);
  useEffect(() => { setPhotos(Array.isArray(card?.photos) ? card.photos : []); }, [card?.photos]);
  useEffect(() => {
    let alive = true;
    if (!photos.length) { setPhotoUrls(new Map()); return undefined; }
    signJobPhotos(photos).then(m => { if (alive) setPhotoUrls(prev => new Map([...prev, ...m])); });
    return () => { alive = false; };
  }, [photos]);
  const onPickPhotos = async (e) => {
    const files = Array.from(e?.target?.files || []);
    if (e?.target) e.target.value = '';
    if (!files.length) return;
    setPhotoBusy(true);
    try {
      const dataUrls = await Promise.all(files.map(fileToCompressedDataUrl));
      const jobId = card?.supabase_id || card?.id;
      const paths = await uploadJobPhotos(activeTenantId, jobId, dataUrls);
      // Show them at once from the on-device copy while the upload runs.
      setPhotoUrls(prev => { const m = new Map(prev); paths.forEach((p, i) => m.set(p, dataUrls[i])); return m; });
      const next = [...photos, ...paths];
      setPhotos(next);
      onUpdate(card?.id, { photos: next });
    } catch (err) { console.warn('[jobPhotos] add failed', err); }
    finally { setPhotoBusy(false); }
  };
  const removePhoto = (p) => {
    const next = photos.filter(x => x !== p);
    setPhotos(next);
    onUpdate(card?.id, { photos: next });
    deleteJobPhotos([p]);
  };
  const [expandedAuditEntry, setExpandedAuditEntry] = useState(null);
  const [editedDepartment, setEditedDepartment] = useState(card?.department || '');
  // Which quick action is open, To Do style: one panel at a time, saves as you
  // pick rather than making you open the whole edit form for a due date.
  const [openQuick, setOpenQuick] = useState(null); // 'assign' | 'due' | 'priority' | 'steps'
  // A job that already has steps should show them on open, not hide them behind
  // the collapsed Steps row. Open it once, when the steps first load.
  const stepsAutoOpened = useRef(false);
  useEffect(() => {
    if (stepSummary.total > 0 && !stepsAutoOpened.current) {
      stepsAutoOpened.current = true;
      setOpenQuick(q => q || 'steps');
    }
  }, [stepSummary.total]);
  // Description editing in place, the way To Do lets you add a note without
  // opening anything. Separate from editMode, which is the whole form.
  const [editingDetail, setEditingDetail] = useState(false);
  // Click-to-rename, so the title doesn't need the full edit form either.
  const [editingTitle, setEditingTitle] = useState(false);
  
  const { userRole } = useRole();

  // Normalize role to uppercase for consistent comparison
  const role = userRole?.toUpperCase();
  
  // Role-based permissions
  const isCrew = role === 'CREW';
  const isHOD = role === 'HOD';
  const isAdmin = role === 'ADMIN';
  const currentUserRole = currentUser?.role?.toUpperCase();
  const canViewFullAudit = isHOD || isAdmin || currentUserRole === 'CHIEF_STEW' || hasCommandAccess(currentUser) || hasChiefAccess(currentUser);

  // Get user capabilities - MOVE BEFORE ANY USAGE
  const canEditCoreFields = modalMode === 'FULL' && canPerformAction(currentUser, card, 'editCoreFields');
  const canAddNotes = modalMode === 'FULL' && canPerformAction(currentUser, card, 'addNotes');
  const canCompleteAction = modalMode === 'FULL' && canPerformAction(currentUser, card, 'complete');

  // Department is set from whoever creates the job and shown as a fact; only
  // command / chief / HOD can move a job to another department — crew cannot.
  const canEditDept = modalMode === 'FULL' && hasHODAccess(currentUser);
  // Command tier (captain / purser) assign across the whole boat, so their
  // picker opens on everyone; everyone else opens on their own department and
  // can still widen with "Add from another team" or by searching.
  const assignEveryone = hasCommandAccess(currentUser);

  // Helper function to get department name.
  // Jobs store department_id as a uuid. The old lookup only knew the four
  // legacy uppercase names, so a uuid fell through and was printed raw on the
  // card. Resolve against the real department list first, then the legacy
  // names, and never render a bare uuid.
  // Declared here, above getCreatorInfo, because creatorInfo is computed
  // during render and calls this — reading it any later is a temporal dead
  // zone and threw before the page could paint.
  const getDepartmentName = (dept) => {
    if (!dept) return null;
    const match = departments?.find(d => d?.id === dept);
    if (match?.name) return match?.name;
    const deptMap = {
      INTERIOR: 'Interior',
      DECK: 'Deck',
      ENGINEERING: 'Engineering',
      GALLEY: 'Galley',
    };
    const legacy = deptMap?.[String(dept)?.toUpperCase()];
    if (legacy) return legacy;
    return isUUIDish(dept) ? null : dept;
  };

  // Helper function to resolve creator information from users store
  // The card mapping stores the creator as created_by / createdBy; this only
  // ever read createdByUserId, which no mapping sets, so every job reported
  // "Unknown User" before it even looked anyone up. Check the fields that
  // exist, resolve against the vessel's crew first, then local accounts.
  const getCreatorInfo = () => {
    const creatorId = card?.created_by || card?.createdBy || card?.createdByUserId || null;
    if (!creatorId) {
      return { name: 'Unknown user', tier: '—', department: '—' };
    }

    const id = String(creatorId);
    const member = teamMembers?.find(m => String(m?.id) === id || String(m?.user_id) === id);
    if (member?.name) {
      return {
        name: member?.name,
        tier: card?.createdByRoleTier || '—',
        department: getDepartmentName(member?.department_id) || '—',
      };
    }

    const creator = loadUsers()?.find(u => String(u?.id) === id);
    if (creator) {
      return {
        name: creator?.fullName || creator?.name || 'Unknown user',
        tier: creator?.effectiveTier || creator?.tier || '—',
        department: creator?.department || '—',
      };
    }

    // The id is real but resolves to nobody we can see — say so plainly
    // rather than printing a uuid.
    return {
      name: 'Former crew',
      tier: card?.createdByRoleTier || '—',
      department: card?.createdByDepartment || '—',
    };
  };

  // Get resolved creator info
  const creatorInfo = getCreatorInfo();

  // Helper function to format date
  const formatDate = (dateString) => {
    if (!dateString) return null;
    try {
      return format(new Date(dateString), 'MMM dd, yyyy HH:mm');
    } catch (e) {
      return null;
    }
  };

  // Add this block - Helper function to get assigned user name
  const getAssignedUserName = () => {
    const userId = card?.assigned_to || card?.assignees?.[0];
    if (!userId) return null;
    const users = loadUsers();
    const user = users?.find(u => u?.id === userId);
    return user?.name || user?.fullName || null;
  };

  const getTeamMember = (id) => teamMembers?.find(m => m?.id === id);

  // Filter audit trail based on role
  const getFilteredAuditTrail = () => {
    if (!card?.auditTrail) return [];
    
    if (isCrew) {
      // Crew: only comments and completion events
      return card?.auditTrail?.filter(entry => 
        entry?.eventType === 'note_added' || 
        entry?.eventType === 'completed' ||
        entry?.eventType === 'reopened'
      );
    }
    
    // HOD and Admin: full audit trail
    return card?.auditTrail;
  };

  // Convert audit entry to human-readable format
  const getHumanReadableAction = (entry) => {
    const actorName = entry?.actorName || 'Unknown User';
    
    switch (entry?.eventType) {
      case 'created':
        return `created this job`;
      case 'completed':
        return `marked job completed`;
      case 'reopened':
        return `reopened this job`;
      case 'note_added':
        return `added a comment`;
      case 'updated':
        if (entry?.changes?.length > 0) {
          const fields = entry?.changes?.map(c => c?.field)?.join(', ');
          return `updated ${fields}`;
        }
        return `made changes`;
      case 'checklist_item_checked':
        return `checked a checklist item`;
      case 'checklist_item_unchecked':
        return `unchecked a checklist item`;
      case 'assignee_changed':
        return `changed assignment`;
      case 'due_date_changed':
        return `changed due date`;
      case 'priority_changed':
        return `changed priority`;
      default:
        return entry?.eventType?.replace(/_/g, ' ');
    }
  };

  const toggleExpandEntry = (entryId) => {
    setExpandedAuditEntry(expandedAuditEntry === entryId ? null : entryId);
  };

  const handleSaveEdit = () => {
    if (!canEditCoreFields) {
      alert('You do not have permission to edit core fields of this job');
      return;
    }
    onUpdate(card?.id, {
      title: editedTitle,
      description: editedDescription,
      assignees: editedAssignees,
      dueDate: editedDueDate,
      priority: editedPriority,
      labels: editedLabels,
      department: editedDepartment,
      recurrence
    });
    setEditMode(false);
  };

  const handleChecklistToggle = (itemId) => {
    if (!canInteract) {
      alert('You do not have permission to interact with this job');
      return;
    }
    const updatedChecklist = checklist?.map(item => 
      item?.id === itemId ? { ...item, completed: !item?.completed } : item
    );
    setChecklist(updatedChecklist);
    onUpdate(card?.id, { checklist: updatedChecklist });
  };

  const handleAddChecklistItem = () => {
    if (!newChecklistItem?.trim()) return;
    if (!canInteract) {
      alert('You do not have permission to interact with this job');
      return;
    }
    const newItem = {
      id: crypto.randomUUID(),
      text: newChecklistItem,
      completed: false
    };
    const updatedChecklist = [...checklist, newItem];
    setChecklist(updatedChecklist);
    onUpdate(card?.id, { checklist: updatedChecklist });
    setNewChecklistItem('');
  };

  const handleRemoveChecklistItem = (itemId) => {
    if (!canInteract) {
      alert('You do not have permission to interact with this job');
      return;
    }
    const updatedChecklist = checklist?.filter(item => item?.id !== itemId);
    setChecklist(updatedChecklist);
    onUpdate(card?.id, { checklist: updatedChecklist });
  };

  const handleAddNote = async () => {
    if (!newNote?.trim()) return;
    if (!canInteract) {
      alert('You do not have permission to add notes to this job');
      return;
    }
    if (jobHasServerNotes(card) && activeTenantId) {
      try {
        const saved = await addJobNote({
          job: card,
          tenantId: activeTenantId,
          text: newNote,
          userId: currentUser?.id,
          userName: currentUser?.name || currentUser?.fullName,
        });
        if (saved) setNotes(prev => [...prev, saved]);
        setNewNote('');
        logActivity({
          job: card, tenantId: activeTenantId, kind: 'comment_added', summary: 'left a comment',
          userId: currentUser?.id, userName: currentUser?.name || currentUser?.fullName,
        });
      } catch (err) {
        console.error('[CardDetailModal] add note failed:', err);
        alert('That note did not save. Check your connection and try again.');
      }
      return;
    }
    // A job that only exists on this device: keep the note on the card.
    const note = {
      id: crypto.randomUUID(),
      text: newNote,
      author: currentUser?.name,
      authorId: currentUser?.id,
      timestamp: new Date()?.toISOString()
    };
    const updatedNotes = [...notes, note];
    setNotes(updatedNotes);
    onUpdate(card?.id, { notes: updatedNotes });
    setNewNote('');
  };

  // A comment can only be removed by whoever left it (the × only shows to the
  // author; RLS enforces it server-side too).
  const handleDeleteNote = async (note) => {
    if (!note?.id) return;
    const prev = notes;
    const next = notes?.filter(n => n?.id !== note?.id);
    setNotes(next);
    if (jobHasServerNotes(card) && activeTenantId) {
      try {
        await deleteJobNote({ note, tenantId: activeTenantId });
        logActivity({
          job: card, tenantId: activeTenantId, kind: 'comment_deleted', summary: 'deleted a comment',
          userId: currentUser?.id, userName: currentUser?.name || currentUser?.fullName,
        });
      } catch (err) {
        console.error('[CardDetailModal] delete note failed:', err);
        setNotes(prev);
      }
    } else {
      onUpdate(card?.id, { notes: next });
    }
  };

  const handleExportAudit = () => {
    const csv = exportAuditTrailCSV(card);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL?.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-trail-${card?.title?.replace(/\s+/g, '-')}-${new Date()?.toISOString()?.split('T')?.[0]}.csv`;
    document.body?.appendChild(a);
    a?.click();
    document.body?.removeChild(a);
    window.URL?.revokeObjectURL(url);
  };

  // Labels save as you go, like every other row. They used to change local
  // state and wait for a Save that only existed in edit mode — and the save
  // named a column team_jobs did not have, so they never survived a refresh.
  const commitLabels = (next) => {
    setEditedLabels(next);
    onUpdate?.(card?.id, { labels: next });
  };

  const handleAddLabel = () => {
    const clean = newLabel?.trim();
    if (!clean || editedLabels?.includes(clean)) return;
    commitLabels([...(editedLabels || []), clean]);
    setNewLabel('');
  };

  const handleRemoveLabel = (label) => {
    commitLabels((editedLabels || [])?.filter(l => l !== label));
  };

  // ── Quick actions ──
  // A job typed onto a board arrives with nothing but a title. Sending someone
  // to the full edit form to put a name and a date on it is the long way round,
  // so the three things you always set live here and save on the spot.
  const applyQuick = (patch) => {
    onUpdate(card?.id, patch);
    setOpenQuick(null);
  };

  const quickAssigneeIds = card?.assignees?.length > 0
    ? card?.assignees
    : (card?.assigned_to ? [card?.assigned_to] : []);

  // The collapsed assign row shows the actual avatars (the same faces as the
  // board card), not a "Name +1" string — you recognise a watch by its people.
  const quickAssigneeMembers = (quickAssigneeIds
    ?.map(id => teamMembers?.find(m => m?.id === id || m?.user_id === id))
    ?.filter(Boolean)) || [];
  const quickAssigneeLabel = quickAssigneeMembers?.length
    ? quickAssigneeMembers?.map(m => String(m?.name || '')?.split(' ')?.[0])?.join(', ')
    : null;
  // When a job has been sent to a whole team (with or without named people).
  const quickTeamName = card?.target_department_id
    ? (getDepartmentName(card?.target_department_id) || 'another team')
    : null;
  const quickTeamLabel = quickTeamName ? `${quickTeamName} team` : null;
  const assignRowLabel = [
    quickAssigneeLabel,
    quickTeamLabel,
  ]?.filter(Boolean)?.join(', ') || 'Assign to';
  const initialsOf = (name) => String(name || '')
    ?.split(' ')?.map(n => n?.[0])?.filter(Boolean)?.slice(0, 2)?.join('')?.toUpperCase();

  const quickDueLabel = card?.dueDate
    ? new Date(card?.dueDate)?.toLocaleDateString(dateLocale())
    : null;

  const isoDaysFromToday = (days) => {
    const d = new Date();
    d?.setDate(d?.getDate() + days);
    return `${d?.getFullYear()}-${String(d?.getMonth() + 1)?.padStart(2, '0')}-${String(d?.getDate())?.padStart(2, '0')}`;
  };

  // Rotation jobs are owned by the duty roster, not by whoever opens the card,
  // and a completed job is a record — neither should be quietly reassigned.
  const showQuickActions = modalMode === 'FULL' && canFullEdit && !editMode
    && card?.source !== 'rotation' && card?.status !== 'completed';
  // The title can be renamed in place, under the same conditions as the rows —
  // so the common edits never need the full edit form (the pencil).
  const titleInlineEditable = showQuickActions;

  const handleComplete = () => {
    if (showAssistedCompletion) {
      onComplete(card?.id, selectedCompletedBy);
    } else {
      onComplete(card?.id, currentUser?.id);
    }
    
    // Trigger dashboard activity refresh
    window.dispatchEvent(new CustomEvent('activityUpdated'));
    
    onClose();
  };

  const handleDelete = () => {
    if (confirm('Delete this card?')) {
      onDelete(card?.id);
      onClose();
    }
  };

  const handleArchive = () => {
    if (confirm('Archive this job? It will be hidden from the main view.')) {
      onArchive(card?.id);
      onClose();
    }
  };

  const handleUnarchive = () => {
    onUnarchive(card?.id);
    onClose();
  };

  const completedCount = checklist?.filter(item => item?.completed)?.length || 0;
  const totalCount = checklist?.length || 0;
  const progress = totalCount > 0 ? (completedCount / totalCount) * 100 : 0;

  const filteredAuditTrail = getFilteredAuditTrail();

  // Bumps whenever something the history records changes, so the activity list
  // reloads while the drawer stays open.
  const activityKey = `${notes?.length || 0}|${card?.priority || ''}|${card?.dueDate || ''}|${card?.department_id || card?.department || ''}|${card?.title || ''}|${card?.status || ''}|${(card?.assignees || []).join(',')}|${(editedLabels || []).join(',')}|${(card?.photos || []).length}|${card?.target_department_id || ''}|${card?.recurrence || ''}`;

  // The assign picker opens on the job's own department (the usual case) and
  // the AssigneePicker itself handles widening — search reaches everyone on
  // board, and "Add from another team" opens the other departments for the
  // collaborate / handover cases.
  const jobDeptId = card?.department_id || card?.department || null;

  // Swipe-down to dismiss the mobile bottom sheet, from the grab handle.
  const sheetTouch = useRef({ y: 0, active: false });
  const onGrabStart = (e) => { sheetTouch.current = { y: e.touches?.[0]?.clientY ?? 0, active: true }; };
  const onGrabEnd = (e) => {
    if (!sheetTouch.current.active) return;
    sheetTouch.current.active = false;
    const dy = (e.changedTouches?.[0]?.clientY ?? 0) - sheetTouch.current.y;
    if (dy > 70) onClose?.();
  };

  return (
    <ModalShell onClose={onClose} variant="drawer" docked={docked} panelClassName="jm-panel jm-drawer">
      {/* Grab handle — the mobile sheet's drag/affordance (hidden on desktop). */}
      <div className="jm-grab" onTouchStart={onGrabStart} onTouchEnd={onGrabEnd}>
        <span className="jm-grab-bar" />
      </div>
      {/* Header */}
      <div className="jm-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="jm-eyebrow">Job</p>
          {editMode ? (
            <input
              type="text"
              className="jm-titlefield"
              value={editedTitle}
              onChange={(e) => setEditedTitle(e?.target?.value)}
            />
          ) : editingTitle ? (
            /* Click-to-rename, saved on blur or Enter — no edit form needed. */
            <input
              autoFocus
              type="text"
              className="jm-titlefield"
              defaultValue={card?.title || ''}
              onBlur={(e) => {
                const v = e?.target?.value?.trim();
                setEditingTitle(false);
                if (v && v !== card?.title) onUpdate(card?.id, { title: v });
              }}
              onKeyDown={(e) => {
                if (e?.key === 'Enter') { e?.preventDefault(); e?.target?.blur(); }
                else if (e?.key === 'Escape') { setEditingTitle(false); }
              }}
            />
          ) : (
            /* Complete is a circle beside the title, where To Do puts it —
               the one action you take most often should not be a button at
               the bottom of a long panel. */
            <div className="cd-titlerow">
              {canCompleteAction && (
                <button
                  type="button"
                  className={`cd-donecircle${card?.status === 'completed' ? ' on' : ''}`}
                  onClick={handleComplete}
                  title={card?.status === 'completed' ? 'Completed' : 'Mark complete'}
                  aria-pressed={card?.status === 'completed'}
                >
                  {card?.status === 'completed' && <Icon name="Check" size={14} />}
                </button>
              )}
              {titleInlineEditable ? (
                <h2
                  className="jm-title cd-titleedit"
                  role="button"
                  tabIndex={0}
                  title="Tap to rename"
                  onClick={() => setEditingTitle(true)}
                  onKeyDown={(e) => { if (e?.key === 'Enter' || e?.key === ' ') { e?.preventDefault(); setEditingTitle(true); } }}
                >
                  {card?.title}
                  <Icon name="Pencil" size={13} className="cd-titlepen" />
                </h2>
              ) : (
                <h2 className="jm-title">{card?.title}</h2>
              )}
            </div>
          )}
          {/* Priority is no longer a chip here — it reads back on its own row
              below, where the flag takes the priority's colour. Only the
              status / view-only chips remain. */}
          {(card?.status === 'completed' || modalMode === 'VIEW_ONLY') && (
            <div className="cd-tags">
              {card?.status === 'completed' && <span className="jm-tag success">Completed</span>}
              {modalMode === 'VIEW_ONLY' && <span className="jm-tag">View only</span>}
            </div>
          )}
          {/* ── Description ── directly under the title, above the header rule.
              Click the word and it becomes a plain type line in place. */}
          <div className="cd-descfirst">
            {editingDetail ? (
              <textarea
                autoFocus
                className="cd-descline"
                rows={1}
                placeholder="What the crew will need to know…"
                defaultValue={card?.description || ''}
                ref={(el) => { autoGrow(el); if (el) descDraftRef.current = el.value; }}
                onInput={(e) => { descDraftRef.current = e?.target?.value; autoGrow(e?.target); }}
                onBlur={(e) => {
                  const v = e?.target?.value;
                  setEditingDetail(false);
                  if (v !== (card?.description || '')) onUpdate(card?.id, { description: v || null });
                  descDraftRef.current = null; // saved — nothing pending to flush
                }}
                onKeyDown={(e) => {
                  if (e?.key === 'Escape') { descDraftRef.current = null; setEditingDetail(false); }
                }}
              />
            ) : card?.description ? (
              <p
                className={`cd-descline filled${canEditCoreFields ? ' editable' : ''}`}
                role={canEditCoreFields ? 'button' : undefined}
                tabIndex={canEditCoreFields ? 0 : undefined}
                onClick={canEditCoreFields ? () => setEditingDetail(true) : undefined}
                onKeyDown={canEditCoreFields ? (e) => { if (e?.key === 'Enter') { e?.preventDefault(); setEditingDetail(true); } } : undefined}
              >
                {card?.description}
              </p>
            ) : canEditCoreFields ? (
              <button type="button" className="cd-descline ghost" onClick={() => setEditingDetail(true)}>
                <Icon name="AlignLeft" size={13} />Description
              </button>
            ) : null}
          </div>
        </div>
        <div className="cd-headactions">
          {/* No edit-mode pencil: every field edits in place (title, due, assign,
              priority, recurrence, description, department, labels, notes, steps,
              linked items), so there's no separate form to switch into. */}
          {modalMode === 'FULL' && canDelete && (
            <button onClick={handleDelete} className="jm-x danger" title="Delete job">
              <Icon name="Trash2" size={16} />
            </button>
          )}
          {modalMode === 'FULL' && canArchive && !card?.isArchived && (
            <button onClick={handleArchive} className="jm-x" title="Archive job">
              <Icon name="Archive" size={16} />
            </button>
          )}
          {modalMode === 'FULL' && canUnarchive && card?.isArchived && (
            <button onClick={handleUnarchive} className="jm-x" title="Unarchive job">
              <Icon name="ArchiveRestore" size={16} />
            </button>
          )}
          <button onClick={onClose} className="jm-x" title="Close">
            <Icon name="X" size={18} />
          </button>
        </div>
      </div>

      <div className="jm-body">
        {/* ── The extras, as To Do lays them out ──
            One row per thing you can set, each opening in place. A row that
            is set reads its value back and carries a clear; a row that is not
            reads as the invitation ("Add step", "Due date"). Cheap to scan,
            one tap to change, and nothing hidden behind an edit mode. */}
        {showQuickActions && (
          <div className="cd-rows">
            {/* Steps — collapsible like the rows below it, with a clear-all ×
                when it holds any. Reads back "2 of 3 done" when closed. */}
            <button
              type="button"
              className={`cd-row${openQuick === 'steps' ? ' open' : ''}${stepSummary.total > 0 ? ' set' : ''}`}
              onClick={() => setOpenQuick(openQuick === 'steps' ? null : 'steps')}
            >
              <span className="cd-rowico"><Icon name="ListChecks" size={15} /></span>
              <span className="cd-rowlabel">
                {stepSummary.total > 0 ? `Steps · ${stepSummary.done} of ${stepSummary.total} done` : 'Steps'}
              </span>
              {stepSummary.total > 0 && canInteract && (
                <span
                  role="button"
                  tabIndex={0}
                  className="cd-rowclear"
                  title="Clear all steps"
                  onClick={(e) => { e?.stopPropagation(); stepsClearRef.current?.(); }}
                  onKeyDown={(e) => { if (e?.key === 'Enter') { e?.stopPropagation(); stepsClearRef.current?.(); } }}
                >
                  <Icon name="X" size={14} />
                </span>
              )}
              <Icon name="ChevronDown" size={15} className="cd-rowchev" />
            </button>
            {/* JobSteps stays mounted even when collapsed so it keeps reporting
                its count; the panel only shows the list + add line when open. */}
            <div className={`cd-rowpanel cd-stepspanel${openQuick === 'steps' ? '' : ' is-collapsed'}`}>
              <JobSteps
                job={card}
                activeTenantId={activeTenantId}
                currentUserId={currentUser?.id}
                userName={currentUser?.name || currentUser?.fullName}
                canInteract={canInteract}
                onStateChange={(s) => setStepSummary(prev => (prev.total === s.total && prev.done === s.done) ? prev : s)}
                clearRef={stepsClearRef}
              />
            </div>

            {/* Photos — collapsible like Steps. Thumbnails + an add tile that
                opens the camera on a phone, the file picker on desktop. */}
            <button
              type="button"
              className={`cd-row${openQuick === 'photos' ? ' open' : ''}${photos.length ? ' set' : ''}`}
              onClick={() => setOpenQuick(openQuick === 'photos' ? null : 'photos')}
            >
              <span className="cd-rowico"><Icon name="Image" size={15} /></span>
              <span className="cd-rowlabel">
                {photos.length ? `Photos · ${photos.length}` : 'Photos'}
              </span>
              <Icon name="ChevronDown" size={15} className="cd-rowchev" />
            </button>
            {openQuick === 'photos' && (
              <div className="cd-rowpanel">
                <div className="cd-photos">
                  {photos.map((p) => (
                    <div className="cd-photo" key={p}>
                      <button
                        type="button" className="cd-photo-thumb"
                        onClick={() => { const u = photoUrls.get(p); if (u) setLightbox(u); }}
                      >
                        {photoUrls.get(p)
                          ? <img src={photoUrls.get(p)} alt="Job photo" />
                          : <span className="cd-photo-ph"><Icon name="Image" size={16} /></span>}
                      </button>
                      {canInteract && (
                        <button type="button" className="cd-photo-x" title="Remove photo"
                          onClick={() => removePhoto(p)}>
                          <Icon name="X" size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                  {canInteract && (
                    <label className={`cd-photo-add${photoBusy ? ' busy' : ''}`}>
                      <Icon name={photoBusy ? 'Loader' : 'Camera'} size={19} className={photoBusy ? 'animate-spin' : ''} />
                      <span>{photoBusy ? 'Adding…' : 'Add'}</span>
                      <input
                        type="file" accept="image/*" capture="environment" multiple hidden
                        disabled={photoBusy} onChange={onPickPhotos}
                      />
                    </label>
                  )}
                  {photos.length === 0 && !canInteract && (
                    <p className="cd-photo-empty">No photos.</p>
                  )}
                </div>
              </div>
            )}

            {/* Due date */}
            <button
              type="button"
              className={`cd-row${openQuick === 'due' ? ' open' : ''}${quickDueLabel ? ' set' : ''}`}
              onClick={() => setOpenQuick(openQuick === 'due' ? null : 'due')}
            >
              <span className="cd-rowico"><Icon name="Calendar" size={15} /></span>
              <span className="cd-rowlabel">{quickDueLabel ? `Due ${quickDueLabel}` : 'Due date'}</span>
              {card?.dueDate && (
                <span
                  role="button"
                  tabIndex={0}
                  className="cd-rowclear"
                  title="Clear due date"
                  onClick={(e) => { e?.stopPropagation(); applyQuick({ dueDate: null }); }}
                  onKeyDown={(e) => { if (e?.key === 'Enter') { e?.stopPropagation(); applyQuick({ dueDate: null }); } }}
                >
                  <Icon name="X" size={14} />
                </span>
              )}
              <Icon name="ChevronDown" size={15} className="cd-rowchev" />
            </button>
            {openQuick === 'due' && (
              <div className="cd-rowpanel">
                <div className="jm-pills" style={{ marginBottom: 10 }}>
                  <button type="button" className="jm-pill" onClick={() => applyQuick({ dueDate: isoDaysFromToday(0) })}>Today</button>
                  <button type="button" className="jm-pill" onClick={() => applyQuick({ dueDate: isoDaysFromToday(1) })}>Tomorrow</button>
                  <button type="button" className="jm-pill" onClick={() => applyQuick({ dueDate: isoDaysFromToday(7) })}>Next week</button>
                </div>
                <DateInput
                  className="jm-input"
                  value={card?.dueDate?.split('T')?.[0] || ''}
                  onChange={(e) => applyQuick({ dueDate: e?.target?.value || null })}
                />
              </div>
            )}

            {/* Remind me — sits under Due date because "morning of the due
                date" is the preset people actually reach for. */}
            <JobReminder
              job={card}
              activeTenantId={activeTenantId}
              currentUserId={currentUser?.id}
              teamMembers={teamMembers}
              canInteract={canInteract}
            />

            {/* Assign */}
            <button
              type="button"
              className={`cd-row${openQuick === 'assign' ? ' open' : ''}${(quickAssigneeLabel || quickTeamLabel) ? ' set' : ''}`}
              onClick={() => setOpenQuick(openQuick === 'assign' ? null : 'assign')}
            >
              {quickAssigneeMembers?.length > 0 ? (
                <span className="cd-rowava">
                  {quickAssigneeMembers?.slice(0, 5)?.map(m => (
                    m?.avatar
                      ? <img key={m?.id} src={m?.avatar} alt={m?.name} className="cd-rowava-img" title={m?.name} />
                      : <span key={m?.id} className="cd-rowava-ini" title={m?.name}>{initialsOf(m?.name)}</span>
                  ))}
                </span>
              ) : (
                <span className="cd-rowico"><Icon name="UserPlus" size={15} /></span>
              )}
              <span className="cd-rowlabel">{assignRowLabel}</span>
              {(quickAssigneeIds?.length > 0 || quickTeamLabel) && (
                <span
                  role="button"
                  tabIndex={0}
                  className="cd-rowclear"
                  title="Unassign"
                  onClick={(e) => { e?.stopPropagation(); applyQuick({ assignees: [], target_department_id: null }); }}
                  onKeyDown={(e) => { if (e?.key === 'Enter') { e?.stopPropagation(); applyQuick({ assignees: [], target_department_id: null }); } }}
                >
                  <Icon name="X" size={14} />
                </span>
              )}
              <Icon name="ChevronDown" size={15} className="cd-rowchev" />
            </button>
            {openQuick === 'assign' && (
              <div className="cd-rowpanel">
                <AssigneePicker
                  multiple
                  allowTeams
                  options={(teamMembers || [])?.map(m => ({
                    value: m?.id || m?.user_id,
                    label: m?.name,
                    description: getDepartmentName(m?.department_id) || undefined,
                    dept: m?.department_id || m?.department || null,
                  }))}
                  value={[
                    ...(quickAssigneeIds || []),
                    ...(card?.target_department_id ? [`team:${card?.target_department_id}`] : []),
                  ]}
                  ownDeptId={jobDeptId || currentUser?.department_id || null}
                  allByDefault={assignEveryone}
                  /* Saves without closing, so you can tick several people in one
                     go — a watch job often takes more than one. Ticking a team
                     header sends the whole job to that team instead. */
                  onChange={(next) => {
                    const arr = next || [];
                    const teamTok = arr?.find(v => typeof v === 'string' && v?.startsWith('team:'));
                    const ids = arr?.filter(v => !(typeof v === 'string' && v?.startsWith('team:')));
                    onUpdate(card?.id, {
                      assignees: ids,
                      target_department_id: teamTok ? teamTok?.slice(5) : null,
                    });
                  }}
                  placeholder="Search crew…"
                />
              </div>
            )}

            {/* Priority — To Do's star, with the three levels this app has */}
            <button
              type="button"
              className={`cd-row${openQuick === 'priority' ? ' open' : ''}${card?.priority ? ' set' : ''}`}
              onClick={() => setOpenQuick(openQuick === 'priority' ? null : 'priority')}
            >
              <span className={`cd-rowico${card?.priority ? ` prio-${card?.priority}` : ''}`}><Icon name="Flag" size={15} /></span>
              <span className="cd-rowlabel">
                {card?.priority
                  ? `${card?.priority?.charAt(0)?.toUpperCase()}${card?.priority?.slice(1)} priority`
                  : 'Priority'}
              </span>
              {card?.priority && (
                <span
                  role="button"
                  tabIndex={0}
                  className="cd-rowclear"
                  title="Clear priority"
                  onClick={(e) => { e?.stopPropagation(); applyQuick({ priority: null }); }}
                  onKeyDown={(e) => { if (e?.key === 'Enter') { e?.stopPropagation(); applyQuick({ priority: null }); } }}
                >
                  <Icon name="X" size={14} />
                </span>
              )}
              <Icon name="ChevronDown" size={15} className="cd-rowchev" />
            </button>
            {openQuick === 'priority' && (
              <div className="cd-rowpanel">
                <div className="jm-pills">
                  {['low', 'medium', 'high']?.map(p => (
                    <button
                      key={p}
                      type="button"
                      className={`jm-pill${card?.priority === p ? ' on' : ''}`}
                      onClick={() => applyQuick({ priority: p })}
                    >
                      {p?.charAt(0)?.toUpperCase() + p?.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Recurrence — set it in place, no edit form */}
            <button
              type="button"
              className={`cd-row${openQuick === 'recurrence' ? ' open' : ''}${(card?.recurrence && card?.recurrence !== 'none') ? ' set' : ''}`}
              onClick={() => {
                const opening = openQuick !== 'recurrence';
                setOpenQuick(opening ? 'recurrence' : null);
                // Turning Repeat on defaults to weekly, so the sentence is live
                // the moment it opens; adjust it from there, or turn it off.
                if (opening && (!card?.recurrence || card?.recurrence === 'none')) {
                  onUpdate(card?.id, { recurrence: 'weekly' });
                }
              }}
            >
              <span className="cd-rowico"><Icon name="RefreshCw" size={15} /></span>
              <span className="cd-rowlabel">
                {(card?.recurrence && card?.recurrence !== 'none')
                  ? `Repeats ${recurrenceLabel(card?.recurrence)}`
                  : 'Repeat'}
              </span>
              {(card?.recurrence && card?.recurrence !== 'none') && (
                <span
                  role="button"
                  tabIndex={0}
                  className="cd-rowclear"
                  title="Stop repeating"
                  onClick={(e) => { e?.stopPropagation(); applyQuick({ recurrence: 'none' }); }}
                  onKeyDown={(e) => { if (e?.key === 'Enter') { e?.stopPropagation(); applyQuick({ recurrence: 'none' }); } }}
                >
                  <Icon name="X" size={14} />
                </span>
              )}
              <Icon name="ChevronDown" size={15} className="cd-rowchev" />
            </button>
            {openQuick === 'recurrence' && (
              <div className="cd-rowpanel">
                <div className="cd-repeat-sentence">
                  <span className="cd-repeat-lead">Repeat every</span>
                  <input
                    type="number" min="1" max="365" className="cd-repeat-num"
                    value={repN}
                    onChange={(e) => {
                      const v = Math.max(1, parseInt(e?.target?.value, 10) || 1);
                      setRepN(v);
                      applyRepeat(v, repUnit, repNth, repWd);
                    }}
                  />
                  <select
                    className="cd-repeat-sel" value={repUnit}
                    onChange={(e) => {
                      const u = e?.target?.value;
                      setRepUnit(u);
                      applyRepeat(repN, u, u === 'months' ? repNth : 0, repWd);
                    }}
                  >
                    <option value="days">{repN === 1 ? 'day' : 'days'}</option>
                    <option value="weeks">{repN === 1 ? 'week' : 'weeks'}</option>
                    <option value="months">{repN === 1 ? 'month' : 'months'}</option>
                  </select>
                </div>
                {repUnit === 'months' && (
                  <div className="cd-repeat-sentence">
                    <span className="cd-repeat-lead">On the</span>
                    <select
                      className="cd-repeat-sel" value={repNth}
                      onChange={(e) => {
                        const v = parseInt(e?.target?.value, 10);
                        setRepNth(v);
                        applyRepeat(repN, 'months', v, repWd);
                      }}
                    >
                      <option value={0}>same date</option>
                      <option value={1}>1st</option>
                      <option value={2}>2nd</option>
                      <option value={3}>3rd</option>
                      <option value={4}>4th</option>
                      <option value={5}>last</option>
                    </select>
                    <select
                      className="cd-repeat-sel" value={repWd} disabled={repNth === 0}
                      onChange={(e) => {
                        const v = parseInt(e?.target?.value, 10);
                        setRepWd(v);
                        applyRepeat(repN, 'months', repNth, v);
                      }}
                    >
                      {WEEKDAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
                    </select>
                  </div>
                )}
                {(card?.recurrence && card?.recurrence !== 'none') && (
                  <button
                    type="button" className="cd-repeat-off"
                    onClick={() => applyQuick({ recurrence: 'none' })}
                  >
                    Turn off repeat
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* ── Duty set checklist ──
            For a rotation job this is the whole point of opening the card, so
            it sits first: today's dailies, this weekday's weeklies, and any
            monthly that has gone long enough to need doing. Renders nothing
            for jobs that did not come from a duty set. */}
        {(card?.rotation_assignment_id || card?.rotationAssignmentId) && (
          <>
            <DutySetChecklist
              job={card}
              activeTenantId={activeTenantId}
              currentUserId={currentUser?.id}
              canInteract={canInteract}
            />
            <hr className="jm-rule" />
          </>
        )}

        {/* ── Department · Linked to · Labels · Comments ──
            One row of buttons; click one and it drops onto its own line. The
            field's word IS the type line — no duplicate heading, no boxed
            input, no separate Add button, no chips. */}
        {(() => {
          const canLabels = canInteract;
          const canNotes = modalMode === 'FULL' && canAddNotes;
          const showLabelsBtn = canLabels || editedLabels?.length > 0;
          // Comments stay on their own line whenever the job has any — they
          // only collapse to a button when there are none to show.
          const hasNotes = notes?.length > 0;
          const showNotesBtn = canNotes && !hasNotes;
          const notesOpen = hasNotes || openFields.notes;
          const deptName = getDepartmentName(card?.department) || getDepartmentName(card?.department_id);
          return (
            <div className="cd-fields">
              <div className="cd-fieldbar">
                {!openFields.department && (
                  <button type="button" className="cd-fieldbtn" onClick={() => toggleField('department')}>
                    <Icon name="Building2" size={12} />Department
                  </button>
                )}
                {!openFields.linked && (
                  <button type="button" className="cd-fieldbtn" onClick={() => toggleField('linked')}>
                    <Icon name="Link2" size={12} />Linked to
                    {linkCount > 0 && <span className="cd-fieldcount">{linkCount}</span>}
                  </button>
                )}
                {showLabelsBtn && !openFields.labels && (
                  <button type="button" className="cd-fieldbtn" onClick={() => toggleField('labels')}>
                    <Icon name="Tag" size={12} />Labels
                    {editedLabels?.length > 0 && <span className="cd-fieldcount">{editedLabels.length}</span>}
                  </button>
                )}
                {showNotesBtn && !openFields.notes && (
                  <button type="button" className="cd-fieldbtn" onClick={() => toggleField('notes')}>
                    <Icon name="MessageSquare" size={12} />Comments
                  </button>
                )}
              </div>

              {/* Department — change from a clean dropdown, never chips */}
              {openFields.department && (
                <div className="cd-fieldopen">
                  <div className="cd-fieldlead">
                    <Icon name="Building2" size={13} className="cd-fieldleadico" />
                    {canEditDept ? (
                      <select
                        className="cd-fieldselect"
                        value={card?.department_id || card?.department || ''}
                        onChange={(e) => onUpdate(card?.id, { department: e?.target?.value })}
                      >
                        {!deptName && <option value="">Set department…</option>}
                        {(departments || []).filter(d => d?.id && d?.name).map(d => (
                          <option key={d.id} value={d.id}>{d.name}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="cd-fieldval">{deptName || 'No department'}</span>
                    )}
                    <button type="button" className="cd-fieldx" title="Close" onClick={() => toggleField('department')}>
                      <Icon name="X" size={14} />
                    </button>
                  </div>
                </div>
              )}

              {/* Linked to */}
              {openFields.linked && (
                <div className="cd-fieldopen">
                  <div className="cd-fieldlead">
                    <Icon name="Link2" size={13} className="cd-fieldleadico" />
                    <span className="cd-fieldlabel">Linked to</span>
                    <button type="button" className="cd-fieldx" title="Close" onClick={() => toggleField('linked')}>
                      <Icon name="X" size={14} />
                    </button>
                  </div>
                  <JobLinksPanel
                    job={card}
                    activeTenantId={activeTenantId}
                    currentUserId={currentUser?.id}
                    canInteract={canInteract}
                    headless
                  />
                </div>
              )}

              {/* Labels — the word is the type line; tokens below */}
              {showLabelsBtn && openFields.labels && (
                <div className="cd-fieldopen">
                  <div className="cd-fieldlead">
                    <Icon name="Tag" size={13} className="cd-fieldleadico" />
                    {canLabels ? (
                      <input
                        className="cd-fieldinput"
                        type="text"
                        placeholder="Add a label"
                        value={newLabel}
                        onChange={(e) => setNewLabel(e?.target?.value)}
                        onKeyDown={(e) => { if (e?.key === 'Enter') { e?.preventDefault(); handleAddLabel(); } }}
                      />
                    ) : (
                      <span className="cd-fieldlabel">Labels</span>
                    )}
                    <button type="button" className="cd-fieldx" title="Close" onClick={() => toggleField('labels')}>
                      <Icon name="X" size={14} />
                    </button>
                  </div>
                  {editedLabels?.length > 0 && (
                    <div className="cd-labels">
                      {editedLabels?.map(label => (
                        <span key={label} className="cd-labeltok">
                          <Icon name="Tag" size={12} className="cd-labelico" />
                          {label}
                          {canLabels && (
                            <span role="button" tabIndex={-1} title="Remove label" className="cd-labeltokx"
                              onClick={() => handleRemoveLabel(label)}>
                              <Icon name="X" size={10} />
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Comments — on their own line whenever the job has any (only
                  collapse to a button when there are none). Each shows its
                  author's avatar and name, with a × only its author sees. */}
              {notesOpen && (
                <div className="cd-fieldopen">
                  <div className="cd-fieldlead">
                    <Icon name="MessageSquare" size={13} className="cd-fieldleadico" />
                    {canNotes ? (
                      <input
                        className="cd-fieldinput"
                        type="text"
                        placeholder="Add a comment"
                        value={newNote}
                        onChange={(e) => setNewNote(e?.target?.value)}
                        onKeyDown={(e) => { if (e?.key === 'Enter') { e?.preventDefault(); handleAddNote(); } }}
                      />
                    ) : (
                      <span className="cd-fieldlabel">Comments</span>
                    )}
                    {/* Only collapses when empty; with comments it stays open. */}
                    {!hasNotes && (
                      <button type="button" className="cd-fieldx" title="Close" onClick={() => toggleField('notes')}>
                        <Icon name="X" size={14} />
                      </button>
                    )}
                  </div>
                  {notes?.map(note => {
                    const mine = note?.authorId && currentUser?.id && String(note.authorId) === String(currentUser.id);
                    const member = getTeamMember(note?.authorId);
                    const authorName = member?.name || note?.author || 'Crew member';
                    return (
                      <div key={note?.id} className="cd-note">
                        <div className="cd-note-top">
                          {member?.avatar
                            ? <img src={member?.avatar} alt={authorName} className="cd-note-ava img" />
                            : <span className="cd-note-ava">{initialsOf(authorName)}</span>}
                          <span className="who">{authorName}</span>
                          <span className="when">{formatDate(note?.timestamp)}</span>
                          {mine && (
                            <button type="button" className="cd-note-x" title="Delete your comment" onClick={() => handleDeleteNote(note)}>
                              <Icon name="X" size={12} />
                            </button>
                          )}
                        </div>
                        <p className="body">{note?.text}</p>
                      </div>
                    );
                  })}
                  {notes?.length === 0 && !canNotes && <p className="cd-text">No comments yet.</p>}
                </div>
              )}
            </div>
          );
        })()}

        {/* ── Assignees ──
            Hidden when the To Do rows are up, which already carry this. */}
        {!showQuickActions && (<>
        <p className="jm-secthead">
          <Icon name="Users" size={14} />
          Assigned to
        </p>
        <div className="jm-section">
          {editMode && canEditCoreFields ? (
            <div className="cd-picklist">
              {teamMembers?.filter(m => m?.department === card?.department)?.map(member => (
                <label key={member?.id} className="jm-check cd-pickrow">
                  <input
                    type="checkbox"
                    checked={editedAssignees?.includes(member?.id)}
                    onChange={(e) => {
                      if (e?.target?.checked) setEditedAssignees(prev => [...prev, member?.id]);
                      else setEditedAssignees(prev => prev?.filter(id => id !== member?.id));
                    }}
                  />
                  <span className="box"><Icon name="Check" size={11} /></span>
                  {member?.avatar
                    ? <img src={member?.avatar} alt={member?.name} className="cd-avatar-img" />
                    : <span className="jm-avatar">{member?.name?.split(' ')?.map(n => n?.[0])?.slice(0, 2)?.join('')}</span>}
                  {member?.name}
                </label>
              ))}
            </div>
          ) : (
            <div className="jm-pills">
              {(() => {
                const resolvedName = getAssignedUserName();
                if (resolvedName) {
                  return (
                    <span className="jm-tag navy">
                      <Icon name="User" size={10} />
                      {resolvedName}
                    </span>
                  );
                }
                const assigneeIds = card?.assignees?.length > 0
                  ? card?.assignees
                  : (card?.assigned_to ? [card?.assigned_to] : []);
                const resolvedMembers = assigneeIds?.map(id => getTeamMember(id))?.filter(Boolean);
                if (resolvedMembers?.length > 0) {
                  return resolvedMembers?.map(member => (
                    <span key={member?.id} className="jm-tag navy">
                      <Icon name="User" size={10} />
                      {member?.name}
                    </span>
                  ));
                }
                return <span className="cd-text">No assignees</span>;
              })()}
            </div>
          )}
          {editMode && !canEditCoreFields && (
            <p className="jm-hint">{getDisabledTooltip(currentUser, 'editCoreFields')}</p>
          )}
        </div>
        </>)}

        {/* ── Due date & priority ── */}
        {!showQuickActions && (
        <div className="jm-section jm-grid">
          <div>
            <p className="jm-label">Due date</p>
            {editMode && canFullEdit ? (
              <DateInput
                className="jm-input"
                value={editedDueDate}
                onChange={(e) => setEditedDueDate(e?.target?.value)}
              />
            ) : (
              <p className="cd-text">
                {card?.dueDate ? new Date(card?.dueDate)?.toLocaleDateString(dateLocale()) : '—'}
              </p>
            )}
          </div>
          <div>
            <p className="jm-label">Priority</p>
            {editMode && canFullEdit ? (
              <div className="jm-pills">
                {['low', 'medium', 'high']?.map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setEditedPriority(p)}
                    className={`jm-pill${editedPriority === p ? ' on' : ''}`}
                  >
                    {p?.charAt(0)?.toUpperCase() + p?.slice(1)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="cd-text" style={{ textTransform: 'capitalize' }}>{card?.priority || '—'}</p>
            )}
          </div>
        </div>
        )}

        {/* ── Recurrence (edit only) ── */}
        {editMode && canFullEdit && (
          <div className="jm-section">
            <p className="jm-label">Recurrence</p>
            <select
              className="jm-select"
              value={recurrence || 'none'}
              onChange={(e) => setRecurrence(e?.target?.value)}
            >
              <option value="none">None</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
        )}

        {/* ── Steps, for anyone who does not get the row stack ──
            View-only readers and rotation jobs still need to see the steps;
            they just do not get the To Do rows above. The old checklist that
            stood here kept its items in React state and localStorage, and the
            job fetch reset them to [] on every load, so they disappeared for
            their author and never reached the person the job was assigned to.
            JobSteps is the same idea against a real table. */}
        {!showQuickActions && (
          <>
            <hr className="jm-rule" />
            <p className="jm-secthead">
              <Icon name="ListChecks" size={14} />
              Steps
            </p>
            <div className="jm-section">
              <JobSteps
                job={card}
                activeTenantId={activeTenantId}
                currentUserId={currentUser?.id}
                userName={currentUser?.name || currentUser?.fullName}
                canInteract={canInteract}
              />
            </div>
          </>
        )}

        <hr className="jm-rule" />

        {/* ── History (collapsible) — who created the job, every change,
            completion and comment, newest first. This is the job's metadata. */}
        <div className="cd-meta">
          <button type="button" className="cd-meta-head" onClick={() => setHistoryExpanded(v => !v)} aria-expanded={historyExpanded}>
            <span className="jm-secthead" style={{ margin: 0 }}>
              <Icon name="Activity" size={14} />
              History
            </span>
            <Icon name={historyExpanded ? 'ChevronUp' : 'ChevronDown'} size={15} />
          </button>
          {historyExpanded && (
            <JobActivity
              job={card}
              activeTenantId={activeTenantId}
              teamMembers={teamMembers}
              refreshKey={activityKey}
              creation={{
                actorId: card?.created_by || card?.createdBy,
                actorName: creatorInfo?.name,
                timestamp: card?.createdAt,
              }}
            />
          )}
        </div>

        {/* ── Legacy activity log (local-only cards from before job_activity) ── */}
        {filteredAuditTrail?.length > 0 && (
          <>
            <hr className="jm-rule" />
            <div className="jm-secthead-row">
              <p className="jm-secthead">
                <Icon name="Activity" size={14} />
                Activity log
              </p>
              {isAdmin && (
                <button onClick={handleExportAudit} className="jm-btn ghost sm" title="Export audit trail">
                  <Icon name="Download" size={13} />
                  Export
                </button>
              )}
            </div>

            <div className="cd-audit">
              {filteredAuditTrail?.map((entry) => {
                const actorUser = getTeamMember(entry?.actorId);
                const actorName = entry?.actorName || actorUser?.name || 'Unknown user';
                const isExpanded = expandedAuditEntry === entry?.id;
                const humanAction = getHumanReadableAction(entry);
                const formattedDate = new Date(entry?.timestamp)?.toLocaleString('en-GB', {
                  day: '2-digit', month: '2-digit', year: 'numeric',
                  hour: '2-digit', minute: '2-digit', hour12: false,
                })?.replace(',', ' ·');

                return (
                  <div key={entry?.id} className="cd-auditrow">
                    <button
                      onClick={() => canViewFullAudit && toggleExpandEntry(entry?.id)}
                      className={`cd-auditrow-head${isExpanded ? ' on' : ''}`}
                      style={canViewFullAudit ? undefined : { cursor: 'default' }}
                    >
                      {actorUser?.avatar
                        ? <img src={actorUser?.avatar} alt={actorName} className="cd-avatar-img" />
                        : <span className="jm-avatar">{actorName?.split(' ')?.map(n => n?.[0])?.slice(0, 2)?.join('')}</span>}
                      <span className="what">
                        <strong>{actorName}</strong> {humanAction}
                      </span>
                      <span className="when">{formattedDate}</span>
                      {canViewFullAudit && (
                        <Icon name={isExpanded ? 'ChevronUp' : 'ChevronDown'} size={14} />
                      )}
                    </button>

                    {isExpanded && canViewFullAudit && (
                      <div className="cd-auditrow-body">
                        <div className="cd-fact">
                          <span className="k">Event type</span>
                          <span className="v">{entry?.eventType?.replace(/_/g, ' ')}</span>
                        </div>
                        <div className="cd-fact">
                          <span className="k">Actor id</span>
                          <span className="v mono">{entry?.actorId}</span>
                        </div>

                        {entry?.changes?.length > 0 && (
                          <div style={{ marginTop: 12 }}>
                            <p className="jm-label">Detailed changes</p>
                            {entry?.changes?.map((change, idx) => (
                              <div key={idx} className="cd-change">
                                <p className="f">{change?.field?.replace(/_/g, ' ')}</p>
                                <div className="cd-change-grid">
                                  <div>
                                    <span className="k">Before</span>
                                    <code className="before">
                                      {change?.oldValue === null || change?.oldValue === undefined
                                        ? '(empty)'
                                        : typeof change?.oldValue === 'object'
                                          ? JSON.stringify(change?.oldValue, null, 2)
                                          : String(change?.oldValue)}
                                    </code>
                                  </div>
                                  <div>
                                    <span className="k">After</span>
                                    <code className="after">
                                      {change?.newValue === null || change?.newValue === undefined
                                        ? '(empty)'
                                        : typeof change?.newValue === 'object'
                                          ? JSON.stringify(change?.newValue, null, 2)
                                          : String(change?.newValue)}
                                    </code>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="cd-hash">
                          <span>Hash <code>{entry?.hash}</code></span>
                          {entry?.prevHash && <span>Previous <code>{entry?.prevHash}</code></span>}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Footer */}
      <div className="jm-foot">
        {modalMode === 'FULL' && canCompleteAction && card?.status !== 'completed' && (
          <button onClick={handleComplete} className="jm-btn success">
            <Icon name="Check" size={15} />
            Mark complete
          </button>
        )}
        {modalMode === 'FULL' && canReopen && card?.status === 'completed' && (
          <button
            onClick={() => {
              onUpdate(card?.id, { status: 'today', completedBy: null, completedAt: null });
              onClose();
            }}
            className="jm-btn ghost"
          >
            <Icon name="RotateCcw" size={15} />
            Reopen job
          </button>
        )}
        {modalMode === 'FULL' && editMode && (
          <>
            <button onClick={handleSaveEdit} className="jm-btn primary">
              <Icon name="Save" size={15} />
              Save changes
            </button>
            <button onClick={() => setEditMode(false)} className="jm-btn ghost">Cancel</button>
          </>
        )}
        <div className="spacer" />
        <button onClick={onClose} className="jm-btn ghost">Close</button>
      </div>
      {lightbox && createPortal(
        <div className="cd-lightbox" onClick={() => setLightbox(null)} role="dialog" aria-modal="true">
          <button type="button" className="cd-lightbox-x" title="Close"><Icon name="X" size={22} /></button>
          <img src={lightbox} alt="Job photo" onClick={(e) => e.stopPropagation()} />
        </div>,
        document.body,
      )}
    </ModalShell>
  );
};

export default CardDetailModal;