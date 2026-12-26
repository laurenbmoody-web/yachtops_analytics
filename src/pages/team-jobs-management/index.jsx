import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { isoToUK } from '../../utils/dateFormat';
import '../../styles/editorial.css';
import './team-jobs.css';
import './job-modals.css';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../../components/navigation/Header';
import Icon from '../../components/AppIcon';

import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';

import { getCurrentUser } from '../../utils/authStorage';

import { loadBoards, saveBoards, loadBoardsFromSupabase, saveBoardToSupabase, deleteBoardFromSupabase, loadBoardOrderFromSupabase, saveBoardOrderToSupabase } from './utils/boardStorage';
import { loadCards, saveCards } from './utils/cardStorage';
import { tickAllDutyTasks, clearAutoDutyTasks, rotationAssignmentIdOf } from './utils/dutyProgress';
import { consumeJobLinks, restoreJobLinks, loadJobLinks, INVENTORY, USES, isVariantItem } from './utils/jobLinks';


import {
  DndContext,
  closestCenter,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragOverlay,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  useSortable,
  horizontalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import { supabase } from '../../lib/supabaseClient';
import QuickAddJobInput from './components/QuickAddJobInput';
import JobEditModal from './components/JobEditModal';
import JobArchiveCalendarModal from './components/JobArchiveCalendarModal';
import CardDetailModal from './components/CardDetailModal';
import JobQuickActions from './components/JobQuickActions';

import CreateTaskModal from './components/CreateTaskModal';

import { hasCommandAccess, hasChiefAccess } from '../../utils/authStorage';
import { notifyJobAssigned, notifySenderAccepted } from './utils/jobNotify';

import { normalizeTier, isCommand, isChief, isHod, isCrew, isViewOnly, isOwnDepartmentView as calcIsOwnDeptView, canEditDepartment, canAddJob, canCompleteJob, canComment, canCreateBoard, canDeleteBoard, canRenameBoard, jobModalMode as calcJobModalMode, isPrivateJobOwner, isPrivateBoardOwner, getUserCapabilities } from './utils/tierPermissions';
import { showToast } from '../../utils/toast';

import ModalShell from '../../components/ui/ModalShell';
import { insertJobRow, updateJobRow } from './utils/jobWrites';
import { nextDueDate, isRepeating, recurrenceLabel } from './utils/recurrence';
import { signJobPhotos } from './utils/jobPhotos';
import { logActivity, buildActivitySummaries } from './utils/jobActivity';
// 'default' = no explicit sort chosen: the board's own order (day-grouped,
// soonest first). Picking an option from the menu switches away from it.
const DEFAULT_SORT = 'default';

// Open jobs have been written with three different status strings over time —
// quick-add uses 'pending', the create modal 'active', regeneration 'OPEN'.
// The board must fetch all of them, or a job shows only on the device that made
// it (its localStorage) and never downloads to anyone else.
const OPEN_STATUSES = ['OPEN', 'pending', 'active'];

// Is there room beside a focused board for the job detail to dock into?
// Below this the detail goes back to overlaying the page as a drawer, because
// a docked panel would simply sit on top of the board it is meant to sit next
// to. Matches the .tj-page.tj-docked media query in team-jobs.css.
const SIDE_ROOM_QUERY = '(min-width: 1180px)';
const useHasSideRoom = () => {
  const [hasRoom, setHasRoom] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(SIDE_ROOM_QUERY)?.matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia(SIDE_ROOM_QUERY);
    const onChange = (e) => setHasRoom(e?.matches);
    mq?.addEventListener('change', onChange);
    return () => mq?.removeEventListener('change', onChange);
  }, []);
  return hasRoom;
};

const isValidUUID = (val) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i?.test(String(val || ''));

const hasCommandAccessLocal = (user) => hasCommandAccess(user);
const hasChiefAccessLocal = (user) => hasChiefAccess(user);

// Daily refresh: returns today's date string
const getTodayKey = () => new Date()?.toISOString()?.split('T')?.[0];

// Supabase ids of the cards we're rolling over (local-only `card-…` drafts have none).
const supabaseIdsOf = (jobs) => (jobs || [])
  .map(j => j?.supabase_id || (j?.id && !String(j.id).startsWith('card-') ? j.id : null))
  .filter(Boolean);

// Move completed jobs into job_history and off team_jobs atomically (RPC).
// Returns { error } — null on success, including when there is nothing to move.
const archiveCompletedJobs = async (activeTenantId, jobs) => {
  const ids = supabaseIdsOf(jobs);
  if (!activeTenantId || ids.length === 0) return { error: null };
  const { error } = await supabase.rpc('archive_completed_jobs', {
    p_tenant_id: activeTenantId,
    p_job_ids: ids,
  });
  return { error: error || null };
};

// Move completed jobs from yesterday into history and remove from cards
const runDailyRefresh = async (cards, activeTenantId, boards) => {
  const todayKey = getTodayKey();
  const lastRefreshKey = `jobs_last_refresh_${activeTenantId}`;
  const lastRefresh = localStorage.getItem(lastRefreshKey);

  if (lastRefresh === todayKey) return cards; // Already refreshed today

  // Find jobs completed before today
  const completedYesterday = cards?.filter(c =>
    c?.status === 'completed' &&
    c?.completedAt &&
    c?.completedAt?.split('T')?.[0] < todayKey
  );

  // Archive + delete in one server-side transaction (archive_completed_jobs),
  // so a failed archive can never be followed by a delete that loses the jobs.
  // If it fails (offline, RLS, anything) we keep the cards and don't mark the
  // day as refreshed — the rollover simply retries on the next load.
  const { error: archiveError } = await archiveCompletedJobs(activeTenantId, completedYesterday);
  if (archiveError) {
    console.warn('Daily refresh: archiving completed jobs failed, will retry:', archiveError);
    return cards;
  }

  // Remove completed-before-today jobs from cards
  const refreshedCards = cards?.filter(c =>
    !(c?.status === 'completed' && c?.completedAt && c?.completedAt?.split('T')?.[0] < todayKey)
  );

  localStorage.setItem(lastRefreshKey, todayKey);
  return refreshedCards;
};

// ── Board order helpers (per-user, private) ──
const getBoardOrderKey = (userId, deptId) => `jobs_board_order_${userId}_${deptId || 'all'}`;

const loadBoardOrder = (userId, deptId) => {
  if (!userId) return null;
  try {
    const stored = localStorage.getItem(getBoardOrderKey(userId, deptId));
    return stored ? JSON.parse(stored) : null;
  } catch { return null; }
};

const saveBoardOrder = (userId, deptId, orderedIds) => {
  if (!userId) return;
  try {
    localStorage.setItem(getBoardOrderKey(userId, deptId), JSON.stringify(orderedIds));
  } catch { /* ignore */ }
};

const applyBoardOrder = (boards, orderedIds) => {
  if (!orderedIds || orderedIds?.length === 0) return boards;
  const orderMap = {};
  orderedIds?.forEach((id, idx) => { orderMap[id] = idx; });
  return [...boards]?.sort((a, b) => {
    const ai = orderMap?.[a?.id] ?? 9999;
    const bi = orderMap?.[b?.id] ?? 9999;
    return ai - bi;
  });
};

const TeamJobsManagement = () => {
  const navigate = useNavigate();
  const { currentUser: authUser, user, session } = useAuth();
  const { activeTenantId, loadingTenant, currentTenantMember } = useTenant();
  // getCurrentUser() JSON.parses localStorage, so it returns a NEW object on
  // every render. Memoise it — fetchJobsFromSupabase depends on it, and an
  // unstable identity there re-created the callback each render, re-fired the
  // fetch effect, and left `jobsLoading` permanently true (the My Jobs column
  // spun forever while the page re-queried Supabase in a loop).
  const currentUser = useMemo(() => getCurrentUser(), [authUser?.id]);

  // ── State declarations ──
  const [boards, setBoards] = useState(() => loadBoards());
  const [cards, setCards] = useState(() => loadCards());
  // ?job=<id> opens that job straight away. The dashboard widget has always
  // linked here with it and the page ignored it, so clicking a job on the
  // dashboard dropped you on the board and left you to find it again.
  const [searchParams, setSearchParams] = useSearchParams();
  const [departments, setDepartments] = useState([]);
  const [departmentFilter, setDepartmentFilter] = useState(null);
  const [deptLoading, setDeptLoading] = useState(false);
  const [jobsLoading, setJobsLoading] = useState(false);
  const [supabaseJobs, setSupabaseJobs] = useState([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedCard, setSelectedCard] = useState(null);
  const [showCreateCard, setShowCreateCard] = useState(null);
  const [showCreateCardBoardId, setShowCreateCardBoardId] = useState(null);
  const [showBoardMenu, setShowBoardMenu] = useState(null);
  const [editingJob, setEditingJob] = useState(null);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [showCreateDutySet, setShowCreateDutySet] = useState(false);
  const [showCreateDutySetBoardId, setShowCreateDutySetBoardId] = useState(null);
  const [editingBoardId, setEditingBoardId] = useState(null);
  const [editingBoardName, setEditingBoardName] = useState('');
  const [newBoardName, setNewBoardName] = useState('');
  const [newBoardDescription, setNewBoardDescription] = useState('');
  const [showCreateBoard, setShowCreateBoard] = useState(false);
  // A personal list: a board only its owner sees. Crew get one of these
  // whether or not they can create a shared board for the department.
  const [newBoardPrivate, setNewBoardPrivate] = useState(false);
  const [showDeptDropdown, setShowDeptDropdown] = useState(false);
  const [completingJobId, setCompletingJobId] = useState(null);
  // When completing a job would take stock off the shelf, we ask first.
  // { links: [{name, qty, size, unit}], proceed: () => void }
  const [stockConfirm, setStockConfirm] = useState(null);
  const [teamMembers, setTeamMembers] = useState([]);
  // Track which completed job IDs should be hidden (refreshed away or day-rolled)
  const [hiddenCompletedIds, setHiddenCompletedIds] = useState(() => {
    try {
      const stored = localStorage.getItem('jobs_hidden_completed_ids');
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch { return new Set(); }
  });
  // Track the date when hidden IDs were last set (to detect day rollover)
  const [lastRefreshDate, setLastRefreshDate] = useState(() => {
    return localStorage.getItem('jobs_last_refresh_date') || null;
  });

  // Use permission_tier DIRECTLY from tenantMember — do NOT default to VIEW_ONLY while loading
  const effectiveTier = loadingTenant
    ? null
    : normalizeTier(currentTenantMember?.permission_tier) || (activeTenantId ? 'VIEW_ONLY' : null);
  const userDepartmentId = currentTenantMember?.department_id || null;
  const tierLoading = loadingTenant || (activeTenantId && effectiveTier === null);
  // One identity for the whole page, and it comes from the session first.
  //
  // `currentUser` is a localStorage account record that a Supabase sign-in
  // never writes, so on a real login it is null. Every write here used to take
  // its id from that, while the My-jobs filter alone used the session user —
  // so the writer and the reader disagreed about who you are. Quick add fell
  // through `if (activeTenantId && userId)`, skipped the insert without a
  // word, and left a job that existed only in this browser with nobody
  // assigned: which is why adding a job to My jobs put it in the department's
  // Open jobs instead.
  const currentUserId = session?.user?.id || user?.id || authUser?.id || currentUser?.id || null;
  const me = currentUserId;

  // Helper: persist hidden completed IDs to localStorage
  const persistHiddenIds = (idSet) => {
    try {
      localStorage.setItem('jobs_hidden_completed_ids', JSON.stringify([...idSet]));
    } catch { /* ignore */ }
  };

  // Day-change detection: when a new day starts, clear hidden IDs and let daily refresh handle archiving
  useEffect(() => {
    const todayKey = getTodayKey();
    if (lastRefreshDate && lastRefreshDate !== todayKey) {
      // New day — clear hidden IDs and let daily refresh handle archiving
      const emptySet = new Set();
      setHiddenCompletedIds(emptySet);
      persistHiddenIds(emptySet);
      setLastRefreshDate(todayKey);
      localStorage.setItem('jobs_last_refresh_date', todayKey);
    }
    // Check every minute for day rollover
    const interval = setInterval(() => {
      const currentDay = getTodayKey();
      setLastRefreshDate(prev => {
        if (prev && prev !== currentDay) {
          const emptySet = new Set();
          setHiddenCompletedIds(emptySet);
          persistHiddenIds(emptySet);
          localStorage.setItem('jobs_last_refresh_date', currentDay);
          return currentDay;
        }
        return prev;
      });
    }, 60000);
    return () => clearInterval(interval);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Add this function
  const handleManualRefresh = async () => {
    if (!activeTenantId || isRefreshing) return;
    setIsRefreshing(true);
    try {
      const todayKey = getTodayKey();

      // Use mergedCards so we catch completed jobs from BOTH cards state AND supabaseJobs
      const allMerged = (() => {
        const safeCards = Array.isArray(cards) ? cards : [];
        if (supabaseJobs?.length === 0) return safeCards;
        const supabaseIds = new Set(supabaseJobs?.map(j => j?.supabase_id));
        const localOnly = safeCards?.filter(c => !c?.supabase_id || !supabaseIds?.has(c?.supabase_id));
        return [...supabaseJobs, ...localOnly];
      })();

      const completedJobs = allMerged?.filter(c => c?.status === 'completed' || c?.completed === true);

      // Only hide jobs completed on PREVIOUS days (not today) — today's completed jobs stay visible
      const prevDayCompletedIds = new Set(
        completedJobs
          ?.filter(c => {
            const d = c?.completedAt ? c?.completedAt?.split('T')?.[0] : null;
            return d && d < todayKey;
          })
          ?.flatMap(c => [c?.id, c?.supabase_id].filter(Boolean))
      );

      // Archive ALL completed jobs (today + previous days) to history
      if (completedJobs?.length > 0) {
        const { error: archiveError } = await archiveCompletedJobs(activeTenantId, completedJobs);
        if (archiveError) {
          console.warn('Refresh: archiving completed jobs failed:', archiveError);
          showToast('Couldn\'t archive completed jobs — check your connection and try again.', 'error');
          return;
        }
        // Remove all completed jobs from local cards state
        const refreshedCards = cards?.filter(c => c?.status !== 'completed' && c?.completed !== true);
        setCards(refreshedCards);
        saveCards(refreshedCards);
        // Also clear completed jobs from supabaseJobs immediately so UI updates before re-fetch
        setSupabaseJobs(prev => prev?.filter(j => j?.status !== 'completed'));
        // Reset the daily refresh key so auto-refresh can run again
        localStorage.removeItem(`jobs_last_refresh_${activeTenantId}`);
      }

      // Only hide previous-day completed IDs — today's completed jobs remain visible after re-fetch
      setHiddenCompletedIds(prevDayCompletedIds);
      persistHiddenIds(prevDayCompletedIds);
      setLastRefreshDate(todayKey);
      localStorage.setItem('jobs_last_refresh_date', todayKey);

      // Reload boards from Supabase
      await loadBoardsFromSupabase(activeTenantId, (freshBoards) => {
        const merged = freshBoards?.map(fb => {
          const existing = boards?.find(b => b?.id === fb?.id);
          return existing ? { ...existing, name: fb?.name } : fb;
        });
        setBoards(merged);
        saveBoards(merged);
      });

      // For COMMAND users viewing ALL departments, fetch all dept jobs fresh
      if (isCommand(effectiveTier) && departmentFilter?.id === 'ALL') {
        await fetchJobsFromSupabase({ id: 'ALL', label: 'All' }, true);
      } else {
        // For CHIEF/HOD/CREW: use current departmentFilter, or fall back to own department
        const refreshDept = departmentFilter || (userDepartmentId ? { id: userDepartmentId, label: 'My Department' } : null);
        await fetchJobsFromSupabase(refreshDept, true);
      }
    } catch (err) {
      console.warn('Manual refresh failed:', err);
    } finally {
      setIsRefreshing(false);
    }
  };

  // ── Fetch departments from public.departments scoped to current tenant ──
  const fetchDepartments = useCallback(async () => {
    if (!activeTenantId) return;
    setDeptLoading(true);
    try {
      // Use the get_tenant_departments RPC which is SECURITY DEFINER and bypasses RLS
      // Direct queries to tenant_members are restricted by RLS (each user only sees their own row)
      const { data: rpcDepts, error: rpcError } = await supabase
        ?.rpc('get_tenant_departments', { p_tenant_id: activeTenantId });

      if (!rpcError && rpcDepts && rpcDepts?.length > 0) {
        setDepartments(rpcDepts || []);
        setDeptLoading(false);
        return;
      }

      if (rpcError) {
        console.warn('[TeamJobs] get_tenant_departments RPC failed, falling back to direct query:', rpcError);
      }

      // Fallback: collect department IDs from multiple sources
      const { data: memberDepts, error: memberError } = await supabase
        ?.from('tenant_members')
        ?.select('department_id')
        ?.eq('tenant_id', activeTenantId)
        ?.not('department_id', 'is', null);

      if (memberError) {
        console.warn('[TeamJobs] Failed to fetch tenant member departments:', memberError);
      }

      // Also collect department IDs from team_jobs for this tenant
      const { data: jobDepts, error: jobDeptsError } = await supabase
        ?.from('team_jobs')
        ?.select('department_id')
        ?.eq('tenant_id', activeTenantId)
        ?.not('department_id', 'is', null);

      if (jobDeptsError) {
        console.warn('[TeamJobs] Failed to fetch job departments:', jobDeptsError);
      }

      // Also collect department IDs from crew_invites for this tenant
      const { data: inviteDepts, error: inviteDeptsError } = await supabase
        ?.from('crew_invites')
        ?.select('department_id')
        ?.eq('tenant_id', activeTenantId)
        ?.not('department_id', 'is', null);

      if (inviteDeptsError) {
        console.warn('[TeamJobs] Failed to fetch invite departments:', inviteDeptsError);
      }

      // Merge all department IDs from all sources
      const allDeptIds = [
        ...((memberDepts || [])?.map(m => m?.department_id)),
        ...((jobDepts || [])?.map(j => j?.department_id)),
        ...((inviteDepts || [])?.map(i => i?.department_id)),
      ]?.filter(Boolean);

      const deptIds = [...new Set(allDeptIds)];

      if (deptIds?.length === 0) {
        // Last resort: if user has a department_id, fetch just that department directly
        if (userDepartmentId) {
          const { data: ownDeptRow, error: ownDeptError } = await supabase
            ?.from('departments')
            ?.select('id, name')
            ?.eq('id', userDepartmentId)
            ?.single();
          if (!ownDeptError && ownDeptRow) {
            setDepartments([ownDeptRow]);
          } else {
            setDepartments([]);
          }
        } else {
          setDepartments([]);
        }
        setDeptLoading(false);
        return;
      }

      const { data: deptRows, error: deptError } = await supabase
        ?.from('departments')
        ?.select('id, name')
        ?.in('id', deptIds)
        ?.order('name', { ascending: true });

      if (deptError) {
        console.warn('[TeamJobs] Failed to fetch departments:', deptError);
        setDeptLoading(false);
        return;
      }

      setDepartments(deptRows || []);
    } catch (err) {
      console.warn('[TeamJobs] fetchDepartments error:', err);
    } finally {
      setDeptLoading(false);
    }
  }, [activeTenantId, userDepartmentId]);

  // ── Fetch the vessel's crew so names resolve on job cards and detail ──
  // team_jobs stores user ids in assigned_to / created_by, so this list is
  // keyed by user_id (not tenant_member id) to match those lookups. Without it
  // every job detail read "Unknown User".
  const fetchTeamMembers = useCallback(async () => {
    if (!activeTenantId) return;
    try {
      const { data: tmData, error: tmErr } = await supabase
        ?.from('tenant_members')
        ?.select('user_id, department_id')
        ?.eq('tenant_id', activeTenantId)
        ?.eq('active', true);
      if (tmErr) throw tmErr;

      const userIds = tmData?.map(tm => tm?.user_id)?.filter(Boolean);
      if (!userIds?.length) { setTeamMembers([]); return; }

      const { data: profiles } = await supabase
        ?.from('profiles')
        ?.select('id, full_name, first_name, last_name')
        ?.in('id', userIds);

      setTeamMembers(tmData?.map(tm => {
        const p = profiles?.find(pr => pr?.id === tm?.user_id);
        const name = p?.full_name
          || [p?.first_name, p?.last_name]?.filter(Boolean)?.join(' ')
          || null;
        return { id: tm?.user_id, user_id: tm?.user_id, name, department_id: tm?.department_id };
      })?.filter(m => m?.name) || []);
    } catch (err) {
      console.warn('[TeamJobs] fetchTeamMembers error:', err);
    }
  }, [activeTenantId]);

  useEffect(() => { if (activeTenantId && !loadingTenant) fetchTeamMembers(); },
    [activeTenantId, loadingTenant, fetchTeamMembers]);

  // ── Fetch jobs from public.team_jobs filtered by tenant + optional department ──
  const fetchJobsFromSupabase = useCallback(async (selectedDept, skipCompleted = false) => {
    if (!activeTenantId) return;
    setJobsLoading(true);
    try {
      // Fetch OPEN jobs
      let query = supabase
        ?.from('team_jobs')
        ?.select('*')
        ?.eq('tenant_id', activeTenantId)
        ?.in('status', OPEN_STATUSES);

      // Apply department filter if not "All"
      if (selectedDept && selectedDept?.id !== 'ALL') {
        query = query?.eq('department_id', selectedDept?.id);
      }

      const { data: jobRows, error: jobError } = await query?.order('created_at', { ascending: false });

      if (jobError) {
        console.warn('[TeamJobs] Failed to fetch jobs:', jobError);
        setJobsLoading(false);
        return;
      }

      // Also fetch completed-today jobs so they remain visible until next day
      // Skip this when called from handleManualRefresh (completed jobs were just archived/deleted)
      let completedTodayRows = [];
      if (!skipCompleted) {
        const todayStr = (() => {
          const d = new Date();
          return `${d?.getFullYear()}-${String(d?.getMonth() + 1)?.padStart(2, '0')}-${String(d?.getDate())?.padStart(2, '0')}`;
        })();
        let completedTodayQuery = supabase
          ?.from('team_jobs')
          ?.select('*')
          ?.eq('tenant_id', activeTenantId)
          ?.eq('status', 'completed')
          ?.eq('completion_date', todayStr);
        if (selectedDept && selectedDept?.id !== 'ALL') {
          completedTodayQuery = completedTodayQuery?.eq('department_id', selectedDept?.id);
        }
        const { data: ctRows } = await completedTodayQuery;
        completedTodayRows = ctRows || [];
      }

      // Also fetch rotation jobs assigned to the current user that may be in a different dept scope
      const userId = currentUserId;
      let rotationRows = [];
      if (userId) {
        const { data: rotData } = await supabase
          ?.from('team_jobs')
          ?.select('*')
          ?.eq('tenant_id', activeTenantId)
          ?.eq('source', 'rotation')
          ?.eq('assigned_to', userId)
          ?.in('status', OPEN_STATUSES);
        rotationRows = rotData || [];
      }

      // Jobs another team has SENT to the department being viewed. These keep
      // the sender's department_id, so the department filter above never returns
      // them — fetch them by target so they can appear in the "from other teams"
      // band on the receiving team's list.
      let incomingRows = [];
      if (selectedDept && selectedDept?.id !== 'ALL') {
        const { data: inRows } = await supabase
          ?.from('team_jobs')
          ?.select('*')
          ?.eq('tenant_id', activeTenantId)
          ?.eq('target_department_id', selectedDept?.id)
          ?.in('status', OPEN_STATUSES);
        incomingRows = inRows || [];
      }

      // Merge: deduplicate by id
      const allRows = [...(jobRows || []), ...completedTodayRows, ...rotationRows, ...incomingRows];
      const seenIds = new Set();
      const dedupedRows = allRows?.filter(r => {
        if (seenIds?.has(r?.id)) return false;
        seenIds?.add(r?.id);
        return true;
      });

      console.log('[TeamJobs] fetchJobsFromSupabase: fetched', dedupedRows?.length, 'jobs (dept:', selectedDept?.id, ', rotation assigned to me:', rotationRows?.length, ')');

      // Map Supabase rows to card shape used by the UI
      const mappedJobs = dedupedRows?.map(j => ({
        id: j?.id,
        supabase_id: j?.id,
        type: 'task',
        title: j?.title,
        description: j?.description || '',
        status: j?.status === 'OPEN' ? 'pending' : (j?.status?.toLowerCase() || 'pending'),
        priority: j?.priority || null,
        department: j?.department_id || null,
        department_id: j?.department_id || null,
        // Cross-department send: target = the team it was sent to, source = the
        // team that sent it. Drive the "from other teams" band and keep the
        // creator's own list showing it.
        target_department_id: j?.target_department_id || null,
        source_department_id: j?.source_department_id || null,
        cross_dept_status: j?.cross_dept_status || null,
        board: j?.board_id || null,
        assigned_to: j?.assigned_to || null,
        dueDate: j?.due_date || null,
        is_private: j?.is_private || false,
        created_by: j?.created_by || null,
        createdAt: j?.created_at || null,
        completedAt: j?.completed_at || null,
        completedBy: j?.completed_by || null,
        metadata: j?.metadata || [],
        source: j?.source || null,
        rotation_assignment_id: j?.rotation_assignment_id || null,
        // Labels and assignees come back from the row now that the columns
        // exist; notes, attachments and the checklist still have nowhere to
        // live. assigned_to is the fallback for rows written before the array.
        assignees: (Array.isArray(j?.assignees) && j?.assignees?.length)
          ? j?.assignees
          : (j?.assigned_to ? [j?.assigned_to] : []),
        labels: Array.isArray(j?.labels) ? j?.labels : [],
        photos: Array.isArray(j?.photos) ? j?.photos : [],
        notes: [],
        attachments: [],
        activity: [],
        checklist: [],
        archived: false,
      }));

      console.log('[TeamJobs] Rotation jobs in result:', mappedJobs?.filter(j => j?.source === 'rotation')?.map(j => ({ id: j?.id, title: j?.title, assigned_to: j?.assigned_to, dueDate: j?.dueDate, board: j?.board })));

      setSupabaseJobs(mappedJobs);
    } catch (err) {
      console.warn('[TeamJobs] fetchJobsFromSupabase error:', err);
    } finally {
      setJobsLoading(false);
    }
  }, [activeTenantId, authUser?.id, currentUser?.id]);

  // ── Set default department selection once departments + tier are known ──
  //
  // The default is applied ONCE. After that the picker is the user's to drive —
  // we don't yank a COMMAND user off "All" (or another team) just because the
  // departments list refreshed.
  //
  // COMMAND no longer opens on the all-departments mega-view: eight teams'
  // worth of columns on one screen is noise, not an overview. A command user
  // who sits in a department lands on that department (+ their private boards),
  // exactly like everyone else, and can still switch to All or another team
  // from the picker. Only a command user with NO home department falls back to
  // All, because there is nowhere narrower to land them.
  const deptDefaultApplied = useRef(false);
  useEffect(() => {
    if (!effectiveTier) return;

    // Already defaulted — leave the user's current selection alone. The one
    // thing we still do is fill in the real department name if we defaulted to
    // a placeholder before the departments list had loaded.
    if (deptDefaultApplied.current) {
      if (userDepartmentId && departments?.length > 0) {
        const ownDept = departments?.find(d => d?.id === userDepartmentId);
        if (ownDept) {
          setDepartmentFilter(prev =>
            (prev?.id === userDepartmentId && prev?.label !== ownDept?.name)
              ? { id: userDepartmentId, label: ownDept?.name }
              : prev
          );
        }
      }
      return;
    }

    if (userDepartmentId) {
      // Land on the user's own department — COMMAND included.
      const ownDept = departments?.find(d => d?.id === userDepartmentId);
      deptDefaultApplied.current = true;
      setDepartmentFilter({ id: userDepartmentId, label: ownDept?.name || 'My Department' });
      // Departments not loaded yet or user's dept not in list — fetch the name
      // directly to replace the placeholder label.
      if (!ownDept && activeTenantId) {
        supabase
          ?.from('departments')
          ?.select('id, name')
          ?.eq('id', userDepartmentId)
          ?.single()
          ?.then(({ data, error }) => {
            if (!error && data) {
              setDepartmentFilter(prev =>
                prev?.id === data?.id ? { id: data?.id, label: data?.name } : prev
              );
              setDepartments(prev =>
                prev?.find(d => d?.id === data?.id) ? prev : [...(prev || []), data]
              );
            }
          });
      }
    } else if (isCommand(effectiveTier)) {
      // Command with no home department — the all-departments view is the only
      // sensible landing place.
      deptDefaultApplied.current = true;
      setDepartmentFilter({ id: 'ALL', label: 'All' });
    } else if (departments?.length > 0) {
      console.warn('[TeamJobs] myTenantMember.department_id is null, falling back to first department');
      deptDefaultApplied.current = true;
      setDepartmentFilter({ id: departments?.[0]?.id, label: departments?.[0]?.name });
    }
    // else: nothing to set yet (no dept, not command, departments not loaded) —
    // ref stays false so the next run (when departments arrive) tries again.
  }, [effectiveTier, departments, userDepartmentId, activeTenantId]);

  // ── Fetch departments on mount / tenant change ──
  useEffect(() => {
    if (activeTenantId && !loadingTenant) {
      fetchDepartments();
    }
  }, [activeTenantId, loadingTenant, fetchDepartments]);

  // ── Fetch jobs whenever departmentFilter or tenant changes ──
  useEffect(() => {
    if (!activeTenantId || loadingTenant) return;
    // For CHIEF/HOD/CREW: if departmentFilter not yet set but userDepartmentId is known,
    // fetch jobs for their department immediately without waiting for filter to be set
    if (departmentFilter !== null) {
      fetchJobsFromSupabase(departmentFilter);
    } else if (userDepartmentId && !isCommand(effectiveTier)) {
      // Filter not set yet but we know the user's department — fetch now
      fetchJobsFromSupabase({ id: userDepartmentId, label: 'My Department' });
    }
  }, [activeTenantId, loadingTenant, departmentFilter, fetchJobsFromSupabase, userDepartmentId, effectiveTier]);

  // ── Load boards from Supabase on mount so all users see the latest names ──
  useEffect(() => {
    if (!activeTenantId || loadingTenant) return;
    loadBoardsFromSupabase(activeTenantId, currentUserId)?.then(supabaseBoards => {
      if (supabaseBoards === null) return; // Supabase unavailable, keep localStorage
      if (supabaseBoards?.length === 0) {
        // No boards in Supabase yet — push localStorage boards up
        const localBoards = loadBoards();
        localBoards?.forEach(board => {
          saveBoardToSupabase(board, activeTenantId, board?.department_id || null, board?.name);
          // Also push per-dept names if any
          if (board?.names) {
            Object.entries(board?.names)?.forEach(([deptId, deptName]) => {
              saveBoardToSupabase(board, activeTenantId, deptId, deptName);
            });
          }
        });
        return;
      }
      // Merge: Supabase is source of truth for names; keep local boards that aren't in Supabase yet
      const supabaseIds = new Set(supabaseBoards?.map(b => b?.id));
      const localBoards = loadBoards();
      const localOnly = localBoards?.filter(b => !supabaseIds?.has(b?.id));
      const merged = [...supabaseBoards, ...localOnly];
      setBoards(merged);
      saveBoards(merged);
    });
  }, [activeTenantId, loadingTenant, currentUserId]);

  // ── Derived permission flags based on current tier + selected department ──
  const selectedDeptId = departmentFilter?.id || null;
  // For CHIEF: if departmentFilter is not yet set but userDepartmentId is known,
  // treat it as own-department view so permissions evaluate correctly on first render
  const _isOwnDeptView = (() => {
    const result = calcIsOwnDeptView(selectedDeptId, userDepartmentId);
    if (result) return true;
    // CHIEF/HOD/CREW fallback: no filter set yet but we know the user's dept — treat as own dept view
    if ((isChief(effectiveTier) || isHod(effectiveTier) || isCrew(effectiveTier)) && !selectedDeptId && userDepartmentId) return true;
    return result;
  })();

  // Effective dept ID for permission checks — use userDepartmentId as fallback when filter not yet set
  const _effectiveDeptId = selectedDeptId || (userDepartmentId ? userDepartmentId : null);

  // Board-level permissions
  const _canCreateBoard = !tierLoading && canCreateBoard(effectiveTier, _effectiveDeptId, userDepartmentId);
  const _canDeleteBoard = !tierLoading && canDeleteBoard(effectiveTier, _effectiveDeptId, userDepartmentId);
  const _canRenameBoard = !tierLoading && canRenameBoard(effectiveTier, _effectiveDeptId, userDepartmentId);

  // Job-level permissions
  const _canAddJob = !tierLoading && canAddJob(effectiveTier, _effectiveDeptId, userDepartmentId, false);
  const _canCompleteJob = !tierLoading && canCompleteJob(effectiveTier, _effectiveDeptId, userDepartmentId, false);
  const _canComment = !tierLoading && canComment(effectiveTier, _effectiveDeptId, userDepartmentId);
  const _canEditDept = !tierLoading && canEditDepartment(effectiveTier, _effectiveDeptId, userDepartmentId);


  // Archive visibility: COMMAND and CHIEF only
  const canShowArchive = !tierLoading && !!effectiveTier;

  // Duties/scheduling is a planning tool — COMMAND, CHIEF and HOD only. Crew
  // (and view-only) just see and complete their issued duties on this board.
  const canManageDuties = !tierLoading && (
    isCommand(effectiveTier) || isChief(effectiveTier) || isHod(effectiveTier)
  );

  // Board title editing: only when user can rename
  const canEditBoardTitle = _canRenameBoard;

  // A sign-in never writes the localStorage account record, so currentUser has
  // no name on a real login — which is why activity lines were logged with a
  // null actor_name and then read back as "Someone". Fall back to the name on
  // this user's own tenant-member row so new lines carry it.
  const myMemberName = teamMembers?.find(
    m => m?.id === currentUserId || m?.user_id === currentUserId
  )?.name || null;
  const myDisplayName = currentUser?.name || currentUser?.fullName
    || currentTenantMember?.profile?.full_name || myMemberName || null;

  const enhancedUser = {
    ...currentUser,
    // The session id, not the localStorage account's — a Supabase sign-in
    // never writes that record, so spreading currentUser alone can leave
    // enhancedUser with no id at all.
    id: currentUserId || currentUser?.id || null,
    name: myDisplayName,
    fullName: myDisplayName,
    permission_tier: effectiveTier,
    effectiveTier,
    department_id: userDepartmentId,
    department: userDepartmentId
  };
  const userCapabilities = getUserCapabilities(enhancedUser);

  /**
   * Type a title, press Enter, it is on the list — the To Do move.
   *
   * The column it was typed into decides what the job is: a board column sets
   * the board, a department's Open jobs column sets that department, and My
   * jobs assigns it to whoever typed it. Nothing else has to be filled in, and
   * everything else is set afterwards from the job itself.
   */
  // setCards + persist, from the previous state rather than a captured one.
  // Anything that can run twice before a render — adding jobs one after
  // another, an insert resolving while the next is typed — has to build on
  // what is actually there, not on the snapshot its closure happens to hold.
  const applyCards = (updater) => {
    setCards(prev => {
      const next = updater(prev) || [];
      saveCards(next);
      return next;
    });
  };

  const handleQuickAddJob = async (title, target = {}) => {
    const { boardId = null, departmentId: targetDept = null, assignToMe = false } = target;
    const userId = currentUserId;
    const tier = effectiveTier;

    // Most specific wins: the column that was typed into, then the board it
    // belongs to, then whatever department is being viewed, then the member's
    // own. A COMMAND user in the All view has no own department to fall back on.
    const targetBoard = boardId ? boards?.find(b => b?.id === boardId) : null;
    const departmentId = targetDept
      || targetBoard?.department_id || targetBoard?.department
      || (departmentFilter?.id && departmentFilter?.id !== 'ALL' ? departmentFilter?.id : null)
      || (tier === 'COMMAND' ? null : userDepartmentId)
      || null;

    const isPrivate = tier === 'CREW';
    const assignedTo = assignToMe && userId && isValidUUID(userId) ? userId : null;
    const optimisticId = `card-${Date.now()}`;
    const optimisticCard = {
      id: optimisticId, type: 'task', title, board: boardId || null,
      status: 'pending', department: departmentId, department_id: departmentId,
      assigned_to: assignedTo, assignees: assignedTo ? [assignedTo] : [],
      priority: null, is_private: isPrivate,
      created_by: userId, createdAt: new Date()?.toISOString(),
      labels: [], notes: [], attachments: [], activity: [], checklist: []
    };
    // Every write here goes through the updater form. The whole point of this
    // row is that you can add several in a row, and `cards` captured from a
    // render is already stale by the second one — the earlier version rebuilt
    // the list from that snapshot and silently dropped the supabase_id the
    // first job had just been given, so editing that job afterwards saved
    // nothing.
    applyCards(prev => [...prev, optimisticCard]);

    // No tenant or no user means this cannot be saved. Saying nothing leaves a
    // card that looks filed and lives only in this browser, which is how a job
    // added to My jobs ended up belonging to nobody.
    if (!activeTenantId || !userId) {
      applyCards(prev => prev?.filter(c => c?.id !== optimisticId));
      throw new Error('You are signed out, so that could not be saved. Refresh and try again.');
    }

    const insertPayload = {
      tenant_id: activeTenantId, title, created_by: userId,
      status: 'pending', assigned_to: assignedTo, priority: null, is_private: isPrivate,
      // A private job must say whose it is (check_private_job_visibility), or
      // the insert is refused — every crew quick-add was failing on this.
      visible_to_user_id: isPrivate ? userId : null
    };
    if (departmentId && isValidUUID(departmentId)) insertPayload.department_id = departmentId;
    if (boardId && isValidUUID(boardId)) insertPayload.board_id = boardId;

    // Offline-capable (utils/jobWrites.js): the id is made on the device, so a
    // job added at sea is complete at once and syncs when the link returns.
    const { data: insertedJob, error: insertError } = await insertJobRow(insertPayload);
    if (insertError) {
      applyCards(prev => prev?.filter(c => c?.id !== optimisticId));
      throw new Error(insertError?.message || 'That did not save. Try again.');
    }
    if (insertedJob?.id) {
      applyCards(prev => prev?.map(c =>
        c?.id === optimisticId ? { ...c, supabase_id: insertedJob?.id } : c
      ));
      // Refresh jobs from Supabase to get the new job in the list
      fetchJobsFromSupabase(departmentFilter);
    }
  };

  /**
   * Can this person add a job straight into a department's column?
   *
   * The board version below asks the same question for a board. Kept separate
   * because the All view shows every department at once, so "is this my
   * department" has to be asked per column rather than of the page filter.
   */
  const canQuickAddToDept = (deptId) => {
    if (tierLoading || !effectiveTier || isViewOnly(effectiveTier)) return false;
    if (isCommand(effectiveTier)) return true;
    if (isChief(effectiveTier) || isHod(effectiveTier)) {
      return !!deptId && deptId === userDepartmentId;
    }
    return false;
  };

  const canShowQuickAdd = (board) => {
    if (tierLoading || !effectiveTier || isViewOnly(effectiveTier)) return false;
    const personal = board ? isPrivateBoardOwner(board, currentUserId) : false;
    if (isCommand(effectiveTier)) return true;
    if (isChief(effectiveTier) || isHod(effectiveTier)) {
      if (personal) return true;
      if (!board) return _isOwnDeptView;
      const boardDept = board?.department_id || board?.department || '';
      if (!boardDept || boardDept === 'General') return _isOwnDeptView;
      return boardDept === userDepartmentId && _isOwnDeptView;
    }
    if (isCrew(effectiveTier)) {
      // CREW can only quick-add on their own private boards
      if (!board) return false;
      return isPrivateBoardOwner(board, currentUserId);
    }
    return false;
  };

  // ── dnd-kit sensors: pointer (mouse/pen) + touch, with 8px activation distance ──
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    })
  );

  // ── Drag-and-drop board reorder state ──
  const [boardOrder, setBoardOrder] = useState(null); // null = use default order
  const [activeDragId, setActiveDragId] = useState(null);

  // ── Legacy drag-mode state (used by long-press drag system) ──
  const [dragMode, setDragMode] = useState(false);
  const [draggingBoardId, setDraggingBoardId] = useState(null);
  const [dragOverBoardId, setDragOverBoardId] = useState(null);
  const [shakingBoardId, setShakingBoardId] = useState(null);

  // ── Legacy drag refs ──
  const draggingBoardIdRef = useRef(null);
  const dragOverBoardIdRef = useRef(null);
  const dragSourceIndexRef = useRef(null);
  const isDraggingActiveRef = useRef(false);
  const windowDragListenersAttached = useRef(false);
  const longPressTimerRef = useRef(null);
  const boardsContainerRef = useRef(null);
  const orderedBoardsRef = useRef([]);
  const effectiveDeptIdRef = useRef(null);
  const currentUserIdRef = useRef(null);

  // Ordered boards for the current user/dept view.
  //
  // A team board is the TEAM's board: once anyone in a department makes one, it
  // shows on every member of that department's page automatically — no opt-in.
  // Each person's saved order still arranges the boards they have dragged; any
  // the order doesn't mention are appended in creation order. Private lists are
  // not here — they render in their own section, owner-only.
  const orderedBoards = useMemo(() => {
    const filtered = boards?.filter(board => {
      if (board?.is_private || board?.is_personal) return false;
      const boardDept = board?.department_id || board?.department;
      if (!boardDept || boardDept === 'General') return true;
      return boardDept === _effectiveDeptId;
    });
    return applyBoardOrder(filtered, boardOrder || []);
  }, [boards, boardOrder, _effectiveDeptId]);

  // Team boards now all auto-show, so there is nothing to re-add — this stays
  // only so the "show a board you already have" section cleanly renders empty.
  const boardsNotShown = useMemo(() => {
    const shownIds = new Set(orderedBoards?.map(b => b?.id));
    return boards?.filter(board => {
      if (board?.is_private || board?.is_personal) return false;
      if (shownIds?.has(board?.id)) return false;
      const boardDept = board?.department_id || board?.department;
      if (boardDept && boardDept !== 'General' && boardDept !== _effectiveDeptId) return false;
      return true;
    }) || [];
  }, [boards, orderedBoards, _effectiveDeptId]);

  /** Put an existing board back on this person's page. */
  const showExistingBoard = useCallback(async (boardId) => {
    if (!boardId) return;
    const next = [...(boardOrder || []), boardId];
    setBoardOrder(next);
    // Same key the loader uses, or the cached order is written where nothing
    // will ever read it.
    const deptKey = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : 'all';
    saveBoardOrder(currentUserId, deptKey, next);
    if (currentUserId && activeTenantId) {
      await saveBoardOrderToSupabase(currentUserId, activeTenantId, next);
    }
  }, [boardOrder, _effectiveDeptId, currentUserId, activeTenantId]);

  // Load saved board order when user/dept changes (Supabase first, localStorage fallback)
  useEffect(() => {
    if (!currentUserId) return;
    const deptKey = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : 'all';
    // Try Supabase first
    if (activeTenantId) {
      loadBoardOrderFromSupabase(currentUserId, activeTenantId)?.then(supabaseOrder => {
        if (supabaseOrder && supabaseOrder?.length > 0) {
          setBoardOrder(supabaseOrder);
          // Sync to localStorage as cache
          saveBoardOrder(currentUserId, deptKey, supabaseOrder);
        } else {
          // Fall back to localStorage
          const saved = loadBoardOrder(currentUserId, deptKey);
          setBoardOrder(saved);
        }
      });
    } else {
      const saved = loadBoardOrder(currentUserId, deptKey);
      setBoardOrder(saved);
    }
  }, [currentUserId, _effectiveDeptId, activeTenantId]);

  // Handle dnd-kit drag end: reorder boards and persist
  const handleDndDragEnd = useCallback(async (event) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (!over || active?.id === over?.id) return;

    const currentIds = orderedBoards?.map(b => b?.id);
    const oldIndex = currentIds?.indexOf(active?.id);
    const newIndex = currentIds?.indexOf(over?.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const newOrder = arrayMove(currentIds, oldIndex, newIndex);

    // Optimistic update
    setBoardOrder(newOrder);
    const deptKey = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : 'all';
    saveBoardOrder(currentUserId, deptKey, newOrder);

    // Persist to Supabase
    if (activeTenantId && currentUserId) {
      const ok = await saveBoardOrderToSupabase(currentUserId, activeTenantId, newOrder);
      if (!ok) {
        // Revert on failure
        setBoardOrder(currentIds);
        saveBoardOrder(currentUserId, deptKey, currentIds);
        showToast('Could not save board order. Please try again.', 'error');
      }
    }
  }, [orderedBoards, _effectiveDeptId, currentUserId, activeTenantId]);

  // Exit drag mode on Escape key
  useEffect(() => {
    if (!dragMode) return;
    const handleKeyDown = (e) => {
      if (e?.key === 'Escape') {
        detachWindowDragListeners();
        setDragMode(false);
        draggingBoardIdRef.current = null;
        dragOverBoardIdRef.current = null;
        setDraggingBoardId(null);
        setDragOverBoardId(null);
        setShakingBoardId(null);
        isDraggingActiveRef.current = false;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dragMode]);

  // Stable window drag handler functions stored in refs so they can be removed
  const windowPointerMoveHandlerRef = useRef(null);
  const windowPointerUpHandlerRef = useRef(null);

  const detachWindowDragListeners = () => {
    if (windowPointerMoveHandlerRef?.current) {
      window.removeEventListener('pointermove', windowPointerMoveHandlerRef?.current);
      windowPointerMoveHandlerRef.current = null;
    }
    if (windowPointerUpHandlerRef?.current) {
      window.removeEventListener('pointerup', windowPointerUpHandlerRef?.current);
      windowPointerUpHandlerRef.current = null;
    }
    windowDragListenersAttached.current = false;
  };

  const attachWindowDragListeners = () => {
    if (windowDragListenersAttached?.current) return;

    const handleWindowPointerMove = (e) => {
      if (!isDraggingActiveRef?.current || !draggingBoardIdRef?.current) return;
      const container = boardsContainerRef?.current;
      if (!container) return;
      const boardEls = container?.querySelectorAll('[data-board-id]');
      // Determine dragOverBoardId by comparing pointer X to each board's ORIGINAL
      // (untransformed) center X. We read the DOM rect but strip out any translateX
      // transform so that visual shifts don't affect hit-testing.
      let closestBoardId = null;
      let closestDist = Infinity;
      for (const el of boardEls) {
        const boardId = el?.getAttribute('data-board-id');
        if (boardId === draggingBoardIdRef?.current) continue;
        const rect = el?.getBoundingClientRect();
        // Get the current translateX applied to this element so we can undo it
        const style = window.getComputedStyle(el);
        const matrix = new DOMMatrix(style.transform);
        const appliedTranslateX = matrix?.m41; // translateX in px
        // Original center X = visual center minus the applied shift
        const originalCenterX = (rect?.left + rect?.right) / 2 - appliedTranslateX;
        const dist = Math.abs(e?.clientX - originalCenterX);
        if (dist < closestDist) {
          closestDist = dist;
          closestBoardId = boardId;
        }
      }
      // Only update if pointer is within reasonable range (half board width ~144px)
      if (closestBoardId && closestDist < 200) {
        if (dragOverBoardIdRef?.current !== closestBoardId) {
          dragOverBoardIdRef.current = closestBoardId;
          setDragOverBoardId(closestBoardId);
        }
      } else {
        if (dragOverBoardIdRef?.current !== null) {
          dragOverBoardIdRef.current = null;
          setDragOverBoardId(null);
        }
      }
    };

    const handleWindowPointerUp = (e) => {
      if (!isDraggingActiveRef?.current) return;
      isDraggingActiveRef.current = false;

      const srcId = draggingBoardIdRef?.current;
      const tgtId = dragOverBoardIdRef?.current;

      draggingBoardIdRef.current = null;
      dragOverBoardIdRef.current = null;
      setDraggingBoardId(null);
      setDragOverBoardId(null);

      detachWindowDragListeners();

      if (srcId && tgtId && srcId !== tgtId) {
        setBoardOrder(prevOrder => {
          const currentBoards = orderedBoardsRef?.current;
          const currentOrder = currentBoards?.map(b => b?.id);
          const fromIdx = currentOrder?.indexOf(srcId);
          const toIdx = currentOrder?.indexOf(tgtId);
          if (fromIdx !== -1 && toIdx !== -1) {
            const newOrder = [...currentOrder];
            newOrder?.splice(fromIdx, 1);
            newOrder?.splice(toIdx, 0, srcId);
            const deptKey = effectiveDeptIdRef?.current && effectiveDeptIdRef?.current !== 'ALL' ? effectiveDeptIdRef?.current : 'all';
            saveBoardOrder(currentUserIdRef?.current, deptKey, newOrder);
            return newOrder;
          }
          return prevOrder;
        });
      }
    };

    windowPointerMoveHandlerRef.current = handleWindowPointerMove;
    windowPointerUpHandlerRef.current = handleWindowPointerUp;
    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    windowDragListenersAttached.current = true;
  };

  // Long press handlers for board header
  const handleBoardHeaderPointerDown = (e, boardId) => {
    // Don't activate if clicking on buttons/inputs inside the header
    if (e?.target?.closest('button') || e?.target?.closest('input')) return;
    if (dragMode) {
      // Already in drag mode — start dragging this board immediately on press
      e?.preventDefault();
      e?.stopPropagation();
      const boardIdx = orderedBoards?.findIndex(b => b?.id === boardId);
      draggingBoardIdRef.current = boardId;
      setDraggingBoardId(boardId);
      dragSourceIndexRef.current = boardIdx;
      isDraggingActiveRef.current = true;
      // Attach window listeners IMMEDIATELY — don't wait for React re-render
      attachWindowDragListeners();
      try { e?.currentTarget?.setPointerCapture(e?.pointerId); } catch (_) {}
      return;
    }
    // Not yet in drag mode — start long press timer
    // Capture pointer IMMEDIATELY so pointermove/pointerup keep firing even if pointer leaves element
    const pointerId = e?.pointerId;
    const targetEl = e?.currentTarget;
    const startX = e?.clientX;
    const startY = e?.clientY;
    try { targetEl?.setPointerCapture(pointerId); } catch (_) {}
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      setShakingBoardId(boardId);
      setTimeout(() => {
        setShakingBoardId(null);
        setDragMode(true);
        const boardIdx = orderedBoardsRef?.current?.findIndex(b => b?.id === boardId);
        draggingBoardIdRef.current = boardId;
        setDraggingBoardId(boardId);
        dragSourceIndexRef.current = boardIdx;
        isDraggingActiveRef.current = true;
        // Attach window listeners IMMEDIATELY — don't wait for React re-render
        attachWindowDragListeners();
      }, 400);
    }, 500);
  };

  const handleBoardHeaderPointerUp = (e, boardId) => {
    // Cancel long press timer if drag hasn't started yet
    if (!isDraggingActiveRef?.current && longPressTimerRef?.current) {
      clearTimeout(longPressTimerRef?.current);
      longPressTimerRef.current = null;
      // Release pointer capture so normal click events fire correctly
      try { e?.currentTarget?.releasePointerCapture(e?.pointerId); } catch (_) {}
    }
    // Window-level handler takes care of drop logic
  };

  const handleBoardHeaderPointerMove = (e) => {
    // Cancel long press if pointer moved more than 10px (user is scrolling, not pressing)
    if (longPressTimerRef?.current && !isDraggingActiveRef?.current) {
      // movement threshold check is handled by window-level move; nothing needed here
    }
  };

  const handleBoardHeaderPointerLeave = () => {
    // Do NOT cancel long press on pointerleave — pointer capture keeps events firing
    // even after the pointer leaves the element, so we let the timer run
  };

  // Compute per-board shift offset during drag for visual push effect
  const getBoardShiftStyle = (boardIdx, totalBoards) => {
    if (!dragMode || !draggingBoardId || !dragOverBoardId) return {};
    const SHIFT = 316; // 296px column (.tj-col) + 20px gap (.tj-boards)
    const fromIdx = orderedBoards?.findIndex(b => b?.id === draggingBoardId);
    const toIdx = orderedBoards?.findIndex(b => b?.id === dragOverBoardId);
    if (fromIdx === -1 || toIdx === -1) return {};
    // Dragging right: boards between fromIdx+1 and toIdx shift LEFT
    if (boardIdx > fromIdx && boardIdx <= toIdx) {
      return { transform: `translateX(-${SHIFT}px)` };
    }
    // Dragging left: boards between toIdx and fromIdx-1 shift RIGHT
    if (boardIdx >= toIdx && boardIdx < fromIdx) {
      return { transform: `translateX(${SHIFT}px)` };
    }
    return {};
  };

  // Drag event handlers
  const handleBoardDragStart = (e, boardId, index) => {
    // Disabled — using pointer events instead of HTML5 drag
    e?.preventDefault();
  };

  const handleBoardDragOver = (e, boardId) => {
    // Disabled — using pointer events instead
  };

  const handleBoardDragLeave = () => {
    // Disabled — using pointer events instead
  };

  const handleBoardDrop = (e, targetBoardId) => {
    // Disabled — using pointer events instead
    e?.preventDefault();
  };

  const handleBoardDragEnd = () => {
    // Disabled — using pointer events instead
  };

  const handleBoardDragCancel = () => {
    // Disabled — using pointer events instead
  };

  const exitDragMode = () => {
    detachWindowDragListeners();
    setDragMode(false);
    draggingBoardIdRef.current = null;
    dragOverBoardIdRef.current = null;
    setDraggingBoardId(null);
    setDragOverBoardId(null);
    setShakingBoardId(null);
    isDraggingActiveRef.current = false;
  };

  // ── Move Board state ──
  const [moveBoardId, setMoveBoardId] = useState(null);

  // ── Toolbar: search / filter / sort (editorial toolbar, mirrors Inventory) ──
  const [searchQuery, setSearchQuery] = useState('');
  // Mobile: the search rests as a magnifier on the controls row and expands to
  // the typing line on tap (desktop always shows the full field).
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef(null);
  const [activeFilters, setActiveFilters] = useState({ priority: [], state: [], assignment: [], source: [] });
  const [sortBy, setSortBy] = useState(DEFAULT_SORT);
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const filterPanelRef = useRef(null);
  const sortMenuRef = useRef(null);

  const SORT_OPTIONS = [
    { value: 'due-asc', label: 'Due date (soonest)' },
    { value: 'due-desc', label: 'Due date (latest)' },
    { value: 'priority', label: 'Priority (high first)' },
    { value: 'title-asc', label: 'Title (A \u2192 Z)' },
    { value: 'created-desc', label: 'Recently added' },
  ];
  const currentSortLabel = SORT_OPTIONS?.find(o => o?.value === sortBy)?.label || 'Sort';

  const PRIORITY_OPTIONS = [
    { value: 'high', label: 'High', swatch: '#C0453C' },
    { value: 'medium', label: 'Medium', swatch: '#C08A2E' },
    { value: 'low', label: 'Low', swatch: '#4F8A5B' },
    { value: 'none', label: 'None', swatch: '#C9CED6' },
  ];
  const STATE_OPTIONS = [
    { value: 'open', label: 'Open' },
    { value: 'completed', label: 'Completed' },
    { value: 'overdue', label: 'Overdue' },
    { value: 'today', label: 'Due today' },
    { value: 'nodate', label: 'No due date' },
  ];
  const ASSIGNMENT_OPTIONS = [
    { value: 'mine', label: 'Assigned to me' },
    { value: 'others', label: 'Assigned to others' },
    { value: 'unassigned', label: 'Unassigned' },
  ];
  const SOURCE_OPTIONS = [
    { value: 'rotation', label: 'Recurring duty' },
    { value: 'manual', label: 'Added manually' },
  ];
  const FILTER_GROUPS = [
    { key: 'priority', label: 'Priority', options: PRIORITY_OPTIONS },
    { key: 'state', label: 'Status', options: STATE_OPTIONS },
    { key: 'assignment', label: 'Assignment', options: ASSIGNMENT_OPTIONS },
    { key: 'source', label: 'Source', options: SOURCE_OPTIONS },
  ];

  const toggleFilter = (groupKey, value) => {
    setActiveFilters(prev => {
      const current = prev?.[groupKey] || [];
      const next = current?.includes(value)
        ? current?.filter(v => v !== value)
        : [...current, value];
      return { ...prev, [groupKey]: next };
    });
  };
  const clearFilters = () => setActiveFilters({ priority: [], state: [], assignment: [], source: [] });

  // Flattened chips for the active-filter row under the toolbar
  const activeFilterChips = FILTER_GROUPS?.flatMap(g =>
    (activeFilters?.[g?.key] || [])?.map(v => ({
      groupKey: g?.key,
      value: v,
      label: g?.options?.find(o => o?.value === v)?.label || v,
    }))
  );
  const hasActiveFilters = activeFilterChips?.length > 0;
  // True when the empty states should read "nothing matched" rather than "nothing here".
  const hasToolbarQuery = hasActiveFilters || !!searchQuery?.trim();

  // Close the filter panel / sort menu on an outside click
  useEffect(() => {
    if (!showFilterPanel && !showSortMenu) return undefined;
    const onDocDown = (e) => {
      if (showFilterPanel && filterPanelRef?.current && !filterPanelRef?.current?.contains(e?.target)) {
        setShowFilterPanel(false);
      }
      if (showSortMenu && sortMenuRef?.current && !sortMenuRef?.current?.contains(e?.target)) {
        setShowSortMenu(false);
      }
    };
    document?.addEventListener('mousedown', onDocDown);
    return () => document?.removeEventListener('mousedown', onDocDown);
  }, [showFilterPanel, showSortMenu]);

  // Handle Move Board: reorder to a specific position
  const handleMoveBoard = useCallback((boardId, targetIndex) => {
    const currentIds = orderedBoards?.map(b => b?.id);
    const fromIndex = currentIds?.indexOf(boardId);
    if (fromIndex === -1 || fromIndex === targetIndex) { setMoveBoardId(null); return; }
    const newOrder = arrayMove(currentIds, fromIndex, targetIndex);
    setBoardOrder(newOrder);
    const deptKey = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : 'all';
    saveBoardOrder(currentUserId, deptKey, newOrder);
    if (activeTenantId && currentUserId) {
      saveBoardOrderToSupabase(currentUserId, activeTenantId, newOrder)?.then(ok => {
        if (!ok) {
          setBoardOrder(currentIds);
          saveBoardOrder(currentUserId, deptKey, currentIds);
          showToast('Could not save board order. Please try again.', 'error');
        }
      });
    }
    setMoveBoardId(null);
    setShowBoardMenu(null);
  }, [orderedBoards, _effectiveDeptId, currentUserId, activeTenantId]);

  // ── SortableBoardWrapper: makes a board card draggable via dnd-kit ──
  // Drag activates from any non-interactive part of the card.
  const SortableBoardWrapper = ({ id, children }) => {
    const {
      attributes,
      listeners,
      setNodeRef,
      transform,
      transition,
      isDragging,
    } = useSortable({ id });

    const style = {
      transform: CSS?.Transform?.toString(transform),
      transition,
      opacity: isDragging ? 0.4 : 1,
      zIndex: isDragging ? 999 : undefined,
    };

    // Pass listeners down via render prop so the drag handle can be placed
    // precisely on the board header (non-interactive area only)
    return (
      <div
        ref={setNodeRef}
        className="tj-boardwrap"
        style={style}
        {...attributes}
      >
        {typeof children === 'function' ? children(listeners) : children}
      </div>
    );
  };

  const handleCreateBoard = () => {
    if (!newBoardName?.trim()) return;
    const userId = currentUserId;
    const deptId = departmentFilter?.id && departmentFilter?.id !== 'ALL' ? departmentFilter?.id : null;
    const newBoard = {
      id: `board-${Date.now()}`, name: newBoardName, description: newBoardDescription,
      color: '#3B82F6', department: deptId || 'General', department_id: deptId,
      members: [], created_by: userId, createdAt: new Date()?.toISOString(),
      // Crew can only ever make a personal list, so the flag is forced on for
      // them rather than left to a toggle they could turn off and then be
      // refused on save.
      is_private: newBoardPrivate || isCrew(effectiveTier),
    };
    const updatedBoards = [...boards, newBoard];
    setBoards(updatedBoards); saveBoards(updatedBoards);
    // A board is only on your page once it is in your order, so the one you
    // just made has to be put there — otherwise creating a board would appear
    // to do nothing at all.
    const nextOrder = [...(boardOrder || []), newBoard?.id];
    setBoardOrder(nextOrder);
    saveBoardOrder(userId, deptId || 'all', nextOrder);
    // Persist to Supabase
    if (activeTenantId) {
      saveBoardToSupabase(newBoard, activeTenantId, deptId, newBoardName);
      saveBoardOrderToSupabase(userId, activeTenantId, nextOrder);
    }
    setNewBoardName(''); setNewBoardDescription('');
    setNewBoardPrivate(false); setShowCreateBoard(false);
  };

  const handleDeleteBoard = (boardId) => {
    const updatedBoards = boards?.filter(b => b?.id !== boardId);
    setBoards(updatedBoards); saveBoards(updatedBoards); setShowBoardMenu(null);
    // Remove from Supabase
    if (activeTenantId) {
      deleteBoardFromSupabase(boardId, activeTenantId);
    }
  };

  // canEditBoardTitle is derived from _canRenameBoard (declared above in permission flags block)

  const handleBoardTitleClick = (board) => {
    if (!canEditBoardTitle) return;
    setEditingBoardId(board?.id);
    // Use department-scoped name if available, else fall back to board.name
    const deptId = departmentFilter?.id && departmentFilter?.id !== 'ALL' ? departmentFilter?.id : null;
    const scopedName = deptId && board?.names?.[deptId] ? board?.names?.[deptId] : (board?.name || 'Board');
    setEditingBoardName(scopedName);
  };

  const handleBoardTitleSave = (boardId) => {
    const trimmed = editingBoardName?.trim();
    if (!trimmed) { setEditingBoardId(null); return; }
    const deptId = departmentFilter?.id && departmentFilter?.id !== 'ALL' ? departmentFilter?.id : null;
    const updatedBoards = boards?.map(b => {
      if (b?.id !== boardId) return b;
      if (deptId) {
        // Store name scoped to this department
        return { ...b, names: { ...(b?.names || {}), [deptId]: trimmed } };
      }
      // No specific department (ALL view): update the base name
      return { ...b, name: trimmed };
    });
    setBoards(updatedBoards);
    saveBoards(updatedBoards);
    // Persist to Supabase so all users see the updated name
    const targetBoard = boards?.find(b => b?.id === boardId);
    if (targetBoard && activeTenantId) {
      saveBoardToSupabase(targetBoard, activeTenantId, deptId, trimmed);
    }
    setEditingBoardId(null);
  };

  const handleBoardTitleKeyDown = (e, boardId) => {
    if (e?.key === 'Enter') { e?.preventDefault(); handleBoardTitleSave(boardId); }
    if (e?.key === 'Escape') { setEditingBoardId(null); }
  };

  // Build dropdown options based on tier
  const buildDeptDropdownOptions = () => {
    if (!departments || departments?.length === 0) return [];
    if (isCommand(effectiveTier)) {
      return [
        { id: 'ALL', label: 'All' },
        ...(departments || [])?.map(d => ({ id: d?.id, label: d?.name }))
      ];
    }
    if (isChief(effectiveTier)) {
      // CHIEF: own dept first, then others (view-only)
      const ownDept = departments?.find(d => d?.id === userDepartmentId);
      const otherDepts = (departments || [])?.filter(d => d?.id !== userDepartmentId);
      return [
        ...(ownDept ? [{ id: ownDept?.id, label: ownDept?.name }] : []),
        ...(otherDepts || [])?.map(d => ({ id: d?.id, label: d?.name, viewOnly: true }))
      ];
    }
    // HOD, CREW, VIEW_ONLY: only own department (dropdown disabled)
    const ownDept = departments?.find(d => d?.id === userDepartmentId);
    return ownDept ? [{ id: ownDept?.id, label: ownDept?.name }] : [];
  };

  const deptDropdownOptions = buildDeptDropdownOptions();
  // Only COMMAND and CHIEF can toggle department
  const canToggleDept = isCommand(effectiveTier) || isChief(effectiveTier);

  const handleDeptSelect = (opt) => {
    setDepartmentFilter({ id: opt?.id, label: opt?.label });
    setShowDeptDropdown(false);
  };

  const handleCreateTask = async (taskData) => {
    const userId = currentUserId;
    const isValidUUID = (val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i?.test(val);

    // Determine board_id: prefer boardId, then board field
    const boardId = taskData?.boardId || taskData?.board || null;
    // Determine department_id
    let departmentId = taskData?.department_id || taskData?.department || null;
    // Determine assigned_to
    const assignedTo = taskData?.assigned_to || taskData?.assignees?.[0] || null;
    // Determine status
    const jobStatus = taskData?.status || 'active';
    // The team this job is sent to (band model). `targetDepartmentId` is the
    // current field; `pendingForDepartment` is the legacy name.
    const rawTarget = taskData?.targetDepartmentId ?? taskData?.pendingForDepartment ?? null;
    const crossDeptTarget = rawTarget && isValidUUID(rawTarget) ? rawTarget : null;

    // If the job already has a supabase_id, it was saved directly to Supabase
    // (e.g. from ComprehensiveJobModal). Just add to local state and refresh.
    if (taskData?.supabase_id || (taskData?.id && isValidUUID(taskData?.id) && !taskData?.id?.startsWith('card-'))) {
      const supabaseId = taskData?.supabase_id || taskData?.id;
      const newCard = {
        ...taskData,
        id: supabaseId,
        supabase_id: supabaseId,
        type: 'task',
        board: boardId,
        boardId: boardId,
        status: jobStatus,
        department: departmentId,
        department_id: departmentId,
        assigned_to: assignedTo,
      };
      const updatedCards = [...cards, newCard];
      setCards(updatedCards); saveCards(updatedCards);
      setShowCreateCard(null); setShowCreateCardBoardId(null);
      fetchJobsFromSupabase(departmentFilter);
      return;
    }

    const optimisticId = `card-${Date.now()}`;
    const newCard = {
      ...taskData,
      id: optimisticId,
      type: 'task',
      board: boardId,
      boardId: boardId,
      status: jobStatus,
      department: departmentId,
      department_id: departmentId,
      target_department_id: crossDeptTarget,
      source_department_id: crossDeptTarget ? departmentId : null,
      assigned_to: assignedTo,
      notes: taskData?.notes || [],
      attachments: taskData?.attachments || [],
      activity: taskData?.activity || [],
      checklist: taskData?.checklist || []
    };
    const updatedCards = [...cards, newCard];
    setCards(updatedCards); saveCards(updatedCards);
    setShowCreateCard(null); setShowCreateCardBoardId(null);
    if (taskData?.assignees?.length > 0) {
      notifyJobAssigned({
        assigneeIds: taskData?.assignees,
        jobTitle: taskData?.title,
        jobId: newCard?.id,
        dueDate: taskData?.dueDate,
        actorId: userId,
      });
    }

    // Save to Supabase
    if (activeTenantId && userId) {
      try {
        const insertPayload = {
          tenant_id: activeTenantId,
          title: taskData?.title,
          description: taskData?.description || null,
          created_by: userId,
          status: jobStatus,
          priority: taskData?.priority || null,
          is_private: taskData?.isPrivate || taskData?.private || false,
          assigned_to: assignedTo && isValidUUID(assignedTo) ? assignedTo : null,
          // Cross-department (band model): target_department_id is the team the
          // job was sent to; source_department_id is the sender's own dept (=
          // the job's department_id), so the sender keeps it on their board
          // while it also shows in the target team's "From other teams" band.
          target_department_id: crossDeptTarget,
          source_department_id: crossDeptTarget ? (departmentId && isValidUUID(departmentId) ? departmentId : null) : null,
          metadata: taskData?.metadata || [],
        };
        if (boardId && isValidUUID(boardId)) insertPayload.board_id = boardId;
        if (departmentId && isValidUUID(departmentId)) insertPayload.department_id = departmentId;
        if (taskData?.dueDate) insertPayload.due_date = taskData?.dueDate;
        // Private jobs must name their owner (check_private_job_visibility).
        if (insertPayload.is_private) insertPayload.visible_to_user_id = userId;

        const { data: insertedJob, error: insertError } = await insertJobRow(insertPayload);
        if (insertError) {
          console.warn('[handleCreateTask] Supabase insert error:', insertError);
          // Keep optimistic card but mark it as local-only
        } else if (insertedJob?.id) {
          const reconciledCards = updatedCards?.map(c =>
            c?.id === optimisticId ? { ...c, supabase_id: insertedJob?.id, id: insertedJob?.id } : c
          );
          setCards(reconciledCards); saveCards(reconciledCards);
        }
      } catch (err) {
        console.warn('[handleCreateTask] Unexpected error saving to Supabase:', err);
      }
    }

    // Refresh from Supabase to get the latest state
    fetchJobsFromSupabase(departmentFilter);
  };

  const handleCreateDutySet = (dutySetData) => {
    const newDutySet = { ...dutySetData, id: `dutyset-${Date.now()}`, type: 'dutyset', status: 'pending' };
    const updatedCards = [...cards, newDutySet];
    setCards(updatedCards); saveCards(updatedCards);
    setShowCreateCard(null); setShowCreateCardBoardId(null);
  };

  // Complete a job: mark as completed with strikethrough (stays on card until next day)
  // Stock moving is a real-world consequence, so it is said out loud rather
  // than happening quietly in the background — including the two cases worth
  // knowing about: the shelf could not cover it, and a size-tracked item that
  // has to be adjusted by hand.
  const reportStockMoves = (moved, consumed) => {
    if (!moved?.length) return;
    const refused = moved?.filter(m => m?.refused);
    const short = moved?.filter(m => m?.shortfall > 0);
    const real = moved?.filter(m => m?.moved > 0);

    if (real?.length > 0) {
      const what = real?.map(m => `${m?.moved} ${m?.name}`)?.join(', ');
      showToast(consumed ? `Stock updated — used ${what}.` : `Stock restored — put back ${what}.`, 'success');
    }
    short?.forEach(m => showToast(
      `${m?.name} only had ${m?.moved} left, so ${m?.shortfall} more is unaccounted for.`,
      'warning',
    ));
    // The only refusal left: a size-tracked item whose link never said which
    // size. Nothing moved, and the fix is one field on the link.
    refused?.forEach(m => showToast(
      `${m?.name} is tracked by size — set the size on the link and nothing was taken off the shelf.`,
      'warning',
    ));
  };

  // Guards against rolling the same job forward twice in a session (ticking it,
  // un-ticking, ticking again shouldn't make two copies).
  const recurrenceSpawnedRef = useRef(new Set());

  // When a repeating job is completed, create its next occurrence: a fresh copy
  // of the same job dated to the next time it is due. Rotation/duty-set jobs are
  // regenerated by the rotation system, so they are left alone here.
  const spawnNextOccurrence = async (job) => {
    if (!job || !isRepeating(job?.recurrence)) return;
    if (job?.source === 'rotation' || rotationAssignmentIdOf(job)) return;
    const baseKey = job?.supabase_id || job?.id;
    if (recurrenceSpawnedRef.current.has(baseKey)) return;
    const baseDue = job?.dueDate || job?.due_date || null;
    const nextISO = nextDueDate(job?.recurrence, baseDue);
    if (!nextISO || !activeTenantId) return;
    recurrenceSpawnedRef.current.add(baseKey);

    const assignees = (Array.isArray(job?.assignees)
      ? job?.assignees
      : (job?.assigned_to ? [job?.assigned_to] : []))
      ?.filter(id => id && isValidUUID(id));
    const deptId = job?.department_id || job?.department || null;
    const boardId = job?.board || job?.board_id || null;

    const payload = {
      tenant_id: activeTenantId,
      title: job?.title,
      description: job?.description || null,
      created_by: job?.created_by || currentUserId,
      status: 'OPEN',
      priority: job?.priority || null,
      recurrence: job?.recurrence,
      due_date: nextISO,
      assigned_to: assignees?.[0] || null,
      assignees: assignees || [],
      labels: Array.isArray(job?.labels) ? job?.labels : [],
      is_private: !!job?.is_private,
      visible_to_user_id: job?.is_private ? (job?.created_by || currentUserId) : null,
      target_department_id: (job?.target_department_id && isValidUUID(job?.target_department_id)) ? job?.target_department_id : null,
      source_department_id: (job?.source_department_id && isValidUUID(job?.source_department_id)) ? job?.source_department_id : null,
      metadata: [],
    };
    if (deptId && isValidUUID(deptId)) payload.department_id = deptId;
    if (boardId && isValidUUID(boardId)) payload.board_id = boardId;

    const { data: inserted, error } = await insertJobRow(payload);
    if (error) {
      recurrenceSpawnedRef.current.delete(baseKey);
      console.warn('[TeamJobs] Could not create the next occurrence:', error);
      return;
    }
    if (inserted?.id) {
      const card = {
        ...payload,
        id: inserted?.id, supabase_id: inserted?.id, type: 'task',
        status: 'pending', board: boardId || null, department: deptId || null,
        dueDate: nextISO, createdAt: inserted?.created_at || new Date()?.toISOString(),
        notes: [], attachments: [], activity: [], checklist: [], archived: false,
      };
      setSupabaseJobs(prev => [card, ...(prev || [])]);
      showToast(`Repeat set — next one due ${isoToUK(nextISO)}.`, 'success');
    }
  };

  // The stock-consuming links a completion would actually move: marked Uses,
  // a real quantity, not already taken, and (for size-tracked kit) a size set.
  const pendingUsesLinks = async (job) => {
    if (!job || !activeTenantId) return [];
    try {
      const links = await loadJobLinks({ job, tenantId: activeTenantId });
      return (links || [])
        .filter(l => l?.kind === INVENTORY && l?.purpose === USES && l?.qty > 0
          && !l?.consumedAt && (!isVariantItem(l?.item) || !!l?.size))
        .map(l => ({ name: l?.name, qty: l?.qty, size: l?.size || null, unit: l?.item?.unit || null }));
    } catch { return []; }
  };

  // Completing a job can take real stock off the shelf, so when it would,
  // confirm first. Uncompleting (which returns stock) never needs a prompt.
  const completeWithStockGuard = async (job, proceed) => {
    if (!job || job?.status === 'completed') { proceed(); return; }
    const links = await pendingUsesLinks(job);
    if (links.length > 0) { setStockConfirm({ links, proceed }); return; }
    proceed();
  };

  const handleCompleteJob = async (jobId, e) => {
    if (e) e?.stopPropagation();
    if (completingJobId === jobId) return;
    setCompletingJobId(jobId);

    const job = cards?.find(c => c?.id === jobId) || supabaseJobs?.find(c => c?.id === jobId);
    if (!job) { setCompletingJobId(null); return; }

    const userId = currentUserId;
    const completedAt = new Date()?.toISOString();

    // Toggle: if already completed, unmark it
    const newStatus = job?.status === 'completed' ? 'pending' : 'completed';

    // If un-ticking a job, remove it from hiddenCompletedIds so it becomes visible again
    if (newStatus === 'pending') {
      setHiddenCompletedIds(prev => {
        const next = new Set(prev);
        next?.delete(jobId);
        if (job?.supabase_id) next?.delete(job?.supabase_id);
        persistHiddenIds(next);
        return next;
      });
    }

    const updatedCards = cards?.map(c =>
      c?.id === jobId
        ? { ...c, status: newStatus, completedBy: newStatus === 'completed' ? userId : null, completedAt: newStatus === 'completed' ? completedAt : null }
        : c
    );
    setCards(updatedCards);
    saveCards(updatedCards);

    // Also update supabaseJobs so mergedCards reflects the change immediately
    // (rotation jobs live in supabaseJobs and would otherwise override the cards update)
    setSupabaseJobs(prev => prev?.map(j =>
      j?.id === jobId
        ? { ...j, status: newStatus, completedBy: newStatus === 'completed' ? userId : null, completedAt: newStatus === 'completed' ? completedAt : null }
        : j
    ));

    // Sync to Supabase
    const supabaseId = job?.supabase_id || (job?.id?.includes('-') && !job?.id?.startsWith('card-') ? job?.id : null);
    if (supabaseId && activeTenantId) {
      try {
        const { error } = await updateJobRow(supabaseId, activeTenantId, {
          status: newStatus,
          completed_at: newStatus === 'completed' ? completedAt : null,
          completed_by: newStatus === 'completed' ? userId : null,
          completion_date: newStatus === 'completed' ? completedAt?.split('T')?.[0] : null,
          updated_at: new Date()?.toISOString(),
        }, 'Completing a job');
        if (error) console.warn('Failed to sync completion to Supabase:', error);
        logActivity({
          job, tenantId: activeTenantId,
          kind: newStatus === 'completed' ? 'completed' : 'reopened',
          summary: newStatus === 'completed' ? 'marked the job complete' : 'reopened the job',
          userId: currentUserId, userName: myDisplayName,
        });
      } catch (err) {
        console.warn('Failed to sync completion to Supabase:', err);
      }
    }

    // A duty set job IS its task list, so ticking the job ticks the round:
    // nobody wants to work through eighteen boxes and then tick the job as
    // well. Reopening undoes only the ticks completion made — a task the
    // person ticked on the round, and every note, stays exactly as it was.
    if (rotationAssignmentIdOf(job) && activeTenantId) {
      try {
        if (newStatus === 'completed') {
          await tickAllDutyTasks({ job, tenantId: activeTenantId, userId, auto: true });
        } else {
          await clearAutoDutyTasks({ job });
        }
      } catch (err) {
        console.warn('[TeamJobs] Failed to sync duty set ticks:', err);
      }
    }

    // Parts a job uses come off the shelf when it is done, and go back if it
    // is reopened. Quantities the crew never set move nothing.
    if (activeTenantId) {
      try {
        const moved = newStatus === 'completed'
          ? await consumeJobLinks({ job, tenantId: activeTenantId, userId })
          : await restoreJobLinks({ job, tenantId: activeTenantId, userId });
        reportStockMoves(moved, newStatus === 'completed');
        // Record what came off (or went back on) the shelf in the job's history.
        (Array.isArray(moved) ? moved : [])?.forEach(m => {
          if (!m?.moved) return;
          logActivity({
            job, tenantId: activeTenantId, kind: 'stock', field: 'links',
            summary: newStatus === 'completed'
              ? `used ${m.moved} × ${m.name} from stock`
              : `returned ${m.moved} × ${m.name} to stock`,
            userId: currentUserId, userName: myDisplayName,
          });
        });
      } catch (err) {
        console.warn('[TeamJobs] Failed to move stock for this job:', err);
      }
    }

    // A repeating job rolls on: completing it schedules the next occurrence.
    if (newStatus === 'completed' && isRepeating(job?.recurrence)) {
      try { await spawnNextOccurrence(job); }
      catch (err) { console.warn('[TeamJobs] Failed to schedule the next occurrence:', err); }
    }

    setCompletingJobId(null);
  };

  const handleCompleteTask = (cardId, completedBy) => {
    const updatedCards = cards?.map(c =>
      c?.id === cardId ? { ...c, status: 'completed', completedBy, completedAt: new Date()?.toISOString() } : c
    );
    setCards(updatedCards);
    saveCards(updatedCards);

    // Sync to Supabase for rotation jobs and any job with a supabase_id
    const job = cards?.find(c => c?.id === cardId) || supabaseJobs?.find(c => c?.id === cardId);
    const supabaseId = job?.supabase_id || (job?.id?.includes('-') && !job?.id?.startsWith('card-') ? job?.id : null);
    if (supabaseId && activeTenantId) {
      const completedAt = new Date()?.toISOString();
      const userId = currentUserId || completedBy;
      updateJobRow(supabaseId, activeTenantId, {
        status: 'completed',
        completed_at: completedAt,
        completed_by: userId,
        completion_date: completedAt?.split('T')?.[0],
        updated_at: new Date()?.toISOString(),
      }, 'Completing a job')
        ?.then(({ error }) => {
          if (error) console.warn('[TeamJobs] Failed to sync completion to Supabase:', error);
        });
      logActivity({
        job, tenantId: activeTenantId, kind: 'completed', summary: 'marked the job complete',
        userId: currentUserId, userName: myDisplayName,
      });
    }

    // Same as the card checkbox: completing a duty set job ticks its round.
    if (job && rotationAssignmentIdOf(job) && activeTenantId) {
      tickAllDutyTasks({
        job,
        tenantId: activeTenantId,
        userId: currentUserId || completedBy,
        auto: true,
      })?.catch(err => console.warn('[TeamJobs] Failed to tick duty set on completion:', err));
    }

    if (job && activeTenantId) {
      consumeJobLinks({
        job,
        tenantId: activeTenantId,
        userId: currentUserId || completedBy,
      })
        ?.then(moved => reportStockMoves(moved, true))
        ?.catch(err => console.warn('[TeamJobs] Failed to move stock for this job:', err));
    }

    // A repeating job rolls on when completed from the drawer too.
    if (job && isRepeating(job?.recurrence)) {
      spawnNextOccurrence(job)
        ?.catch(err => console.warn('[TeamJobs] Failed to schedule the next occurrence:', err));
    }
  };

  const handleCardClick = (card) => { setSelectedCard(card); };


  // The detail modal calls onUpdate(cardId, patch) — a partial, never a whole
  // card. This was written for a whole card, so `updatedCard?.id` was undefined,
  // no card ever matched, and selectedCard was set to the id string: every edit
  // made through the detail modal silently did nothing. It takes the pair now,
  // and writes the fields that have columns through to Supabase so a change
  // survives a refresh instead of living in this tab's memory.
  const handleCardUpdate = async (cardId, patch) => {
    if (!cardId || !patch) return;

    const existing = cards?.find(c => c?.id === cardId)
      || supabaseJobs?.find(c => c?.id === cardId)
      || (selectedCard?.id === cardId ? selectedCard : null);

    const merged = { ...(existing || { id: cardId }), ...patch };
    // assignees and assigned_to are two views of the same thing; keep them in step
    if (Object.prototype.hasOwnProperty.call(patch, 'assignees')) {
      merged.assignees = patch?.assignees || [];
      merged.assigned_to = patch?.assignees?.[0] || null;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'department')) {
      merged.department_id = patch?.department || null;
    }
    // Sending a job to another team: target = that team, source = the job's own
    // (creator's) department. We leave cross_dept_status alone — it is governed
    // by a CHECK constraint for the (unused) accept/reject flow, and the band
    // keys off target_department_id, not that status.
    if (Object.prototype.hasOwnProperty.call(patch, 'target_department_id')) {
      const tid = patch?.target_department_id || null;
      merged.target_department_id = tid;
      merged.source_department_id = tid ? (merged?.department_id || existing?.department_id || null) : null;
    }

    const updatedCards = cards?.map(c => (c?.id === cardId ? { ...c, ...merged } : c));
    setCards(updatedCards);
    saveCards(updatedCards);
    setSupabaseJobs(prev => prev?.map(j => (j?.id === cardId ? { ...j, ...merged } : j)));
    setSelectedCard(prev => (prev?.id === cardId ? merged : prev));

    const supabaseId = merged?.supabase_id
      || (String(cardId)?.includes('-') && !String(cardId)?.startsWith('card-') ? cardId : null);
    if (!supabaseId || !activeTenantId) return;

    // Only the fields team_jobs actually has. Checklist and notes have no
    // columns yet, so they stay local rather than failing the whole update —
    // PostgREST rejects an update naming a column it does not know.
    const row = { updated_at: new Date()?.toISOString() };
    if ('labels' in patch) row.labels = Array.isArray(patch?.labels) ? patch?.labels : [];
    if ('photos' in patch) row.photos = Array.isArray(patch?.photos) ? patch?.photos : [];
    if ('title' in patch) row.title = patch?.title || null;
    if ('description' in patch) row.description = patch?.description || null;
    if ('priority' in patch) row.priority = patch?.priority || null;
    if ('recurrence' in patch) row.recurrence = patch?.recurrence || null;
    if ('dueDate' in patch) row.due_date = patch?.dueDate || null;
    if ('assignees' in patch) {
      // The array is the full list; assigned_to stays its head, because every
      // board filter, the rota and the notification helpers read that column.
      const list = (patch?.assignees || [])?.filter(id => id && isValidUUID(id));
      row.assignees = list;
      row.assigned_to = list?.[0] || null;
    }
    if ('department' in patch && patch?.department && isValidUUID(patch?.department)) {
      row.department_id = patch?.department;
    }
    if ('target_department_id' in patch) {
      const tid = patch?.target_department_id;
      row.target_department_id = (tid && isValidUUID(tid)) ? tid : null;
      row.source_department_id = row.target_department_id
        ? ((merged?.department_id && isValidUUID(merged?.department_id)) ? merged?.department_id : null)
        : null;
    }
    if (Object.keys(row)?.length === 1) return; // nothing but the timestamp

    try {
      const { error } = await updateJobRow(supabaseId, activeTenantId, row, 'A job edit');
      if (error) throw error;
      // Record what changed for the job's history (best-effort; never blocks).
      const entries = buildActivitySummaries({
        patch,
        before: existing,
        members: teamMembers,
        departments,
        formatDate: (d) => isoToUK(String(d).split('T')[0]),
      });
      entries.forEach(e => logActivity({
        job: merged,
        tenantId: activeTenantId,
        kind: e.kind,
        field: e.field,
        summary: e.summary,
        detail: e.detail,
        userId: currentUserId,
        userName: myDisplayName,
      }));
    } catch (err) {
      console.warn('[TeamJobs] Failed to save job change:', err);
      showToast('That change did not save. Check your connection and try again.', 'error');
    }
  };

  const handleCardDelete = (cardId) => {
    const updatedCards = cards?.filter(c => c?.id !== cardId);
    setCards(updatedCards); saveCards(updatedCards); setSelectedCard(null);
  };

  // Merge supabaseJobs into cards: supabase jobs take precedence by supabase_id
  const mergedCards = React.useMemo(() => {
    const safeCards = Array.isArray(cards) ? cards : [];
    if (supabaseJobs?.length === 0) return safeCards;
    const supabaseIds = new Set(supabaseJobs?.map(j => j?.supabase_id));
    // Keep ONLY local-only cards that have NO supabase_id (truly local, never saved to Supabase)
    // Exclude any local card that has a supabase_id — those are managed by Supabase and
    // must not bleed through when the department filter changes
    const localOnly = safeCards?.filter(c => !c?.supabase_id || !supabaseIds?.has(c?.supabase_id));
    return [...supabaseJobs, ...localOnly];
  }, [supabaseJobs, cards]);

  // A board card shows a small strip of the job's first few photos. Signing a
  // private-bucket URL is a network call, so the shown photos across every
  // visible card are signed together in one batch and kept in a path→url map.
  const CARD_PHOTO_MAX = 3;
  const [photoThumbs, setPhotoThumbs] = useState(() => new Map());
  const shownPhotoKey = (mergedCards || [])
    .map(c => (Array.isArray(c?.photos) ? c.photos.slice(0, CARD_PHOTO_MAX).join(',') : ''))
    .filter(Boolean)
    .join('|');
  useEffect(() => {
    const shown = [...new Set((mergedCards || [])
      .flatMap(c => (Array.isArray(c?.photos) ? c.photos.slice(0, CARD_PHOTO_MAX) : [])))];
    if (shown.length === 0) { setPhotoThumbs(new Map()); return undefined; }
    let alive = true;
    signJobPhotos(shown).then(m => { if (alive) setPhotoThumbs(m); });
    return () => { alive = false; };
    // shownPhotoKey captures the exact set of shown photos to re-sign on change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownPhotoKey]);

  // Tapping a card's thumbnail opens the photos full-screen, without opening the
  // job. All of that job's photos are signed on open so you can page through them.
  const [lightbox, setLightbox] = useState(null); // { urls: [], index }
  const openPhotoLightbox = async (job, startIndex = 0) => {
    const paths = Array.isArray(job?.photos) ? job.photos : [];
    if (!paths.length) return;
    const m = await signJobPhotos(paths);
    const urls = paths.map(p => m.get(p) || photoThumbs.get(p)).filter(Boolean);
    if (urls.length) setLightbox({ urls, index: Math.min(startIndex, urls.length - 1) });
  };
  const lightboxStep = (dir) => setLightbox(lb => {
    if (!lb) return lb;
    const n = lb.urls.length;
    return { ...lb, index: (lb.index + dir + n) % n };
  });
  useEffect(() => {
    if (!lightbox) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightbox(null);
      else if (e.key === 'ArrowLeft') lightboxStep(-1);
      else if (e.key === 'ArrowRight') lightboxStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  // Open the job named in ?job= once the lists have it, then drop the param so
  // a refresh or a back does not keep reopening the same pane. Runs once per
  // id: openedFromUrl remembers which one has been honoured.
  //
  // Deliberately BELOW mergedCards. This effect names it in its dependency
  // array, and a dependency array is built during render — sitting above the
  // const meant reading it in its temporal dead zone, which took the whole
  // page down with "Cannot access 'mergedCards' before initialization".
  // ── Open one board on its own ──────────────────────────────────
  // ?board=<key> narrows the strip to a single column. Every column carries a
  // key (board:<id>, mine:<dept>, open:<dept>) and the others are simply not
  // rendered, so a focused board gets the whole width instead of being one of
  // six things to scroll past. In the URL so it survives a refresh and the
  // back button takes you out of it.
  const focusKey = searchParams?.get('board') || null;
  const colClass = (key) => (focusKey && key !== focusKey ? 'tj-col is-hidden' : 'tj-col');
  const focusBoard = (key) => {
    const next = new URLSearchParams(searchParams);
    next.set('board', key);
    setSearchParams(next);
  };
  const clearFocus = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('board');
    setSearchParams(next);
  };
  // The Anytime band (undated jobs) in the expanded-board list is collapsed by
  // default so it never pushes today down.
  // Which columns have their Anytime band expanded. Keyed per column so opening
  // one board's undated pile does not open every other board's at once. Starts
  // empty — Anytime is collapsed by default, on the kanban and when expanded.
  const [anytimeOpenKeys, setAnytimeOpenKeys] = useState(() => new Set());
  const isAnytimeOpen = (key) => anytimeOpenKeys?.has(key);
  const toggleAnytime = (key) => setAnytimeOpenKeys((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // Completed-today band: collapsed by default (done work is reference, not the
  // live list), keyed per column so each board remembers its own state.
  const [completedOpenKeys, setCompletedOpenKeys] = useState(() => new Set());
  const isCompletedOpen = (key) => completedOpenKeys?.has(key);
  const toggleCompleted = (key) => setCompletedOpenKeys((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // With one board open the page has a whole empty half to its right, so the
  // job detail docks into it as part of the page rather than sliding over it.
  const hasSideRoom = useHasSideRoom();
  const detailDocked = !!focusKey && hasSideRoom;

  const openedFromUrl = useRef(null);
  useEffect(() => {
    const wanted = searchParams?.get('job');
    if (!wanted || openedFromUrl?.current === wanted) return;
    const match = mergedCards?.find(c => c?.id === wanted || c?.supabase_id === wanted);
    if (!match) return;                       // not loaded yet — try again next render
    openedFromUrl.current = wanted;
    setSelectedCard(match);
    const next = new URLSearchParams(searchParams);
    next.delete('job');
    setSearchParams(next, { replace: true });
    // searchParams/setSearchParams are stable enough for this one-shot
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, mergedCards]);

  const tasks = mergedCards?.filter(c => c?.type === 'task' || !c?.type);
  const dutySets = mergedCards?.filter(c => c?.type === 'dutyset');
  // Apply department filter client-side as a safety net so stale local cards
  // never appear in the wrong department column
  const allItems = [...tasks, ...dutySets]?.filter(item => {
    if (!departmentFilter && !_effectiveDeptId) return true;
    if (departmentFilter?.id === 'ALL') return true;
    // Always include jobs assigned to current user (they belong in My Jobs regardless of dept filter)
    const itemAssignedTo = item?.assigned_to ?? item?.assignedTo ?? (Array.isArray(item?.assignees) ? item?.assignees?.[0] : null);
    if (itemAssignedTo && (itemAssignedTo === me || itemAssignedTo === currentUserId)) return true;
    // Use _effectiveDeptId (falls back to userDepartmentId when filter not yet set)
    const filterDeptId = _effectiveDeptId;
    if (!filterDeptId) return true;
    // Items with no department_id: only show in 'ALL' view or if they have no supabase_id (purely local)
    if (!item?.department_id) return !item?.supabase_id;
    return item?.department_id === filterDeptId;
  });


  const today = new Date()?.toISOString()?.split('T')?.[0];
// replace with local date to avoid timezone mismatch where rotation jobs for "today" are excluded
  const todayLocal = (() => {
    const d = new Date();
    const y = d?.getFullYear();
    const m = String(d?.getMonth() + 1)?.padStart(2, '0');
    const day = String(d?.getDate())?.padStart(2, '0');
    return `${y}-${m}-${day}`;
  })();

  // ── Toolbar pipeline: search + filters + sort, applied to every column ──
  // Every list the boards render is passed through this so the search box,
  // filter chips and sort order act on the whole page, and the column counts
  // agree with what is actually listed.
  const jobDueDate = (item) => {
    const raw = item?.due_date ?? item?.dueDate ?? item?.due_date_str ?? null;
    return raw ? String(raw)?.split('T')?.[0] : null;
  };
  const jobAssignee = (item) => (
    item?.assigned_to ?? item?.assignedTo ?? (Array.isArray(item?.assignees) ? item?.assignees?.[0] : null) ?? null
  );
  const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

  const applyToolbar = useCallback((items) => {
    let out = items || [];
    const q = searchQuery?.trim()?.toLowerCase();
    if (q) {
      out = out?.filter(item => {
        const haystack = [
          item?.title, item?.name, item?.description,
          item?.priority, item?.source,
        ]?.filter(Boolean)?.join(' ')?.toLowerCase();
        return haystack?.includes(q);
      });
    }

    const { priority = [], state = [], assignment = [], source = [] } = activeFilters || {};

    if (priority?.length > 0) {
      out = out?.filter(item => priority?.includes(item?.priority || 'none'));
    }

    if (state?.length > 0) {
      out = out?.filter(item => {
        const completed = item?.status === 'completed';
        const due = jobDueDate(item);
        return state?.some(s2 => {
          if (s2 === 'open') return !completed;
          if (s2 === 'completed') return completed;
          if (s2 === 'overdue') return !completed && !!due && due < todayLocal;
          if (s2 === 'today') return !!due && due === todayLocal;
          if (s2 === 'nodate') return !due;
          return false;
        });
      });
    }

    if (assignment?.length > 0) {
      out = out?.filter(item => {
        const who = jobAssignee(item);
        return assignment?.some(a => {
          if (a === 'mine') return !!who && who === currentUserId;
          if (a === 'others') return !!who && who !== currentUserId;
          if (a === 'unassigned') return !who;
          return false;
        });
      });
    }

    if (source?.length > 0) {
      out = out?.filter(item => {
        const isRotation = item?.source === 'rotation';
        return source?.some(s3 => (s3 === 'rotation' ? isRotation : !isRotation));
      });
    }

    const sorted = [...(out || [])];
    sorted?.sort((a, b) => {
      if (sortBy === 'title-asc') {
        return String(a?.title || a?.name || '')?.localeCompare(String(b?.title || b?.name || ''));
      }
      if (sortBy === 'priority') {
        const ra = PRIORITY_RANK?.[a?.priority] ?? 3;
        const rb = PRIORITY_RANK?.[b?.priority] ?? 3;
        return ra - rb;
      }
      if (sortBy === 'created-desc') {
        return String(b?.createdAt || b?.created_at || '')?.localeCompare(String(a?.createdAt || a?.created_at || ''));
      }
      // due-asc / due-desc — jobs without a due date always sort last
      const da = jobDueDate(a);
      const db = jobDueDate(b);
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return sortBy === 'due-desc' ? db?.localeCompare(da) : da?.localeCompare(db);
    });
    return sorted;
  }, [searchQuery, activeFilters, sortBy, todayLocal, currentUserId]);

  // Open items: not archived, no board, due today or overdue — only jobs assigned to current user
  const openItems = allItems?.filter(item => {
    if (item?.archived === true) return false;
    // For rotation jobs: allow even if board is set (rotation jobs may have board_id from RPC)
    if (item?.board && item?.source !== 'rotation') return false;
    if (item?.status === 'completed') return false;
    // Must be assigned to current user — check assigned_to first (direct Supabase field), then assignees
    const assignedTo =
      item?.assigned_to ??
      item?.assignedTo ??
      (Array.isArray(item?.assignees) ? item?.assignees?.[0] : null);
    if (!assignedTo || assignedTo !== currentUserId) return false;
    // Completed-today jobs: skip due-date check (they already passed it when they were open)
    if (item?.status === 'completed') return true;
    // Resolve due date — support both snake_case and camelCase
    const rawDue =
      item?.due_date ??
      item?.dueDate ??
      item?.due_date_str ??
      null;
    const dueDate = rawDue ? String(rawDue)?.split('T')?.[0] : null;
    // No due date = always show (job is open and assigned to me)
    if (!dueDate) return true;
    // Only show if due today or overdue (applies to ALL jobs including rotation)
    if (dueDate > todayLocal) return false;
    // Resolve department id — support both snake_case and camelCase
    const itemDeptId =
      item?.department_id ??
      item?.departmentId ??
      null;
    // Include if dept matches OR if item has no dept (unassigned dept jobs still belong to user)
    if (itemDeptId && itemDeptId !== userDepartmentId) return false;
    return true;
  });

  // My Jobs: jobs assigned to current user, due today or overdue, still open (not completed)
  // Includes rotation jobs but only if due today
  const myJobsItemsRaw = allItems?.filter(item => {
    if (item?.archived === true) return false;
    // Allow completed jobs only if completed today (they stay visible until next day/refresh)
    if (item?.status === 'completed') {
      const completedDate = item?.completedAt ? item?.completedAt?.split('T')?.[0] : null;
      if (!completedDate || completedDate < todayLocal) return false;
      // Completed today — still need to pass the assignee check below
    }
    // Resolve assigned user — support both snake_case and camelCase (Rocket mapping inconsistency)
    // Anyone on the job, not just the first name. A job can carry several
    // assignees now, and the second one needs it on their list too.
    const onIt = Array.isArray(item?.assignees) && item?.assignees?.includes(me);
    const assignedTo = item?.assigned_to ?? item?.assignedTo ?? null;
    if (!onIt && assignedTo !== me) return false;
    // Completed-today jobs: skip due-date check (they already passed it when they were open)
    if (item?.status === 'completed') return true;
    // Resolve due date — support both snake_case and camelCase
    const rawDue =
      item?.due_date ??
      item?.dueDate ??
      item?.due_date_str ??
      null;
    const dueDate = rawDue ? String(rawDue)?.split('T')?.[0] : null;
    // No due date = always show (job is open and assigned to me)
    if (!dueDate) return true;
    // Future-dated jobs stay — they show under their own day marker (Tomorrow,
    // etc.) in the running list, so moving a job forward no longer hides it.
    // Rotation rounds are the one exception: they can pre-generate far ahead,
    // so a recurring job only appears once it is actually due.
    if (dueDate > todayLocal && item?.source === 'rotation') return false;
    // My jobs spans EVERY department, not just your own. A job is on your list
    // because it is assigned to you — whoever's team issued it. This is what
    // lets a job another team sends you land on your own My jobs rather than
    // hiding in a department you never look at.
    return true;
  });

  // Determine if user is viewing their own department or a different one
  const isViewingOwnDept = !departmentFilter?.id || departmentFilter?.id === userDepartmentId;

  // Open jobs for the currently selected department (used when viewing another dept)
  // Shows ALL open jobs for that dept due today or earlier (not just user's jobs)
  const openJobsForSelectedDeptRaw = allItems?.filter(item => {
    if (item?.archived === true) return false;
    if (item?.status === 'completed') {
      // Show completed-today jobs
      const completedDate = item?.completedAt ? item?.completedAt?.split('T')?.[0] : null;
      if (!completedDate || completedDate < todayLocal) return false;
    }
    // Must belong to the selected department
    const itemDeptId = item?.department_id ?? item?.departmentId ?? null;
    if (departmentFilter?.id && departmentFilter?.id !== 'ALL') {
      if (!itemDeptId || itemDeptId !== departmentFilter?.id) return false;
    }
    // Only jobs not on a board (unboarded open jobs)
    if (item?.board && item?.source !== 'rotation') return false;
    // Future-dated jobs stay — they appear under their day marker in the
    // running list. Only future rotation rounds are held back until due.
    const rawDue =
      item?.due_date ??
      item?.dueDate ??
      item?.due_date_str ??
      null;
    const dueDate = rawDue ? String(rawDue)?.split('T')?.[0] : null;
    if (dueDate && dueDate > todayLocal && item?.source === 'rotation') return false;
    return true;
  });

  const getBoardItemsRaw = (boardId) => {
    return allItems?.filter(item => {
      if (item?.board !== boardId || item?.archived) return false;
      // Hide completed jobs that have been refreshed away (user clicked Refresh or new day)
      if (item?.status === 'completed') {
        const itemId = item?.id;
        const supabaseId = item?.supabase_id;
        if (hiddenCompletedIds?.has(itemId) || (supabaseId && hiddenCompletedIds?.has(supabaseId))) return false;
      }
      return true;
    });
  };

  // Get open items for a specific department (used in ALL view)
  const getOpenItemsForDept = (deptId) => {
    return mergedCards?.filter(item => {
      if (item?.archived) return false;
      if (!item?.board) {
        // Only items with no board assignment
        if (!item?.department_id) return false;
        return item?.department_id === deptId;
      }
      return false;
    })?.filter(item => {
      const dueDate = item?.dueDate ? item?.dueDate?.split('T')?.[0] : null;
      return !item?.board || (dueDate && dueDate <= today);
    });
  };

  // For ALL view: get all open items (no board) for a department
  const getAllViewDeptItems = (deptId) => {
    return mergedCards?.filter(item => {
      if (item?.archived) return false;
      if (item?.board) return false;
      if (!item?.department_id) return false;
      if (item?.department_id !== deptId) return false;
      return true;
    });
  };

  // For ALL view: get My Jobs for a specific department (assigned to current user, no board)
  const getMyJobsForDeptRaw = (deptId) => {
    return mergedCards?.filter(item => {
      if (item?.archived === true) return false;
      // Allow completed jobs only if completed today (they stay visible until next day/refresh)
      if (item?.status === 'completed') {
        const completedDate = item?.completedAt ? item?.completedAt?.split('T')?.[0] : null;
        if (!completedDate || completedDate < todayLocal) return false;
        // Completed today — still need to pass the assignee check below
      }
      // Resolve assigned user — support both snake_case and camelCase (Rocket mapping inconsistency)
      const assignedTo =
        item?.assigned_to ??
        item?.assignedTo ??
        (Array.isArray(item?.assignees) ? item?.assignees?.[0] : null);
      if (!assignedTo || assignedTo !== me) return false;
      // Completed-today jobs: skip due-date check (they already passed it when they were open)
      if (item?.status === 'completed') return true;
      // Resolve due date — support both snake_case and camelCase
      const rawDue =
        item?.due_date ??
        item?.dueDate ??
        item?.due_date_str ??
        null;
      const dueDate = rawDue ? String(rawDue)?.split('T')?.[0] : null;
      // No due date = always show (job is open and assigned to me)
      if (!dueDate) return true;
      // Future-dated jobs stay (shown under their day marker); only future
      // rotation rounds are held back until they are actually due.
      if (dueDate > todayLocal && item?.source === 'rotation') return false;
      // Resolve department id — support both snake_case and camelCase
      const itemDeptId =
        item?.department_id ??
        item?.departmentId ??
        null;
      // Include if dept matches OR if item has no dept (unassigned dept jobs still belong to user)
      if (itemDeptId && itemDeptId !== deptId) return false;
      return true;
    });
  };

  // For ALL view: get all open unassigned/unboarded jobs for a department
  const getOpenJobsForDeptRaw = (deptId) => {
    return mergedCards?.filter(item => {
      if (item?.archived) return false;
      if (item?.status === 'completed') return false;
      if (!item?.department_id) return false;
      if (item?.department_id !== deptId) return false;
      if (item?.board) return false;
      // Your own department shows My jobs right beside this column, so a job
      // assigned to you belongs in one of them, not both. Only your own is
      // filtered out: a chief still sees what the rest of the crew is on, and
      // in another department — where you get no My jobs column — nothing is
      // hidden from you at all.
      if (deptId === userDepartmentId) {
        const onIt = Array.isArray(item?.assignees) && item?.assignees?.includes(me);
        const assignedTo = item?.assigned_to ?? item?.assignedTo ?? null;
        if (onIt || (assignedTo && assignedTo === me)) return false;
      }
      // Future-dated jobs stay (shown under their day marker); only future
      // rotation rounds are held back until they are actually due.
      const rawDue =
        item?.due_date ??
        item?.dueDate ??
        item?.due_date_str ??
        null;
      const dueDate = rawDue ? String(rawDue)?.split('T')?.[0] : null;
      if (dueDate && dueDate > todayLocal && item?.source === 'rotation') return false;
      return true;
    });
  };

  // My Jobs is a day view, the way To Do and Trello work a "today" list: it
  // leads with what is actually due today rather than every job ever issued.
  // Anything that rolled over is kept — it is real outstanding work — but it
  // sits behind its own header so a week of stale rotation rounds cannot
  // masquerade as today's list.
  const isForToday = (item) => {
    const raw = item?.due_date ?? item?.dueDate ?? item?.due_date_str ?? null;
    const due = raw ? String(raw)?.split('T')?.[0] : null;
    return !due || due === todayLocal;
  };
  const splitByDay = (items) => ({
    today: items?.filter(isForToday) || [],
    earlier: items?.filter(i => !isForToday(i)) || [],
  });

  // Toolbar-aware views of every column source — search / filters / sort are
  // applied here so the lists and their header counts stay in agreement.
  const myJobsItems = applyToolbar(myJobsItemsRaw);
  const openJobsForSelectedDept = applyToolbar(openJobsForSelectedDeptRaw);
  const getBoardItems = (boardId) => applyToolbar(getBoardItemsRaw(boardId));
  const getMyJobsForDept = (deptId) => applyToolbar(getMyJobsForDeptRaw(deptId));
  const getOpenJobsForDept = (deptId) => applyToolbar(getOpenJobsForDeptRaw(deptId));

  // Jobs another team has sent to the department being viewed — surfaced in the
  // "from other teams" band, grouped by the team that sent each one. The job
  // keeps the sender's department_id (so the sender still sees it); it lands
  // here because its target_department_id is the team we are looking at.
  const incomingFromTeamsRaw = (selectedDeptId && selectedDeptId !== 'ALL')
    ? (mergedCards || [])?.filter(item => {
        if (item?.archived || item?.status === 'completed') return false;
        if (!item?.target_department_id || item?.target_department_id !== selectedDeptId) return false;
        // Only de-dupe when My jobs is actually on screen beside the band — that
        // is the own-department view. There, a job assigned to me already shows
        // in My jobs, so keep it out of the band. In another team's view there
        // is no My jobs column, so the band is where it belongs.
        if (isViewingOwnDept) {
          const onIt = Array.isArray(item?.assignees) && item?.assignees?.includes(me);
          const assignedTo = item?.assigned_to ?? item?.assignedTo ?? null;
          if (onIt || assignedTo === me) return false;
        }
        return true;
      })
    : [];
  const incomingFromTeams = applyToolbar(incomingFromTeamsRaw);


  // My personal lists on this vessel. loadBoardsFromSupabase already drops
  // everyone else's, but boards can also come from localStorage on this
  // device, so ownership is checked here too rather than trusted.
  const myPersonalBoards = (boards || [])?.filter(b => isPrivateBoardOwner(b, currentUserId));

  const renderJobCard = (item) => {
    const isDutySet = item?.type === 'dutyset';
    const isCompleted = item?.status === 'completed';
    // Show checkbox only when canComplete
    const isPrivateOwner = isPrivateJobOwner(item, currentUserId);
    // Rotation jobs assigned to current user are always completable
    const isRotationAssignedToMe = item?.source === 'rotation' && (
      item?.assigned_to === currentUserId || item?.assignedTo === currentUserId ||
      (Array.isArray(item?.assignees) && item?.assignees?.includes(currentUserId))
    );
    const canCompleteThis = !tierLoading && (isRotationAssignedToMe || canCompleteJob(
      effectiveTier, selectedDeptId, userDepartmentId, isPrivateOwner
    ));
    const showCheckbox = !isDutySet && canCompleteThis;
    // Show edit pen only when user can edit department AND job is not from rotation AND tier is COMMAND/CHIEF/HOD
    const isEditableTier = effectiveTier === 'COMMAND' || effectiveTier === 'CHIEF' || effectiveTier === 'HOD';
    const showEditPen = !isDutySet && _canEditDept && item?.source !== 'rotation' && isEditableTier;
    // Quick-action rail: like the pen, but rotation jobs get it too. Each edit
    // writes to that day's own job row, so it covers just that day (e.g. hand it
    // to someone else when a crew member is sick) and never the rotation itself —
    // past and future days are separate rows and stay as the rotation set them.
    const showQuickActions = !isDutySet && _canEditDept && isEditableTier;
    const isCheckboxLoading = completingJobId === item?.id;
    const due = jobDueDate(item);
    const isOverdue = !isCompleted && !!due && due < todayLocal;
    const priorityClass = ['high', 'medium', 'low']?.includes(item?.priority) ? item?.priority : 'none';
    // This job was issued to another team: show it on the sender's own card so
    // they can see it's been sent out. Hidden in the recipient's band, where
    // the target is the column being viewed (it's already grouped "Sent by …").
    const sentToName = (item?.target_department_id && item?.target_department_id !== selectedDeptId)
      ? (departments?.find(d => d?.id === item?.target_department_id)?.name || null)
      : null;

    return (
      <div
        key={item?.id}
        onClick={() => !isDutySet && handleCardClick(item)}
        className={`tj-card${isCompleted ? ' done' : ''}`}
      >
        <div className="tj-card-row">
          {/* Completion checkbox — only when canComplete */}
          {showCheckbox && (
            <button
              onClick={(e) => { e?.stopPropagation(); completeWithStockGuard(item, () => handleCompleteJob(item?.id)); }}
              disabled={isCheckboxLoading}
              className="tj-check"
              title={isCompleted ? 'Mark as open' : 'Mark as complete'}
            >
              {isCheckboxLoading ? (
                <span className="spin" />
              ) : (
                <span className={`box${isCompleted ? ' on' : ''}`}>
                  {isCompleted && <Icon name="Check" size={11} />}
                </span>
              )}
            </button>
          )}

          {isDutySet ? (
            <Icon name="ListChecks" size={14} style={{ color: '#C65A1A', flexShrink: 0, marginTop: 2 }} />
          ) : (
            <span className={`tj-dot ${priorityClass}`} title={`${item?.priority || 'No'} priority`} />
          )}

          {/* Title + meta share a column so the meta line stays aligned with
              the title rather than hanging under the checkbox. */}
          <div className="tj-card-main">
            <p className="tj-card-title">{isDutySet ? item?.name : item?.title}</p>

            {(due || item?.source === 'rotation' || item?.is_private || isRepeating(item?.recurrence) || sentToName) && (
              <div className="tj-card-meta">
                {sentToName && (
                  <span className="tj-pill sentto" title={`Sent to ${sentToName}`}>
                    <Icon name="Send" size={9} />
                    {sentToName}
                  </span>
                )}
                {due && (
                  <span className={`due${isOverdue ? ' overdue' : ''}`}>
                    <Icon name={isOverdue ? 'AlertTriangle' : 'Calendar'} size={11} />
                    {isoToUK(due)}
                  </span>
                )}
                {/* A plain repeat glyph marks a recurring job at a glance.
                    Rotation jobs already carry their own icon, so skip them. */}
                {item?.source !== 'rotation' && isRepeating(item?.recurrence) && (
                  <span className="tj-repeat" title={`Repeats ${recurrenceLabel(item?.recurrence)}`} aria-label="Repeats">
                    <Icon name="RefreshCw" size={11} />
                  </span>
                )}
                {item?.source === 'rotation' && (
                  <span className="tj-pill rotation icononly" title="Recurring duty" aria-label="Recurring duty">
                    <Icon name="RefreshCw" size={11} />
                  </span>
                )}
                {item?.is_private && (
                  <span className="tj-pill private">
                    <Icon name="Lock" size={9} />
                    Private
                  </span>
                )}
              </div>
            )}

            {/* A small strip of the job's photos under the meta. Each opens the
                lightbox at that photo; a "+N" tile covers the rest. */}
            {Array.isArray(item?.photos) && item?.photos?.length > 0 && (
              <div className="tj-card-photos">
                {item?.photos?.slice(0, 3).map((p, i) => {
                  const url = photoThumbs.get(p);
                  return (
                    <button
                      key={p} type="button" className="tj-card-photo" title="View photos"
                      onClick={(e) => { e?.stopPropagation(); openPhotoLightbox(item, i); }}
                    >
                      {url ? <img src={url} alt="" loading="lazy" /> : <span className="tj-card-photo-ph" />}
                    </button>
                  );
                })}
                {item?.photos?.length > 3 && (
                  <button
                    type="button" className="tj-card-photo more" title="View photos"
                    onClick={(e) => { e?.stopPropagation(); openPhotoLightbox(item, 3); }}
                  >
                    +{item?.photos?.length - 3}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Quick actions — assign, due date, priority — straight from the
              card, no drawer. Rotation jobs get these too (per-day only). */}
          {showQuickActions && (
            <JobQuickActions
              job={item}
              teamMembers={teamMembers}
              departments={departments}
              onUpdate={handleCardUpdate}
            />
          )}

          {/* Edit pen — only when canEditDepartment */}
          {showEditPen && (
            <button
              /* Same destination as clicking the card. Two ways in that led
                 to two different screens was the confusion; the pencil just
                 means "open this one" now. The full form is still reachable
                 from the pencil inside the pane, for recurrence, duty set
                 and attachments. */
              onClick={(e) => { e?.stopPropagation(); handleCardClick(item); }}
              className="tj-pen"
              title="Open job"
            >
              <Icon name="Pencil" size={12} />
            </button>
          )}

        </div>
      </div>
    );
  };

  // Shared column bodies — one loading and one empty treatment across every
  // column so the boards read as a single editorial system.
  const renderColumnLoading = () => (
    <div className="tj-loading">
      <div className="spin" />
      <p>Loading jobs…</p>
    </div>
  );

  const renderColumnEmpty = (icon, title, subtitle) => (
    <div className="tj-empty">
      <div className="tj-empty-ico"><Icon name={icon} size={17} /></div>
      <p className="tj-empty-t">{title}</p>
      {subtitle && <p className="tj-empty-s">{subtitle}</p>}
    </div>
  );

  // Group an arbitrary set of items into the running-list shape: a collapsed
  // Anytime band for undated jobs, then one marker per date in order, then the
  // ones completed today. Used when a board is expanded full-width.
  const groupByDay = (items) => {
    const pad = (n) => String(n)?.padStart(2, '0');
    const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const tomorrow = iso(new Date(new Date(`${todayLocal}T00:00:00`).getTime() + 86400000));
    const anytime = []; const overdue = []; const byDate = new Map(); const completed = [];
    (items || []).forEach((it) => {
      if (it?.status === 'completed') { completed.push(it); return; }
      const d = jobDueDate(it);
      if (!d) { anytime.push(it); return; }
      if (d < todayLocal) { overdue.push(it); return; }
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(it);
    });
    const dayLabel = (d) => {
      if (d === todayLocal) return 'Today';
      if (d === tomorrow) return 'Tomorrow';
      const dt = new Date(`${d}T00:00:00`);
      return `${dt.toLocaleDateString(undefined, { weekday: 'short' })} · ${pad(dt.getDate())}/${pad(dt.getMonth() + 1)}`;
    };
    const groups = [];
    if (overdue.length) groups.push({ key: 'overdue', label: 'Overdue', overdue: true, items: overdue });
    [...byDate.keys()].sort().forEach((d) => groups.push({ key: d, label: dayLabel(d), items: byDate.get(d) }));
    return { anytime, groups, completed };
  };

  // The running list — the single way a column's jobs are laid out, whether the
  // board is a narrow kanban column or expanded full-width. An Anytime band for
  // undated work (collapsible, keyed per column so each board remembers its own
  // state), then every dated job in order under a day marker, then anything
  // completed today. `colKey` must be stable per column.
  const renderRunningList = (items, colKey = 'focus') => {
    const { anytime, groups, completed } = groupByDay(items);
    if (anytime.length === 0 && groups.length === 0 && completed.length === 0) {
      return <div className="tj-empty" style={{ padding: '24px 12px' }}><p className="tj-empty-s">Nothing here yet.</p></div>;
    }

    // The completed-today band, shared by both layouts.
    const completedBand = completed.length > 0 ? (() => {
      const cOpen = isCompletedOpen(colKey);
      return (
        <>
          <button
            type="button"
            className={`tj-donebar${cOpen ? ' open' : ''}`}
            onClick={() => toggleCompleted(colKey)}
            aria-expanded={cOpen}
          >
            <span className="tj-donecheck"><Icon name="Check" size={11} /></span>
            Completed today
            <span className="tj-donecnt">{completed.length}</span>
            <Icon name="ChevronDown" size={14} className="tj-donechev" />
          </button>
          {cOpen && <div className="tj-daylist">{completed.map(renderJobCard)}</div>}
        </>
      );
    })() : null;

    // A non-date sort (priority / title / recently created) flattens the column
    // into a single list in that order and drops the Today/Tomorrow/… day
    // headers — so the sort does what it says (e.g. highest priority first,
    // whatever each job's due date). Each card still shows its own due date.
    // Due-date sorts keep the day grouping, since those groups already run in
    // due-date order.
    const flat = sortBy !== 'default' && sortBy !== 'due-asc' && sortBy !== 'due-desc';
    if (flat) {
      const openItems = (items || []).filter(i => i?.status !== 'completed');
      return (
        <div className="tj-runlist">
          {openItems.length > 0 && <div className="tj-daylist">{openItems.map(renderJobCard)}</div>}
          {completedBand}
        </div>
      );
    }

    // When there are no dated jobs, Anytime is the only open work — expanding it
    // fills the column instead of leaving a lone collapsed bar. With dated jobs
    // present it stays a collapsible band (collapsed by default).
    const anytimeOnly = groups.length === 0;
    const open = anytimeOnly || isAnytimeOpen(colKey);
    return (
      <div className="tj-runlist">
        {anytime.length > 0 && (
          <>
            {anytimeOnly ? (
              <p className="tj-anytimebar as-label">
                Anytime
                <span className="tj-anytimecnt">{anytime.length}</span>
              </p>
            ) : (
              <button
                type="button"
                className={`tj-anytimebar${open ? ' open' : ''}`}
                onClick={() => toggleAnytime(colKey)}
                aria-expanded={open}
              >
                Anytime
                <span className="tj-anytimecnt">{anytime.length}</span>
                <Icon name="ChevronDown" size={14} className="tj-anytimechev" />
              </button>
            )}
            {open && <div className="tj-anytimebody">{anytime.map(renderJobCard)}</div>}
          </>
        )}
        {groups.map((g) => (
          <section key={g.key} className={`tj-daygroup${g.overdue ? ' overdue' : ''}`}>
            <div className="tj-daymarker">
              <span className="tj-daylbl">{g.label}</span>
              <span className="tj-dayline" />
              <span className="tj-daynum">{g.items.length}</span>
            </div>
            <div className="tj-daylist">{g.items.map(renderJobCard)}</div>
          </section>
        ))}
        {completedBand}
      </div>
    );
  };

  // The expanded board, while you're browsing it (no job open), spreads the
  // days across the full width as lanes — a week of the board at a glance,
  // instead of one narrow column hugging the left. Today's lane is marked in
  // terracotta. Scrolls sideways when there are more days than fit.
  const renderDayLanes = (items) => {
    const { anytime, groups, completed } = groupByDay(items);
    const lanes = [];
    groups.forEach(g => lanes.push({
      key: g.key, label: g.label, items: g.items,
      today: g.key === todayLocal, overdue: g.overdue,
    }));
    if (anytime.length) lanes.push({ key: 'anytime', label: 'Anytime', items: anytime });
    if (completed.length) lanes.push({ key: 'done', label: 'Done today', items: completed, done: true });
    if (lanes.length === 0) {
      return <div className="tj-empty" style={{ padding: '32px 12px' }}><p className="tj-empty-s">Nothing on this board yet.</p></div>;
    }
    return (
      <div className="tj-lanes">
        {lanes.map(l => (
          <section key={l.key} className={`tj-lane${l.today ? ' today' : ''}${l.overdue ? ' overdue' : ''}${l.done ? ' done' : ''}`}>
            <div className="tj-lane-head">
              <span className="tj-lane-lbl">{l.label}</span>
              <span className="tj-lane-num">{l.items.length}</span>
            </div>
            <div className="tj-lane-body">
              {l.items.length ? l.items.map(renderJobCard) : <p className="tj-lane-empty">Nothing</p>}
            </div>
          </section>
        ))}
      </div>
    );
  };

  // In a kanban column these render the running list. When a board is expanded
  // (focusKey) they switch to the full-width day lanes while you browse, and to
  // the running-list agenda once a job is open (so it sits beside the docked
  // detail pane).
  const renderDayColumn = (items, colKey = 'focus') =>
    (focusKey && !selectedCard) ? renderDayLanes(items) : renderRunningList(items, colKey);
  const renderColumnItems = (items, colKey = 'focus') =>
    (focusKey && !selectedCard) ? renderDayLanes(items) : renderRunningList(items, colKey);

  // "From other teams" — the receiving team's inbox. A collapsible band (same
  // compact toggle as Anytime) that sits at the top of the team's list and
  // groups incoming jobs by the team that sent them ("Sent by Deck"). Nothing
  // to accept or reject: the job simply shows here as well as on the sender's
  // own list.
  const renderFromTeams = (items, colKey) => {
    if (!items || items.length === 0) return null;
    const open = isAnytimeOpen(colKey);
    const bySender = new Map();
    items.forEach((it) => {
      const sid = it?.source_department_id || 'other';
      if (!bySender.has(sid)) bySender.set(sid, []);
      bySender.get(sid).push(it);
    });
    const deptName = (id) => (departments?.find(d => d?.id === id)?.name) || 'Another team';
    return (
      <div className="tj-fromteams">
        <button
          type="button"
          className={`tj-anytimebar${open ? ' open' : ''}`}
          onClick={() => toggleAnytime(colKey)}
          aria-expanded={open}
        >
          From other teams
          <span className="tj-anytimecnt">{items.length}</span>
          <Icon name="ChevronDown" size={14} className="tj-anytimechev" />
        </button>
        {open && (
          <div className="tj-fromteams-body">
            {[...bySender.entries()].map(([sid, jobs]) => (
              <section key={sid} className="tj-fromteams-group">
                <p className="tj-fromteams-sender">Sent by {deptName(sid)}</p>
                <div className="tj-daylist">{jobs.map(renderJobCard)}</div>
              </section>
            ))}
          </div>
        )}
      </div>
    );
  };


  // ── Page meta strip figures (scoped to what the page is showing) ──
  const pageMeta = (() => {
    const scoped = (allItems || [])?.filter(item => {
      if (item?.archived) return false;
      const deptId = item?.department_id ?? item?.departmentId ?? null;
      if (departmentFilter?.id && departmentFilter?.id !== 'ALL' && deptId && deptId !== departmentFilter?.id) return false;
      return true;
    });
    const open = scoped?.filter(i => i?.status !== 'completed');
    const due = (i) => {
      const raw = i?.due_date ?? i?.dueDate ?? i?.due_date_str ?? null;
      return raw ? String(raw)?.split('T')?.[0] : null;
    };
    return {
      open: open?.length || 0,
      today: open?.filter(i => due(i) === todayLocal)?.length || 0,
      overdue: open?.filter(i => { const d = due(i); return !!d && d < todayLocal; })?.length || 0,
      done: scoped?.filter(i => i?.status === 'completed')?.length || 0,
    };
  })();

  // Headline qualifier reflects the state of the board, editorial-style.
  const headlineQualifier = pageMeta?.overdue > 0
    ? 'catching up'
    : (pageMeta?.open === 0 ? 'all clear' : 'in motion');

  const scopeLabel = departmentFilter?.id && departmentFilter?.id !== 'ALL'
    ? (departmentFilter?.label || 'Department')
    : 'All departments';

  // When a board is expanded it takes over the page header: its name becomes
  // the headline and the meta strip names it, so the whole page reads as that
  // one board rather than the Jobs index.
  const focusedTitle = (() => {
    if (!focusKey) return null;
    if (focusKey.startsWith('board:')) {
      const b = boards?.find(x => x?.id === focusKey.slice(6));
      return b?.name || 'Board';
    }
    if (focusKey.startsWith('mine:')) return 'My jobs';
    if (focusKey.startsWith('open:')) return 'Open jobs';
    return 'Board';
  })();

  // Live quick stats for the meta strip inside an expanded board — the counts
  // of the column you're actually looking at, so the strip carries real info
  // rather than just echoing the title.
  const focusMeta = (() => {
    if (!focusKey) return null;
    const idPart = focusKey.slice(focusKey.indexOf(':') + 1);
    const selKey = _effectiveDeptId || 'all';
    let list = [];
    if (focusKey.startsWith('board:')) {
      list = (allItems || [])?.filter(i => !i?.archived && (i?.board_id === idPart || i?.boardId === idPart));
    } else if (focusKey.startsWith('mine:')) {
      list = idPart === selKey ? myJobsItems : getMyJobsForDept(idPart);
    } else if (focusKey.startsWith('open:')) {
      list = idPart === selKey ? openJobsForSelectedDept : getOpenJobsForDept(idPart);
    }
    list = list || [];
    const openList = list?.filter(i => i?.status !== 'completed') || [];
    const dueOf = (i) => {
      const r = i?.due_date ?? i?.dueDate ?? i?.due_date_str ?? null;
      return r ? String(r)?.split('T')?.[0] : null;
    };
    return {
      open: openList.length,
      overdue: openList.filter(i => { const d = dueOf(i); return !!d && d < todayLocal; }).length,
      done: list.filter(i => i?.status === 'completed').length,
    };
  })();

  return (
    <div
      className={`tj-page${detailDocked && selectedCard ? ' tj-docked' : ''}${focusKey ? ' tj-focused' : ''}`}
      onClick={() => {
        setShowBoardMenu(null);
        setShowDeptDropdown(false);
      }}
    >
      <Header />
      <div className="tj-wrap">
        {/* One back link, top-left, that steps up the hierarchy: a board goes
            back to all boards; all boards goes back to the dashboard. */}
        <button
          type="button"
          className="tj-back"
          onClick={() => (focusKey ? clearFocus() : navigate('/dashboard'))}
        >
          <Icon name="ChevronLeft" size={16} />
          {focusKey ? 'All boards' : 'Back to Dashboard'}
        </button>

        {/* Loading skeleton while tenantMember is loading */}
        {tierLoading ? (
          <>
            <div className="tj-skel" style={{ height: 12, width: 240, marginBottom: 14 }} />
            <div className="tj-header">
              <div className="tj-skel" style={{ height: 44, width: 340 }} />
              <div className="tj-actions">
                <div className="tj-skel" style={{ height: 40, width: 160 }} />
                <div className="tj-skel" style={{ height: 40, width: 124 }} />
              </div>
            </div>
            <div className="tj-skel" style={{ height: 44, width: '100%', borderRadius: 999, marginBottom: 18 }} />
            <div className="tj-boards">
              {[1, 2, 3]?.map(i => (
                <div key={i} className="tj-col">
                  <div className="tj-col-head">
                    <div className="tj-skel" style={{ height: 18, width: 108 }} />
                  </div>
                  <div className="tj-col-body">
                    {[1, 2, 3]?.map(j => (
                      <div key={j} className="tj-skel" style={{ height: 58, borderRadius: 12, marginBottom: 9 }} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
        {/* Meta strip — canonical editorial inline data. When a board is open
            it names the board instead of the Jobs index. */}
        {/* Meta strip. On mobile only the essentials show (dept · Open ·
            Overdue) so it stays one line — the segments tagged tj-meta-opt are
            hidden there and return on wider screens. */}
        {focusKey ? (
          <p className="editorial-meta tj-metastrip">
            <span className="dot">●</span>
            <span className="muted">{scopeLabel}</span>
            <span className="bar" />
            <span>{focusMeta?.open} Open</span>
            <span className="bar" />
            <span className={focusMeta?.overdue > 0 ? 'alert' : 'muted'}>{focusMeta?.overdue} Overdue</span>
            <span className="bar tj-meta-opt" />
            <span className="muted tj-meta-opt">{focusMeta?.done} Done today</span>
          </p>
        ) : (
          <p className="editorial-meta tj-metastrip">
            <span className="dot">●</span>
            <span className="tj-meta-opt">Jobs</span>
            <span className="bar tj-meta-opt" />
            <span className="muted">{scopeLabel}</span>
            <span className="bar" />
            <span>{pageMeta?.open} Open</span>
            <span className="bar tj-meta-opt" />
            <span className="muted tj-meta-opt">{pageMeta?.today} Due today</span>
            <span className="bar" />
            <span className={pageMeta?.overdue > 0 ? 'alert' : 'muted'}>{pageMeta?.overdue} Overdue</span>
            <span className="bar tj-meta-opt" />
            <span className="muted tj-meta-opt">{pageMeta?.done} Completed today</span>
          </p>
        )}

        {/* Header Row */}
        <div className="tj-header">
          <div>
            {focusKey ? (
              <h1 className="tj-headline">
                {focusedTitle}<span className="punc">,</span> <em>{headlineQualifier}</em><span className="punc">.</span>
              </h1>
            ) : (
              <h1 className="tj-headline">
                JOBS<span className="punc">,</span> <em>{headlineQualifier}</em><span className="punc">.</span>
              </h1>
            )}
          </div>
          <div className="tj-actions">
            {/* Archive — COMMAND and CHIEF only, and only on the all-boards
                view. Inside an expanded board it is redundant: History is
                reached from the Jobs index. */}
            {canShowArchive && !focusKey && (
              <button
                onClick={() => setShowArchiveModal(true)}
                className="tj-btn ghost icon"
                title="Job history archive"
              >
                <Icon name="Archive" size={16} />
                <span className="tj-actionlabel">History</span>
              </button>
            )}

            {/* Refresh — COMMAND and CHIEF only. In an expanded board on mobile
                this header button is hidden (CSS) and a compact icon version
                rides the controls row instead, so it isn't stranded on its own
                line; desktop keeps it here. */}
            {canShowArchive && (
              <button
                onClick={handleManualRefresh}
                disabled={isRefreshing}
                className="tj-btn ghost icon tj-refresh-header"
                title="Refresh jobs and archive completed"
              >
                <Icon name="RefreshCw" size={16} className={isRefreshing ? 'animate-spin' : ''} />
                <span className="tj-actionlabel">Refresh</span>
              </button>
            )}

            {/* Manage duties — all-boards view only; reached from the Jobs
                index rather than from inside an expanded board. */}
            {canManageDuties && !focusKey && (
              <button
                onClick={() => navigate('/duty-sets-rotation-management')}
                className="tj-btn ghost"
                title="Manage recurring duties"
              >
                <Icon name="CalendarDays" size={15} />
                <span>Manage duties</span>
              </button>
            )}

            {/* No Create job button. A job is made on the board it belongs to —
               every column carries its own add row, which also settles the
               department and the board without asking. A button up here could
               only ask those questions again in a form. */}
          </div>
        </div>

        {/* Toolbar — search / filter / sort / department. COMMAND gets the
            department switcher, so on mobile the search collapses to a
            magnifier to make room and the dept pill fills the row. Everyone
            else can't switch department, so there is no dept button and the
            search stays a full-length bar with the tools pushed to the right
            (the `tj-nodept` modifier). */}
        <div className="tj-toolbar">
          <div className={`tj-toolbar-row${(isCommand(effectiveTier) && (searchOpen || searchQuery)) ? ' searching' : ''}${isCommand(effectiveTier) ? '' : ' tj-nodept'}`}>
            <div
              className={`tj-search${(searchOpen || searchQuery) ? ' open' : ''}`}
              onClick={() => { if (isCommand(effectiveTier) && !(searchOpen || searchQuery)) { setSearchOpen(true); requestAnimationFrame(() => searchInputRef?.current?.focus()); } }}
            >
              <Icon name="Search" size={15} />
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search all jobs — title, description, priority…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e?.target?.value)}
              />
              {searchQuery && (
                <button onClick={(e) => { e?.stopPropagation(); setSearchQuery(''); }} className="tj-search-clear" title="Clear search">
                  <Icon name="X" size={14} />
                </button>
              )}
              {isCommand(effectiveTier) && (searchOpen || searchQuery) && (
                <button
                  onClick={(e) => { e?.stopPropagation(); setSearchQuery(''); setSearchOpen(false); }}
                  className="tj-search-collapse"
                  title="Close search"
                >
                  <Icon name="X" size={16} />
                </button>
              )}
            </div>

            {/* Department — COMMAND tier only */}
            {isCommand(effectiveTier) && (
              <div className="tj-menuwrap tj-deptwrap" onClick={e => e?.stopPropagation()}>
                <button
                  onClick={() => canToggleDept && departments?.length > 0 && setShowDeptDropdown(!showDeptDropdown)}
                  disabled={!canToggleDept || departments?.length === 0 || deptLoading}
                  className="tj-tool"
                >
                  <Icon name="Building2" size={15} />
                  <span className="tj-tool-lead hidden sm:inline">Dept</span>
                  <span>
                    {deptLoading
                      ? 'Loading…'
                      : departments?.length === 0
                        ? 'None configured'
                        : (departmentFilter?.label || 'All')}
                  </span>
                  {canToggleDept && departments?.length > 0 && (
                    <Icon name="ChevronDown" size={13} className={`tj-chev ${showDeptDropdown ? 'rotate-180 transition-transform' : 'transition-transform'}`} />
                  )}
                </button>
                {showDeptDropdown && deptDropdownOptions?.length > 0 && (
                  <div className="tj-menu left">
                    {deptDropdownOptions?.map(opt => (
                      <button
                        key={opt?.id}
                        onClick={() => handleDeptSelect(opt)}
                        className={`tj-menuitem${departmentFilter?.id === opt?.id ? ' on' : ''}`}
                      >
                        <span>{opt?.label}</span>
                        {opt?.viewOnly
                          ? <span className="hint">view only</span>
                          : (departmentFilter?.id === opt?.id && <Icon name="Check" size={14} />)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Filter */}
            <div className="tj-menuwrap" ref={filterPanelRef} onClick={e => e?.stopPropagation()}>
              <button
                onClick={() => { setShowFilterPanel(prev => !prev); setShowSortMenu(false); }}
                className={`tj-tool tj-icontool${hasActiveFilters ? ' on' : ''}`}
              >
                <Icon name="SlidersHorizontal" size={15} />
                <span className="hidden sm:inline">Filter</span>
                {hasActiveFilters && <span className="tj-tool-count">{activeFilterChips?.length}</span>}
              </button>
              {showFilterPanel && (
                <div className="tj-filterpanel">
                  {FILTER_GROUPS?.map(group => (
                    <div key={group?.key} className="tj-fp-sect">
                      <p className="tj-fp-label">{group?.label}</p>
                      <div className="tj-fp-opts">
                        {group?.options?.map(opt => {
                          const on = (activeFilters?.[group?.key] || [])?.includes(opt?.value);
                          return (
                            <button
                              key={opt?.value}
                              onClick={() => toggleFilter(group?.key, opt?.value)}
                              className={`tj-fp-opt${on ? ' on' : ''}`}
                              role="checkbox"
                              aria-checked={on}
                            >
                              <span className="tj-fp-check">{on && <Icon name="Check" size={12} />}</span>
                              {opt?.swatch && <span className="swatch" style={{ background: opt?.swatch }} />}
                              <span className="tj-fp-optlabel">{opt?.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <div className="tj-fp-foot">
                    <button className="tj-fp-clear" onClick={clearFilters} disabled={!hasActiveFilters}>
                      Clear all
                    </button>
                    <button className="tj-fp-done" onClick={() => setShowFilterPanel(false)}>Done</button>
                  </div>
                </div>
              )}
            </div>

            {/* Sort */}
            <div className="tj-menuwrap" ref={sortMenuRef} onClick={e => e?.stopPropagation()}>
              <button
                onClick={() => { setShowSortMenu(prev => !prev); setShowFilterPanel(false); }}
                className="tj-tool tj-icontool"
              >
                <Icon name="ArrowUpDown" size={15} />
                <span className="hidden sm:inline">Sort</span>
                {sortBy !== 'default' && <span className="tj-tool-cur">· {currentSortLabel}</span>}
                <Icon name="ChevronDown" size={13} className={`tj-chev ${showSortMenu ? 'rotate-180 transition-transform' : 'transition-transform'}`} />
              </button>
              {showSortMenu && (
                <div className="tj-menu">
                  {SORT_OPTIONS?.map(opt => (
                    <button
                      key={opt?.value}
                      onClick={() => { setSortBy(opt?.value); setShowSortMenu(false); }}
                      className={`tj-menuitem${sortBy === opt?.value ? ' on' : ''}`}
                    >
                      {opt?.label}
                      {sortBy === opt?.value && <Icon name="Check" size={14} />}
                    </button>
                  ))}
                  <div className="tj-menu-foot">
                    <button
                      className="tj-menu-clear"
                      disabled={sortBy === DEFAULT_SORT}
                      onClick={() => setSortBy(DEFAULT_SORT)}
                    >
                      Reset
                    </button>
                    <button className="tj-menu-done" onClick={() => setShowSortMenu(false)}>Done</button>
                  </div>
                </div>
              )}
            </div>

            {/* Refresh rides the end of the controls row on mobile (every view
                — see CSS), as a compact icon so it always sits in the same
                place; the header button is hidden on mobile. */}
            {canShowArchive && (
              <button
                onClick={handleManualRefresh}
                disabled={isRefreshing}
                className="tj-tool tj-toolrefresh"
                title="Refresh jobs and archive completed"
                aria-label="Refresh"
              >
                <Icon name="RefreshCw" size={15} className={isRefreshing ? 'animate-spin' : ''} />
              </button>
            )}
          </div>
        </div>

        {/* Active filter chips */}
        {hasActiveFilters && (
          <div className="tj-chips">
            {activeFilterChips?.map(chip => (
              <span key={`${chip?.groupKey}:${chip?.value}`} className="tj-chip">
                {chip?.label}
                <button onClick={() => toggleFilter(chip?.groupKey, chip?.value)} title="Remove filter">
                  <Icon name="X" size={12} />
                </button>
              </span>
            ))}
            <button className="tj-chips-clear" onClick={clearFilters}>Clear all</button>
          </div>
        )}

        {/* Drag mode banner */}
        {dragMode && (
          <div className="tj-banner">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="GripHorizontal" size={15} />
              Board reorder mode — drag boards to rearrange. Your order is private.
            </span>
            <button
              onClick={(e) => { e?.stopPropagation(); exitDragMode(); }}
              className="tj-banner-done"
            >
              Done
            </button>
          </div>
        )}

        {/* Boards — the layout. Expanding a board (the ⤢ on its header) opens
            it full-width; the top-left back link returns to all boards. */}
        <div className={`tj-boards${focusKey ? ' focused' : ''}`}>
          {departmentFilter?.id === 'ALL' ? (
            /* ALL view: My Jobs + Open Jobs columns per department */
            (departments?.length === 0 ? (
              <div className={colClass('open:none')}>
                <div className="tj-col-head">
                  <h2 className="tj-col-title">Open jobs</h2>
                </div>
                <div className="tj-col-body">
                  <div className="tj-empty">
                    <div className="tj-empty-ico"><Icon name="Building2" size={17} /></div>
                    <p className="tj-empty-t">No departments configured</p>
                    <p className="tj-empty-s">Add a department in settings to start assigning jobs.</p>
                  </div>
                </div>
              </div>
            ) : (
              <>
                {departments?.map(dept => {
                  const myJobsDept = getMyJobsForDept(dept?.id);
                  const openJobsDept = getOpenJobsForDept(dept?.id);
                  const myJobsCount = myJobsDept?.filter(i => i?.status !== 'completed')?.length;
                  const openCount = openJobsDept?.filter(i => i?.status !== 'completed')?.length;
                  return (
                    <React.Fragment key={dept?.id}>
                      {/* My Jobs column: only show for the COMMAND user's own department */}
                      {dept?.id === userDepartmentId && (
                        <div className={colClass(`mine:${dept?.id}`)}>
                          <div className="tj-col-head">
                            <div style={{ minWidth: 0 }}>
                              <h2 className="tj-col-title">My jobs</h2>
                              <p className="tj-col-sub">{dept?.name}</p>
                            </div>
                            <span className="tj-col-count">{myJobsCount} open</span>
                            <button type="button" className="tj-col-focus" title="Open this board on its own"
                              onClick={() => focusBoard(`mine:${dept?.id}`)}>
                              <Icon name="Maximize2" size={13} />
                            </button>
                          </div>
                          <div className="tj-col-body">
                            {jobsLoading ? (
                              renderColumnLoading()
                            ) : myJobsDept?.length === 0 ? (
                              renderColumnEmpty('Check', 'Nothing on your list', hasToolbarQuery
                                ? 'No jobs match your search or filters.'
                                : 'Nothing due today and nothing overdue.')
                            ) : (
                              renderColumnItems(myJobsDept, `mine:${dept?.id}`)
                            )}
                          </div>
                          {canQuickAddToDept(dept?.id) && (
                            <div className="tj-col-foot">
                              <QuickAddJobInput
                                target={{ departmentId: dept?.id, assignToMe: true }}
                                onAdd={handleQuickAddJob}
                                placeholder="Add a job for yourself…"
                              />
                            </div>
                          )}
                        </div>
                      )}
                      {/* Open Jobs column: show for every department */}
                      <div className={colClass(`open:${dept?.id}`)}>
                        <div className="tj-col-head">
                          <div style={{ minWidth: 0 }}>
                            <h2 className="tj-col-title">Open jobs</h2>
                            <p className="tj-col-sub">{dept?.name}</p>
                          </div>
                          <span className="tj-col-count">{openCount} open</span>
                          <button type="button" className="tj-col-focus" title="Open this board on its own"
                            onClick={() => focusBoard(`open:${dept?.id}`)}>
                            <Icon name="Maximize2" size={13} />
                          </button>
                        </div>
                        <div className="tj-col-body">
                          {jobsLoading ? (
                            renderColumnLoading()
                          ) : openJobsDept?.length === 0 ? (
                            renderColumnEmpty('Inbox', 'No open jobs', hasToolbarQuery
                              ? 'No jobs match your search or filters.'
                              : `All caught up for ${dept?.name}.`)
                          ) : (
                            renderColumnItems(openJobsDept, `open:${dept?.id}`)
                          )}
                        </div>
                        {canQuickAddToDept(dept?.id) && (
                          <div className="tj-col-foot">
                            <QuickAddJobInput
                              target={{ departmentId: dept?.id }}
                              onAdd={handleQuickAddJob}
                              placeholder={`Add a job for ${dept?.name}…`}
                            />
                          </div>
                        )}
                      </div>
                    </React.Fragment>
                  );
                })}

                {/* Personal lists — yours, wherever you are looking.
                    A personal list is not scoped to a department the way a
                    shared board is, so it follows you into the All view rather
                    than hiding until you filter down to one department. */}
                {myPersonalBoards?.map(board => {
                  const boardItems = getBoardItems(board?.id);
                  const boardOpen = boardItems?.filter(i => i?.status !== 'completed')?.length;
                  return (
                    <div className={colClass(`board:${board?.id}`)} key={board?.id}>
                      <div className="tj-col-head">
                        <div style={{ minWidth: 0 }}>
                          <h2 className="tj-col-title">{board?.name}</h2>
                          <p className="tj-col-sub">
                            <Icon name="Lock" size={10} /> Just you
                          </p>
                        </div>
                        <span className="tj-col-count">{boardOpen} open</span>
                        <button type="button" className="tj-col-focus" title="Open this board on its own"
                          onClick={() => focusBoard(`board:${board?.id}`)}>
                          <Icon name="Maximize2" size={13} />
                        </button>
                      </div>
                      <div className="tj-col-body">
                        {jobsLoading ? (
                          renderColumnLoading()
                        ) : boardItems?.length === 0 ? (
                          renderColumnEmpty('Lock', 'Nothing on this list',
                            hasToolbarQuery
                              ? 'No jobs match your search or filters.'
                              : 'Yours alone — add the first thing below.')
                        ) : (
                          renderColumnItems(boardItems, `board:${board?.id}`)
                        )}
                      </div>
                      <div className="tj-col-foot">
                        <QuickAddJobInput
                          target={{ boardId: board?.id }}
                          onAdd={handleQuickAddJob}
                          placeholder={`Add to ${board?.name}…`}
                        />
                      </div>
                    </div>
                  );
                })}
              </>
            ))
          ) : (
            /* Specific department view: Open Jobs + custom boards for that department */
            (<>
              {/* My Jobs / Open Jobs Column — dynamic based on whether viewing own dept */}
              <div className={colClass(`mine:${_effectiveDeptId || 'all'}`)}>
                <div className="tj-col-head">
                  <div style={{ minWidth: 0 }}>
                    <h2 className="tj-col-title">{isViewingOwnDept ? 'My jobs' : 'Open jobs'}</h2>
                    <p className="tj-col-sub">{isViewingOwnDept ? 'Everything assigned to you' : departmentFilter?.label}</p>
                  </div>
                  <span className="tj-col-count">
                    {splitByDay(
                      (isViewingOwnDept ? myJobsItems : openJobsForSelectedDept)
                        ?.filter(i => i?.status !== 'completed'),
                    )?.today?.length} today
                  </span>
                  <button type="button" className="tj-col-focus" title="Open this board on its own"
                    onClick={() => focusBoard(`mine:${_effectiveDeptId || 'all'}`)}>
                    <Icon name="Maximize2" size={13} />
                  </button>
                </div>
                <div className="tj-col-body">
                  {/* The team's inbox from other teams sits above its own work. */}
                  {renderFromTeams(incomingFromTeams, `fromteams:${selectedDeptId}`)}
                  {jobsLoading ? (
                    renderColumnLoading()
                  ) : (isViewingOwnDept ? myJobsItems : openJobsForSelectedDept)?.length === 0 ? (
                    (incomingFromTeams?.length > 0 ? null : renderColumnEmpty(
                      isViewingOwnDept ? 'Check' : 'Inbox',
                      isViewingOwnDept ? 'Nothing on your list' : `No open jobs for ${departmentFilter?.label}`,
                      hasToolbarQuery
                        ? 'No jobs match your search or filters.'
                        : 'Nothing due today and nothing overdue.'
                    ))
                  ) : (
                    renderDayColumn(isViewingOwnDept ? myJobsItems : openJobsForSelectedDept, `mine:${_effectiveDeptId || 'all'}`)
                  )}
                </div>
                {canQuickAddToDept(selectedDeptId) && (
                  <div className="tj-col-foot">
                    <QuickAddJobInput
                      target={{ departmentId: selectedDeptId, assignToMe: isViewingOwnDept }}
                      onAdd={handleQuickAddJob}
                      placeholder={isViewingOwnDept
                        ? 'Add a job for yourself…'
                        : `Add a job for ${departmentFilter?.label}…`}
                    />
                  </div>
                )}
              </div>
              {/* Board Columns — dnd-kit sortable */}
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={({ active }) => setActiveDragId(active?.id)}
                onDragEnd={handleDndDragEnd}
                onDragCancel={() => setActiveDragId(null)}
              >
                <SortableContext
                  items={orderedBoards?.map(b => b?.id)}
                  strategy={horizontalListSortingStrategy}
                >
                  {orderedBoards?.map((board, boardIdx) => {
                    const boardItems = getBoardItems(board?.id);
                    const showQuickAdd = canShowQuickAdd(board);
                    const personal = isPrivateBoardOwner(board, currentUserId);
                    const openCount = boardItems?.filter(i => i?.status !== 'completed')?.length;
                    const deptId = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : null;
                    const displayBoardName = (deptId && board?.names?.[deptId]) ? board?.names?.[deptId] : (board?.name || 'Board');
                    const boardCanAdd = _canAddJob;
                    const boardCanDelete = _canDeleteBoard;
                    const boardCanRename = _canRenameBoard;
                    const isBeingDragged = draggingBoardId === board?.id;
                    const isDragOver = dragOverBoardId === board?.id;
                    const isShaking = shakingBoardId === board?.id;
                    const shiftStyle = getBoardShiftStyle(boardIdx, orderedBoards?.length);
                    return (
                      <SortableBoardWrapper key={board?.id} id={board?.id}>
                        {(dndListeners) => (
                        <div
                          data-board-id={board?.id}
                          className={`${colClass(`board:${board?.id}`)}${activeDragId === board?.id ? ' dragging' : ''}`}
                          style={{ cursor: activeDragId === board?.id ? 'grabbing' : undefined }}
                        >
                          {/* Board header: drag handle area — listeners applied here, blocked on interactive children */}
                          <div
                            className="tj-col-head grab"
                            {...(() => {
                              const { onPointerDown: _dndPD, ...restListeners } = dndListeners || {};
                              return restListeners;
                            })()}
                            onPointerDown={(e) => {
                              const target = e?.target;
                              const blocked =
                                target?.closest('button') ||
                                target?.closest('a') ||
                                target?.closest('input') ||
                                target?.closest('textarea') ||
                                target?.closest('select') ||
                                target?.closest('[role="button"]') ||
                                target?.closest('[contenteditable]');
                              if (blocked) {
                                e?.stopPropagation();
                                return;
                              }
                              dndListeners?.onPointerDown?.(e);
                            }}
                          >
                            {editingBoardId === board?.id ? (
                              <input
                                autoFocus
                                type="text"
                                value={editingBoardName}
                                onChange={(e) => setEditingBoardName(e?.target?.value)}
                                onBlur={() => handleBoardTitleSave(board?.id)}
                                onKeyDown={(e) => handleBoardTitleKeyDown(e, board?.id)}
                                className="tj-col-nameinput"
                                onClick={(e) => e?.stopPropagation()}
                                data-no-dnd="true"
                              />
                            ) : (
                              boardCanRename ? (
                                /* Rendered as a button so the header's drag handler
                                   lets the click through to start an inline rename. */
                                <button
                                  type="button"
                                  className="tj-col-title rename"
                                  title="Rename board"
                                  onClick={(e) => { e?.stopPropagation(); handleBoardTitleClick(board); }}
                                >
                                  {displayBoardName}
                                </button>
                              ) : (
                                <h2 className="tj-col-title">{displayBoardName}</h2>
                              )
                            )}
                            <button
                              type="button"
                              className="tj-col-focus"
                              title="Open this board on its own"
                              data-no-dnd="true"
                              onClick={(e) => { e?.stopPropagation(); focusBoard(`board:${board?.id}`); }}
                            >
                              <Icon name="Maximize2" size={13} />
                            </button>
                            {(boardCanAdd || boardCanDelete) && (
                              <div className="relative" onClick={e => e?.stopPropagation()}>
                                <button
                                  onClick={() => setShowBoardMenu(showBoardMenu === board?.id ? null : board?.id)}
                                  className="tj-col-menubtn"
                                  title="Board options"
                                >
                                  <Icon name="MoreHorizontal" size={16} />
                                </button>
                                {showBoardMenu === board?.id && (
                                  <div className="tj-col-menu">
                                    {boardCanAdd && (
                                      <button
                                        onClick={() => { setShowCreateCardBoardId(board?.id); setShowCreateCard('task'); setShowBoardMenu(null); }}
                                        className="tj-menuitem"
                                      >
                                        <Icon name="Plus" size={14} />Add job
                                      </button>
                                    )}
                                    <button
                                      onClick={() => { setMoveBoardId(board?.id); setShowBoardMenu(null); }}
                                      className="tj-menuitem"
                                    >
                                      <Icon name="ArrowLeftRight" size={14} />Move board
                                    </button>
                                    {boardCanDelete && (
                                      <button
                                        onClick={() => handleDeleteBoard(board?.id)}
                                        className="tj-menuitem danger"
                                      >
                                        <Icon name="Trash2" size={14} />Delete board
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                          <div className="tj-col-body">
                            {openCount === 0 ? (
                              /* No OPEN jobs — show the same filled empty state
                                 whether or not the board has completed ones, so
                                 every board reads alike instead of a board with
                                 only done work looking half-empty. Completed
                                 jobs (if any) still appear in their band below. */
                              <>
                                {renderColumnEmpty('Inbox',
                                  boardItems?.length === 0 ? 'Nothing on this board' : 'No jobs open on this board',
                                  hasToolbarQuery
                                    ? 'No jobs match your search or filters.'
                                    : 'Add a job to get this board moving.')}
                                {boardItems?.length > 0 && renderColumnItems(
                                  boardItems?.filter(i => i?.status === 'completed'),
                                  `board:${board?.id}`,
                                )}
                              </>
                            ) : (
                              renderColumnItems(boardItems, `board:${board?.id}`)
                            )}
                            <div className="tj-col-foot">
                              <div data-no-dnd="true">
                                {showQuickAdd ? (
                                  <QuickAddJobInput
                                    target={{ boardId: board?.id }}
                                    onAdd={handleQuickAddJob}
                                    placeholder={`Add a job to ${board?.name || 'this board'}…`}
                                  />
                                ) : (
                                  boardCanAdd && (
                                    <button
                                      onClick={() => { setShowCreateCardBoardId(board?.id); setShowCreateCard('task'); }}
                                      className="tj-addjob"
                                    >
                                      <Icon name="Plus" size={14} />Add job
                                    </button>
                                  )
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                        )}
                      </SortableBoardWrapper>
                    );
                  })}
                </SortableContext>
                {/* DragOverlay: ghost card shown while dragging */}
                <DragOverlay>
                  {activeDragId ? (() => {
                    const board = orderedBoards?.find(b => b?.id === activeDragId);
                    if (!board) return null;
                    const deptId = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : null;
                    const displayBoardName = (deptId && board?.names?.[deptId]) ? board?.names?.[deptId] : (board?.name || 'Board');
                    return (
                      <div className="tj-col dragging" style={{ transform: 'rotate(1deg)', opacity: 0.96 }}>
                        <div className="tj-col-head">
                          <h2 className="tj-col-title">{displayBoardName}</h2>
                        </div>
                        <div className="tj-col-body">
                          <div className="tj-empty" style={{ padding: '20px 12px' }}>
                            <Icon name="GripVertical" size={20} style={{ color: '#C65A1A' }} />
                          </div>
                        </div>
                      </div>
                    );
                  })() : null}
                </DragOverlay>
              </DndContext>
              {/* Your private boards follow you onto whatever team view you are
                  on — they are yours, so they stay one glance away rather than
                  living only in the All view. Deduped against the team boards
                  above so a private board that also sits in this department's
                  order is not drawn twice. */}
              {myPersonalBoards
                ?.filter(board => !orderedBoards?.some(o => o?.id === board?.id))
                ?.map(board => {
                  const boardItems = getBoardItems(board?.id);
                  const boardOpen = boardItems?.filter(i => i?.status !== 'completed')?.length;
                  return (
                    <div className={colClass(`board:${board?.id}`)} key={board?.id}>
                      <div className="tj-col-head">
                        <div style={{ minWidth: 0 }}>
                          <h2 className="tj-col-title">{board?.name}</h2>
                          <p className="tj-col-sub">
                            <Icon name="Lock" size={10} /> Just you
                          </p>
                        </div>
                        <span className="tj-col-count">{boardOpen} open</span>
                        <button type="button" className="tj-col-focus" title="Open this board on its own"
                          onClick={() => focusBoard(`board:${board?.id}`)}>
                          <Icon name="Maximize2" size={13} />
                        </button>
                      </div>
                      <div className="tj-col-body">
                        {jobsLoading ? (
                          renderColumnLoading()
                        ) : boardItems?.length === 0 ? (
                          renderColumnEmpty('Lock', 'Nothing on this list',
                            hasToolbarQuery
                              ? 'No jobs match your search or filters.'
                              : 'Yours alone — add the first thing below.')
                        ) : (
                          renderColumnItems(boardItems, `board:${board?.id}`)
                        )}
                      </div>
                      <div className="tj-col-foot">
                        <QuickAddJobInput
                          target={{ boardId: board?.id }}
                          onAdd={handleQuickAddJob}
                          placeholder={`Add to ${board?.name}…`}
                        />
                      </div>
                    </div>
                  );
                })}
              {/* New Board Card — only in the all-boards view, not a focused board */}
              {_canCreateBoard && !focusKey && (
                <button onClick={() => setShowCreateBoard(true)} className="tj-newboard">
                  <span className="tj-newboard-ico"><Icon name="Plus" size={21} /></span>
                  <span className="tj-newboard-t">New board</span>
                  <span className="tj-newboard-s">Create a custom board for your team</span>
                </button>
              )}

              {/* Move Board Modal */}
              {moveBoardId && (() => {
                const movingBoard = orderedBoards?.find(b => b?.id === moveBoardId);
                const deptId = _effectiveDeptId && _effectiveDeptId !== 'ALL' ? _effectiveDeptId : null;
                const movingBoardName = movingBoard ? ((deptId && movingBoard?.names?.[deptId]) ? movingBoard?.names?.[deptId] : (movingBoard?.name || 'Board')) : '';
                const currentIndex = orderedBoards?.findIndex(b => b?.id === moveBoardId);
                return (
                  <ModalShell onClose={() => setMoveBoardId(null)} panelClassName="tjm-panel">
                    <div className="tjm-head">
                      <h2 className="tjm-title">Move board</h2>
                      <button onClick={() => setMoveBoardId(null)} className="tjm-x" title="Close">
                        <Icon name="X" size={18} />
                      </button>
                    </div>
                    <p className="tjm-sub">Move <strong>{movingBoardName}</strong> to position:</p>
                    <div className="tjm-list">
                      {orderedBoards?.map((b, idx) => {
                        const bName = (deptId && b?.names?.[deptId]) ? b?.names?.[deptId] : (b?.name || 'Board');
                        const isCurrent = b?.id === moveBoardId;
                        return (
                          <button
                            key={b?.id}
                            disabled={isCurrent}
                            onClick={() => handleMoveBoard(moveBoardId, idx)}
                            className={`tjm-item${isCurrent ? ' current' : ''}`}
                          >
                            <span className="tjm-num">{idx + 1}</span>
                            {bName}
                            {isCurrent && <span className="tjm-tag">current</span>}
                          </button>
                        );
                      })}
                    </div>
                    <button className="tjm-cancel" onClick={() => setMoveBoardId(null)}>Cancel</button>
                  </ModalShell>
                );
              })()}
            </>)
          )}
        </div>

        {/* Floating action bar (mobile only — see CSS). Keeps History and the
            scheduler (Manage duties) as an always-visible cue at the bottom,
            so the header stays clean. All-boards view only; Manage duties is
            weighted in terracotta as the key action. */}
        {!focusKey && (canShowArchive || canManageDuties) && (
          <>
            <div className="tj-actionbar-fade" aria-hidden="true" />
            <div className="tj-actionbar">
              {canShowArchive && (
                <button className="tj-ab-btn" onClick={() => setShowArchiveModal(true)}>
                  <Icon name="Archive" size={16} />
                  <span>History</span>
                </button>
              )}
              {canManageDuties && (
                <button
                  className="tj-ab-btn key"
                  onClick={() => navigate('/duty-sets-rotation-management')}
                >
                  <Icon name="CalendarDays" size={16} />
                  <span>Manage duties</span>
                </button>
              )}
            </div>
          </>
        )}

        {/* Create Board Modal */}
        {showCreateBoard && (
          <ModalShell
            onClose={() => { setShowCreateBoard(false); setNewBoardName(''); setNewBoardDescription(''); }}
            isDirty={!!newBoardName?.trim() || !!newBoardDescription?.trim()}
            panelClassName="jm-panel sm"
          >
            <div className="jm-head">
              <div>
                <p className="jm-eyebrow">Jobs</p>
                <h2 className="jm-title">New board</h2>
                <p className="jm-sub">
                  Boards group jobs for {departmentFilter?.id && departmentFilter?.id !== 'ALL'
                    ? departmentFilter?.label
                    : 'your team'}.
                </p>
              </div>
              <button
                onClick={() => { setShowCreateBoard(false); setNewBoardName(''); setNewBoardDescription(''); }}
                className="jm-x"
                title="Close"
              >
                <Icon name="X" size={18} />
              </button>
            </div>
            <div className="jm-body">
              <div className="jm-section">
                <label className="jm-label" htmlFor="tj-board-name">
                  Board name<span className="req">required</span>
                </label>
                <input
                  id="tj-board-name"
                  autoFocus
                  type="text"
                  className="jm-input"
                  placeholder="e.g. Guest turnaround"
                  value={newBoardName}
                  onChange={(e) => setNewBoardName(e?.target?.value)}
                  onKeyDown={(e) => { if (e?.key === 'Enter') { e?.preventDefault(); handleCreateBoard(); } }}
                />
              </div>
              {/* Boards the vessel already has that are not on this page.
                  Leaving one off is a view preference, not a deletion, so it
                  has to be one click to bring back. */}
              {boardsNotShown?.length > 0 && (
                <div className="jm-section">
                  <p className="jm-label">
                    Or show a board you already have
                  </p>
                  <div className="jm-pills">
                    {boardsNotShown?.map(b => (
                      <button
                        key={b?.id}
                        type="button"
                        className="jm-pill"
                        onClick={() => { showExistingBoard(b?.id); setShowCreateBoard(false); }}
                      >
                        <Icon name="Plus" size={12} />
                        {b?.name || 'Board'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="jm-section">
                <label className="jm-label" htmlFor="tj-board-desc">
                  Description<span className="opt">optional</span>
                </label>
                <textarea
                  id="tj-board-desc"
                  className="jm-textarea"
                  placeholder="What belongs on this board?"
                  value={newBoardDescription}
                  onChange={(e) => setNewBoardDescription(e?.target?.value)}
                />
              </div>
              <div className="jm-section">
                <p className="jm-label">Who can see it</p>
                <div className="jm-pills">
                  <button
                    type="button"
                    className={`jm-pill${!newBoardPrivate && !isCrew(effectiveTier) ? ' on' : ''}`}
                    onClick={() => setNewBoardPrivate(false)}
                    disabled={isCrew(effectiveTier)}
                  >
                    <Icon name="Users" size={13} />
                    The department
                  </button>
                  <button
                    type="button"
                    className={`jm-pill${newBoardPrivate || isCrew(effectiveTier) ? ' on' : ''}`}
                    onClick={() => setNewBoardPrivate(true)}
                  >
                    <Icon name="Lock" size={13} />
                    Just me
                  </button>
                </div>
                <p className="jm-hint">
                  {newBoardPrivate || isCrew(effectiveTier)
                    ? 'A personal list. Nobody else sees this board or anything on it.'
                    : 'Everyone in this department sees this board.'}
                </p>
              </div>
            </div>
            <div className="jm-foot">
              <button
                className="jm-btn ghost"
                onClick={() => {
                  setShowCreateBoard(false); setNewBoardName('');
                  setNewBoardDescription(''); setNewBoardPrivate(false);
                }}
              >
                Cancel
              </button>
              <div className="spacer" />
              <button className="jm-btn primary" onClick={handleCreateBoard} disabled={!newBoardName?.trim()}>
                <Icon name="Plus" size={15} />
                Create board
              </button>
            </div>
          </ModalShell>
        )}

        {/* Create Task Modal */}
        {showCreateCard === 'task' && (
          <CreateTaskModal
            boards={boards}
            defaultBoardId={showCreateCardBoardId}
            onClose={() => { setShowCreateCard(null); setShowCreateCardBoardId(null); }}
            onSubmit={handleCreateTask}
            onCreate={handleCreateTask}
            currentUser={enhancedUser}
            activeTenantId={activeTenantId}
            selectedDepartmentId={departmentFilter?.id !== 'ALL' ? departmentFilter?.id : userDepartmentId}
            teamMembers={teamMembers}
            currentTenantMember={currentTenantMember}
            propTenantMember={currentTenantMember}
            departments={departments}
            propDepartments={departments}
            activeTenantIdProp={activeTenantId}
            currentUserProp={enhancedUser}
          />
        )}

        {/* Photo lightbox — opened from a card thumbnail, pages through that
            job's photos. */}
        {lightbox && createPortal(
          <div className="tj-lightbox" onClick={() => setLightbox(null)} role="dialog" aria-modal="true">
            <button type="button" className="tj-lightbox-x" title="Close"><Icon name="X" size={22} /></button>
            {lightbox.urls.length > 1 && (
              <button type="button" className="tj-lightbox-nav prev"
                onClick={(e) => { e.stopPropagation(); lightboxStep(-1); }}>
                <Icon name="ChevronLeft" size={26} />
              </button>
            )}
            <img src={lightbox.urls[lightbox.index]} alt="Job photo" onClick={(e) => e.stopPropagation()} />
            {lightbox.urls.length > 1 && (
              <button type="button" className="tj-lightbox-nav next"
                onClick={(e) => { e.stopPropagation(); lightboxStep(1); }}>
                <Icon name="ChevronRight" size={26} />
              </button>
            )}
            {lightbox.urls.length > 1 && (
              <div className="tj-lightbox-count">{lightbox.index + 1} / {lightbox.urls.length}</div>
            )}
          </div>,
          document.body,
        )}

        {/* Card Detail Modal */}
        {selectedCard && (
          <CardDetailModal
            card={selectedCard}
            onClose={() => setSelectedCard(null)}
            onUpdate={handleCardUpdate}
            onDelete={handleCardDelete}
            onComplete={(cardId, completedBy) => {
              const job = cards?.find(c => c?.id === cardId) || supabaseJobs?.find(c => c?.id === cardId) || selectedCard;
              completeWithStockGuard(job, () => handleCompleteTask(cardId, completedBy));
            }}
            onArchive={() => {}}
            onUnarchive={() => {}}
            currentUser={enhancedUser}
            isChiefStew={isChief(effectiveTier)}
            teamMembers={teamMembers}
            modalMode={calcJobModalMode(effectiveTier, selectedDeptId, userDepartmentId, isPrivateJobOwner(selectedCard, currentUserId))}
            activeTenantId={activeTenantId}
            departments={departments}
            /* These default to false in the modal and were never passed, so the
               checklist, its notes and the duty set checkboxes all rendered
               disabled. Whoever can complete the job can work its tasks. */
            canInteract={!tierLoading && canCompleteJob(
              effectiveTier, selectedDeptId, userDepartmentId,
              isPrivateJobOwner(selectedCard, currentUserId),
            )}
            canFullEdit={_canEditDept}
            docked={detailDocked}
          />
        )}

        {/* Confirm before a completion takes real stock off the shelf */}
        {stockConfirm && (
          <ModalShell onClose={() => setStockConfirm(null)} panelClassName="jm-panel sc-panel">
            <div className="jm-head">
              <div>
                <p className="jm-eyebrow">Jobs</p>
                <h2 className="jm-title">Use stock?</h2>
                <p className="jm-sub">Completing this job takes these off the shelf.</p>
              </div>
              <button onClick={() => setStockConfirm(null)} className="jm-x" title="Close">
                <Icon name="X" size={18} />
              </button>
            </div>
            <div className="sc-body">
              <ul className="sc-list">
                {stockConfirm.links.map((l, i) => (
                  <li key={i} className="sc-item">
                    <span className="sc-qty">{l.qty}{l.unit && l.unit !== 'each' ? ` ${l.unit}` : '×'}</span>
                    <span className="sc-name">{l.name}{l.size ? ` · ${l.size}` : ''}</span>
                  </li>
                ))}
              </ul>
              <p className="jm-hint">This changes real stock. Reopening the job puts it back.</p>
            </div>
            <div className="jm-foot">
              <button type="button" className="jm-btn ghost" onClick={() => setStockConfirm(null)}>Cancel</button>
              <div className="spacer" />
              <button
                type="button"
                className="jm-btn primary"
                onClick={() => { const p = stockConfirm?.proceed; setStockConfirm(null); p?.(); }}
              >
                Complete &amp; use stock
              </button>
            </div>
          </ModalShell>
        )}

        {/* Job Edit Modal */}
        {editingJob && (
          <JobEditModal
            job={editingJob}
            /* Without these the modal has no boards to offer (so a job that
               lives on Additional jobs reads "— No board —"), no tenant and
               no user, so the assignee fetch cannot run and Interior reads
               "No eligible crew in this department". */
            boards={boards}
            departments={departments}
            currentUser={enhancedUser}
            currentUserTier={effectiveTier}
            activeTenantId={activeTenantId}
            onClose={() => setEditingJob(null)}
            onSave={(updatedJob) => {
              const updatedCards = cards?.map(c => c?.id === updatedJob?.id ? updatedJob : c);
              setCards(updatedCards); saveCards(updatedCards); setEditingJob(null);
              fetchJobsFromSupabase(departmentFilter);
            }}
            onSaved={(updatedJob) => {
              const updatedCards = cards?.map(c => c?.id === updatedJob?.id ? updatedJob : c);
              setCards(updatedCards); saveCards(updatedCards); setEditingJob(null);
              fetchJobsFromSupabase(departmentFilter);
            }}
            onAccepted={(acceptedJob) => {
              const updatedCards = cards?.map(c => c?.id === acceptedJob?.id ? acceptedJob : c);
              setCards(updatedCards);
              saveCards(updatedCards);
              setEditingJob(null);
              // Notify sender of acceptance
              const senderId = editingJob?.created_by || editingJob?.createdBy;
              if (senderId) {
                const acceptorDept = currentTenantMember?.department?.name || enhancedUser?.department || 'your department';
                notifySenderAccepted({
                  senderId,
                  jobTitle: editingJob?.title || 'Job',
                  jobId: editingJob?.supabase_id || editingJob?.id,
                  byDept: acceptorDept,
                });
              }
              fetchJobsFromSupabase(departmentFilter);
            }}
            currentUser={enhancedUser}
            currentUserTier={effectiveTier}
            activeTenantId={activeTenantId}
          />
        )}

        {/* Job Archive Calendar Modal */}
        {showArchiveModal && (
          <JobArchiveCalendarModal
            onClose={() => setShowArchiveModal(false)}
            activeTenantId={activeTenantId}
            effectiveTier={effectiveTier}
            userDepartmentId={userDepartmentId}
            currentUserId={currentUserId}
            departments={departments}
            boards={boards}
          />
        )}
      </>
      )}
      </div>
    </div>
  );
};

export default TeamJobsManagement;