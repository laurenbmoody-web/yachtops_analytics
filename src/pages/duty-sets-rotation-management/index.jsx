import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Header from '../../components/navigation/Header';
import Icon from '../../components/AppIcon';
import LogoSpinner from '../../components/LogoSpinner';
import { useAuth } from '../../contexts/AuthContext';
import { useTenant } from '../../contexts/TenantContext';
import { supabase } from '../../lib/supabaseClient';
import { hasCommandAccess, hasChiefAccess } from '../../utils/authStorage';
import DutySetTemplateCard from './components/DutySetTemplateCard';
import RotationCalendar from './components/RotationCalendar';
import DutyHistory from './components/DutyHistory';
import CreateTemplateModal from './components/CreateTemplateModal';
import EditTemplateModal from './components/EditTemplateModal';
import BundleModal from './components/BundleModal';
import '../../styles/editorial.css';
import './duty-sets.css';

// No sort chosen \u2192 the page keeps its own natural (created) order and the
// button just reads "Sort". Picking an option switches to that order.
const DEFAULT_TEMPLATE_SORT = 'default';

const TEMPLATE_SORT_OPTIONS = [
  { value: 'name-asc', label: 'Name (A \u2192 Z)' },
  { value: 'name-desc', label: 'Name (Z \u2192 A)' },
  { value: 'duration-asc', label: 'Shortest first' },
  { value: 'duration-desc', label: 'Longest first' },
  { value: 'tasks-desc', label: 'Most tasks' },
];

const DutySetsRotationManagement = () => {
  const navigate = useNavigate();
  const { currentUser, tenantRole, session, bootstrapComplete } = useAuth();
  const { activeTenantId, loadingTenant, currentTenantMember, memberships } = useTenant();
  const [view, setView] = useState('templates'); // 'templates' or 'rotation'
  const [showCreateTemplate, setShowCreateTemplate] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // Mobile only: the search collapses to a magnifier until tapped, then
  // expands to the typing line (desktop always shows the full field). One
  // flag is enough since only one view's toolbar is on screen at a time.
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterBoard, setFilterBoard] = useState('all');
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [showDeptMenu, setShowDeptMenu] = useState(false);
  const [showBoardMenu, setShowBoardMenu] = useState(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [lastDoneById, setLastDoneById] = useState({});
  const [sortBy, setSortBy] = useState(DEFAULT_TEMPLATE_SORT);
  const sortLabel = TEMPLATE_SORT_OPTIONS?.find(o => o?.value === sortBy)?.label;

  // Department state
  const [departments, setDepartments] = useState([]);
  const [selectedDepartmentId, setSelectedDepartmentId] = useState(null);

  // Real duty set templates from Supabase
  const [templates, setTemplates] = useState([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);

  // Reusable bundles — chief-defined groups of duties that Auto-fill rotates
  // as one unit.
  const [bundles, setBundles] = useState([]);
  const [editingBundle, setEditingBundle] = useState(null); // bundle obj, or {} for new
  const [showBundleMenu, setShowBundleMenu] = useState(false);
  // Schedule view — search/sort the crew rows (fills the controls bar so it
  // reads the same as the Duties view rather than sitting empty)
  const [schedSearch, setSchedSearch] = useState('');
  const [histSearch, setHistSearch] = useState('');
  const [schedSort, setSchedSort] = useState('default');
  const [showSchedSort, setShowSchedSort] = useState(false);

  // Collapse the mobile search whenever the user switches tab, so each view
  // opens showing its controls (search + dept + sort) on one row.
  useEffect(() => { setSearchOpen(false); }, [view]);
  const searchInputRef = useRef(null);

  // Shared search field for all three views. On desktop it is always the full
  // field; on mobile it sits as a magnifier on the controls row until tapped,
  // then expands to the typing line (the toolbar's `searching` class hides the
  // dept + sort controls while it is open). The collapse button clears + closes.
  const renderSearch = (value, onChange, placeholder) => {
    // Expanded when the user tapped the magnifier OR there is an active term —
    // a live filter should never hide behind the collapsed magnifier.
    const isOpen = searchOpen || !!value;
    return (
      <div
        className={`dsr-search${isOpen ? ' open' : ''}`}
        onClick={() => { if (!isOpen) { setSearchOpen(true); requestAnimationFrame(() => searchInputRef?.current?.focus()); } }}
      >
        <Icon name="Search" size={15} />
        <input
          ref={searchInputRef}
          type="text"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e?.target?.value)}
        />
        {value && (
          <button className="dsr-search-clear" onClick={(e) => { e?.stopPropagation(); onChange(''); }} title="Clear search">
            <Icon name="X" size={14} />
          </button>
        )}
        {isOpen && (
          <button className="dsr-search-collapse" onClick={(e) => { e?.stopPropagation(); onChange(''); setSearchOpen(false); }} title="Close search">
            <Icon name="X" size={16} />
          </button>
        )}
      </div>
    );
  };

  // New-duty "+" that leads the controls row on mobile (desktop keeps the
  // header button; this one is hidden there and the header button is hidden on
  // mobile, see duty-sets.css). Hidden while the search is expanded.
  const renderNewDutyBtn = () => (canEdit ? (
    <button
      className="dsr-toolnew"
      onClick={() => setShowCreateTemplate(true)}
      title="New duty"
      aria-label="New duty"
    >
      <Icon name="Plus" size={18} />
    </button>
  ) : null);
  const SCHED_SORT_OPTIONS = [
    { value: 'position', label: 'Position (senior first)' },
    { value: 'name-asc', label: 'Name (A → Z)' },
    { value: 'name-desc', label: 'Name (Z → A)' },
  ];
  const schedSortLabel = SCHED_SORT_OPTIONS.find(o => o.value === schedSort)?.label;

  // ── Derive user department info ──
  const normalizedTenantRole = tenantRole?.toUpperCase()?.trim();
  const isCommandUser = normalizedTenantRole === 'COMMAND' || hasCommandAccess(currentUser);
  // HOD is pinned to their own department. Chief can switch into other
  // departments (to view, not edit — see canEdit below).
  const isHodUser = !isCommandUser && normalizedTenantRole === 'HOD' && !hasChiefAccess(currentUser);
  const isChiefUser = !isCommandUser && !isHodUser && (
    normalizedTenantRole === 'CHIEF' ||
    hasChiefAccess(currentUser)
  );
  const userDepartmentId = currentTenantMember?.department_id || null;

  // Who is actually doing this. currentUser comes from a localStorage account
  // record that a Supabase sign-in never writes, so its id is usually null —
  // and a null created_by is how every rotation job on the vessel ended up
  // stamped with one arbitrary chief's name. The session user is the real one.
  const actingUserId = session?.user?.id || currentUser?.id || null;

  // ── Effective department_id to use ──
  // HOD is locked to their own department; COMMAND and CHIEF follow the picker.
  const effectiveDepartmentId = isHodUser
    ? userDepartmentId
    : selectedDepartmentId;

  // ── Edit vs view ──
  // COMMAND edits anywhere. CHIEF and HOD edit only their OWN department; a
  // chief who has switched into another department can look but not touch,
  // mirroring the Jobs board.
  const isOwnDeptView = !!effectiveDepartmentId && effectiveDepartmentId === userDepartmentId;
  const canEdit = isCommandUser || isOwnDeptView;

  // ── Fetch departments ──
  const fetchDepartments = useCallback(async () => {
    if (!activeTenantId) return;
    try {
      const { data: rpcDepts, error: rpcError } = await supabase
        ?.rpc('get_tenant_departments', { p_tenant_id: activeTenantId });
      if (!rpcError && rpcDepts && rpcDepts?.length > 0) {
        setDepartments(rpcDepts);
        return;
      }
      // Fallback: direct query
      const { data: directDepts } = await supabase
        ?.from('departments')
        ?.select('id, name')
        ?.order('name');
      if (directDepts) setDepartments(directDepts);
    } catch (err) {
      console.warn('[DutySets] fetchDepartments error:', err);
    }
  }, [activeTenantId]);

  useEffect(() => {
    if (activeTenantId && !loadingTenant) {
      fetchDepartments();
    }
  }, [activeTenantId, loadingTenant, fetchDepartments]);

  // ── Set default selectedDepartmentId once ──
  // Everyone lands on their OWN department first — COMMAND and CHIEF included —
  // so the page opens on the same team as the Jobs board rather than jumping to
  // the first department alphabetically (e.g. Admin). This runs only while no
  // department is selected yet, so once a COMMAND or CHIEF user switches, we
  // don't yank them back. A user with no home department falls back to the
  // first department (waiting for the tenant to load so we don't pick wrongly).
  // HOD ignores this — effectiveDepartmentId is pinned to their own department.
  useEffect(() => {
    if (selectedDepartmentId) return;
    if (userDepartmentId) {
      setSelectedDepartmentId(userDepartmentId);
    } else if (!loadingTenant && departments?.length > 0) {
      setSelectedDepartmentId(departments?.[0]?.id);
    }
  }, [userDepartmentId, departments, selectedDepartmentId, loadingTenant]);

  // ── Fetch duty_set_templates from Supabase ──
  const fetchTemplates = useCallback(async () => {
    if (!activeTenantId || !effectiveDepartmentId) return;
    setLoadingTemplates(true);
    try {
      const { data, error } = await supabase
        ?.from('duty_set_templates')
        ?.select('id, name, category, estimated_duration, task_count, tasks, recurrence, department_id, tenant_id')
        ?.eq('tenant_id', activeTenantId)
        ?.eq('department_id', effectiveDepartmentId)
        ?.order('created_at', { ascending: true });

      if (error) throw error;

      // Normalize snake_case DB fields to camelCase for UI compatibility
      const normalized = data?.map(t => ({
        ...t,
        taskCount: t?.task_count,
        estimatedDuration: t?.estimated_duration,
        recurrence: t?.recurrence || { type: 'daily' },
      })) || [];

      setTemplates(normalized);
    } catch (err) {
      console.warn('[DutySets] fetchTemplates error:', err);
    } finally {
      setLoadingTemplates(false);
    }
  }, [activeTenantId, effectiveDepartmentId]);

  useEffect(() => {
    if (activeTenantId && effectiveDepartmentId) {
      fetchTemplates();
    } else {
      setTemplates([]);
    }
  }, [activeTenantId, effectiveDepartmentId, fetchTemplates]);

  // ── Fetch duty bundles ──
  const fetchBundles = useCallback(async () => {
    if (!activeTenantId || !effectiveDepartmentId) { setBundles([]); return; }
    try {
      const { data, error } = await supabase
        ?.from('duty_bundles')
        ?.select('id, name, template_ids, department_id, tenant_id')
        ?.eq('tenant_id', activeTenantId)
        ?.eq('department_id', effectiveDepartmentId)
        ?.order('created_at', { ascending: true });
      if (error) throw error;
      setBundles((data || []).map(b => ({ ...b, template_ids: Array.isArray(b?.template_ids) ? b.template_ids : [] })));
    } catch (err) {
      console.warn('[DutySets] fetchBundles error:', err);
    }
  }, [activeTenantId, effectiveDepartmentId]);

  useEffect(() => { fetchBundles(); }, [fetchBundles]);

  // ── Create / update a bundle ──
  const handleSaveBundle = async ({ id, name, templateIds }) => {
    if (!activeTenantId || !effectiveDepartmentId || !name?.trim()) return;
    const ids = (templateIds || []).filter(Boolean);
    try {
      if (id) {
        const { error } = await supabase?.from('duty_bundles')
          ?.update({ name: name.trim(), template_ids: ids, updated_at: new Date().toISOString() })
          ?.eq('id', id);
        if (error) throw error;
      } else {
        const { error } = await supabase?.from('duty_bundles')?.insert({
          tenant_id: activeTenantId,
          department_id: effectiveDepartmentId,
          name: name.trim(),
          template_ids: ids,
          created_by: actingUserId,
        });
        if (error) throw error;
      }
      setEditingBundle(null);
      await fetchBundles();
    } catch (err) {
      console.warn('[DutySets] saveBundle error:', err);
    }
  };

  const handleDeleteBundle = async (bundleId) => {
    try {
      const { error } = await supabase?.from('duty_bundles')?.delete()?.eq('id', bundleId);
      if (error) throw error;
      setBundles(prev => prev?.filter(b => b?.id !== bundleId));
    } catch (err) {
      console.warn('[DutySets] deleteBundle error:', err);
    }
  };

  // ── When was each task last ticked off? ──
  // Drives the monthly "last done" line and the over-three-weeks flag. One
  // query for the whole department; the newest row per task wins.
  const fetchLastDone = useCallback(async () => {
    if (!activeTenantId) return;
    try {
      const { data, error } = await supabase
        ?.from('duty_task_progress')
        ?.select('task_id, done_at')
        ?.eq('tenant_id', activeTenantId)
        ?.eq('done', true)
        ?.order('done_at', { ascending: false });
      if (error) throw error;
      const map = {};
      (data || [])?.forEach(r => { if (!map[r?.task_id]) map[r.task_id] = r?.done_at; });
      setLastDoneById(map);
    } catch (err) {
      console.warn('[DutySets] fetchLastDone error:', err);
    }
  }, [activeTenantId]);

  useEffect(() => { if (activeTenantId) fetchLastDone(); }, [activeTenantId, fetchLastDone]);

  // ── Create template → INSERT into Supabase ──
  const handleCreateTemplate = async (templateData) => {
    if (!activeTenantId || !effectiveDepartmentId) return;
    try {
      const { data: inserted, error } = await supabase
        ?.from('duty_set_templates')
        ?.insert({
          tenant_id: activeTenantId,
          department_id: effectiveDepartmentId,
          name: templateData?.name,
          category: templateData?.category || 'Daily Service',
          estimated_duration: templateData?.estimatedDuration || 30,
          task_count: templateData?.tasks?.length || 0,
          tasks: templateData?.tasks || [],
          // The modal has always collected this; it used to be dropped here.
          recurrence: templateData?.recurrence || { type: 'daily' },
          created_by: actingUserId,
        })
        ?.select()
        ?.single();

      if (error) throw error;

      if (inserted) {
        const normalized = {
          ...inserted,
          taskCount: inserted?.task_count,
          estimatedDuration: inserted?.estimated_duration,
          recurrence: inserted?.recurrence || { type: 'daily' },
        };
        setTemplates(prev => [...prev, normalized]);
      }
    } catch (err) {
      console.warn('[DutySets] createTemplate error:', err);
    }
    setShowCreateTemplate(false);
  };

  // ── Duplicate template → INSERT copy into Supabase ──
  const handleDuplicateTemplate = async (templateId) => {
    const template = templates?.find(t => t?.id === templateId);
    if (!template || !activeTenantId || !effectiveDepartmentId) return;
    try {
      const { data: inserted, error } = await supabase
        ?.from('duty_set_templates')
        ?.insert({
          tenant_id: activeTenantId,
          department_id: effectiveDepartmentId,
          name: `${template?.name} (Copy)`,
          category: template?.category,
          estimated_duration: template?.estimated_duration,
          task_count: template?.task_count,
          tasks: template?.tasks,
          recurrence: template?.recurrence || { type: 'daily' },
          created_by: actingUserId,
        })
        ?.select()
        ?.single();

      if (error) throw error;

      if (inserted) {
        const normalized = {
          ...inserted,
          taskCount: inserted?.task_count,
          estimatedDuration: inserted?.estimated_duration,
          recurrence: inserted?.recurrence || { type: 'daily' },
        };
        setTemplates(prev => [...prev, normalized]);
      }
    } catch (err) {
      console.warn('[DutySets] duplicateTemplate error:', err);
    }
  };

  // ── Delete template → DELETE from Supabase ──
  const handleDeleteTemplate = async (templateId) => {
    try {
      const { error } = await supabase
        ?.from('duty_set_templates')
        ?.delete()
        ?.eq('id', templateId);

      if (error) throw error;

      setTemplates(prev => prev?.filter(t => t?.id !== templateId));
    } catch (err) {
      console.warn('[DutySets] deleteTemplate error:', err);
    }
  };

  // ── Edit template → UPDATE in Supabase ──
  const handleEditTemplate = async (templateId, formData) => {
    try {
      const { data: updated, error } = await supabase
        ?.from('duty_set_templates')
        ?.update({
          name: formData?.name,
          category: formData?.category,
          estimated_duration: formData?.estimatedDuration,
          task_count: formData?.tasks?.length || 0,
          tasks: formData?.tasks,
          recurrence: formData?.recurrence || { type: 'daily' },
        })
        ?.eq('id', templateId)
        ?.select()
        ?.single();

      if (error) throw error;

      if (updated) {
        const normalized = {
          ...updated,
          taskCount: updated?.task_count,
          estimatedDuration: updated?.estimated_duration,
          recurrence: updated?.recurrence || { type: 'daily' },
        };
        setTemplates(prev => prev?.map(t => t?.id === templateId ? normalized : t));
      }
    } catch (err) {
      console.warn('[DutySets] editTemplate error:', err);
    }
    setEditingTemplate(null);
  };

  // ── Rename category inline ──
  const [renamingCategory, setRenamingCategory] = useState(null); // { old: string, value: string }

  const handleStartRenameCategory = (category) => {
    setRenamingCategory({ old: category, value: category });
  };

  const handleSaveRenameCategory = async () => {
    if (!renamingCategory) return;
    const { old: oldName, value: newName } = renamingCategory;
    const trimmed = newName?.trim();
    if (!trimmed || trimmed === oldName) {
      setRenamingCategory(null);
      return;
    }
    try {
      // Update all templates in this category
      const { error } = await supabase
        ?.from('duty_set_templates')
        ?.update({ category: trimmed })
        ?.eq('tenant_id', activeTenantId)
        ?.eq('department_id', effectiveDepartmentId)
        ?.eq('category', oldName);
      if (error) throw error;
      setTemplates(prev => prev?.map(t =>
        t?.category === oldName ? { ...t, category: trimmed } : t
      ));
    } catch (err) {
      console.warn('[DutySets] renameCategory error:', err);
    }
    setRenamingCategory(null);
  };

  const handleRenameCategoryKeyDown = (e) => {
    if (e?.key === 'Enter') { e?.preventDefault(); handleSaveRenameCategory(); }
    if (e?.key === 'Escape') setRenamingCategory(null);
  };

  // Filter templates
  const filteredTemplates = (() => {
    const matched = templates?.filter(template => {
      const matchesSearch = template?.name?.toLowerCase()?.includes(searchQuery?.toLowerCase());
      const matchesDuty = filterBoard === 'all' || template?.category === filterBoard;
      return matchesSearch && matchesDuty;
    }) || [];
    const dur = (t) => t?.estimatedDuration ?? t?.estimated_duration ?? 0;
    const tasks = (t) => t?.taskCount ?? t?.task_count ?? t?.tasks?.length ?? 0;
    return [...matched]?.sort((a, b) => {
      switch (sortBy) {
        case 'name-asc': return String(a?.name || '')?.localeCompare(String(b?.name || ''));
        case 'name-desc': return String(b?.name || '')?.localeCompare(String(a?.name || ''));
        case 'duration-asc': return dur(a) - dur(b);
        case 'duration-desc': return dur(b) - dur(a);
        case 'tasks-desc': return tasks(b) - tasks(a);
        default: return 0; // 'default' → keep the natural (created) order
      }
    });
  })();

  // Group by category
  const groupedTemplates = filteredTemplates?.reduce((acc, template) => {
    const category = template?.category || 'Other';
    if (!acc?.[category]) acc[category] = [];
    acc?.[category]?.push(template);
    return acc;
  }, {});

  // Duties/scheduling is a planning tool — COMMAND, CHIEF and HOD only. Crew
  // (and view-only) see and complete their issued duties on the Jobs board.
  const hasRotationAccess = (
    hasCommandAccess(currentUser) ||
    hasChiefAccess(currentUser) ||
    normalizedTenantRole === 'COMMAND' ||
    normalizedTenantRole === 'CHIEF' ||
    normalizedTenantRole === 'HOD'
  );

  // Templates shown per category, plus the meta-strip figures
  const templateCount = filteredTemplates?.length || 0;
  const categoryCount = Object.keys(groupedTemplates || {})?.length || 0;
  const activeDeptName =
    departments?.find(d => d?.id === (effectiveDepartmentId || userDepartmentId))?.name || 'All departments';
  const vesselName =
    memberships?.find(m => m?.tenant_id === activeTenantId)?.tenants?.name || '';

  // Which bundle(s) each duty belongs to — shown as a tag on its duty card
  const bundleNamesByTemplate = (() => {
    const map = {};
    (bundles || [])?.forEach(b => {
      (b?.template_ids || [])?.forEach(id => { (map[id] = map[id] || [])?.push(b?.name); });
    });
    return map;
  })();

  // ── View tabs — sit inside the content card's header strip (Option E).
  // Two tabs only: bundling now happens inside the Duties view itself. ──
  const renderTabs = () => (
    <div className="dsr-tabs">
      <button onClick={() => setView('templates')} className={`dsr-tab${view === 'templates' ? ' on' : ''}`}>
        <Icon name="FileText" size={15} />
        Duties
      </button>
      <button onClick={() => setView('rotation')} className={`dsr-tab${view === 'rotation' ? ' on' : ''}`}>
        <Icon name="CalendarDays" size={15} />
        Schedule
      </button>
      <button onClick={() => setView('history')} className={`dsr-tab${view === 'history' ? ' on' : ''}`}>
        <Icon name="History" size={15} />
        History
      </button>
    </div>
  );

  // ── Department picker — same control on every view's toolbar row ──
  // COMMAND and CHIEF can switch department (chief = view-only elsewhere);
  // HOD is locked to their own (a chip).
  const renderDeptPicker = () => {
    if ((isCommandUser || isChiefUser) && departments?.length > 0) {
      return (
        <div className="dsr-menuwrap" onClick={e => e?.stopPropagation()}>
          <button className="dsr-tool" onClick={() => { setShowDeptMenu(v => !v); setShowSortMenu(false); }}>
            <Icon name="Building2" size={15} />
            <span>{departments?.find(d => d?.id === selectedDepartmentId)?.name || 'Select department'}</span>
            <Icon name="ChevronDown" size={13} className={showDeptMenu ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>
          {showDeptMenu && (
            <div className="dsr-menu left">
              {departments?.map(d => (
                <button
                  key={d?.id}
                  className={`dsr-menuitem${selectedDepartmentId === d?.id ? ' on' : ''}`}
                  onClick={() => { setSelectedDepartmentId(d?.id); setShowDeptMenu(false); }}
                >
                  {d?.name}
                  {selectedDepartmentId === d?.id && <Icon name="Check" size={14} />}
                </button>
              ))}
            </div>
          )}
        </div>
      );
    }
    if (isHodUser && userDepartmentId && departments?.length > 0) {
      return (
        <span className="dsr-deptchip">
          <Icon name="Building2" size={14} />
          {departments?.find(d => d?.id === userDepartmentId)?.name || 'My department'}
        </span>
      );
    }
    return null;
  };

  // A read-only marker for chiefs who've switched into another department.
  const renderViewOnlyTag = () => (!canEdit ? (
    <span className="dsr-viewonly" title="You can view this department but only edit your own">
      <Icon name="Eye" size={13} />
      View only
    </span>
  ) : null);

  // Show loading while auth is bootstrapping
  if (!bootstrapComplete) {
    return (
      <div className="dsr-page">
        <Header />
        <div className="dsr-wrap">
          <div className="dsr-empty">
            <LogoSpinner size={32} className="mx-auto mb-4" />
            <p className="dsr-empty-s">Loading…</p>
          </div>
        </div>
      </div>
    );
  }

  // Redirect if not Command or Chief
  if (!hasRotationAccess) {
    return (
      <div className="dsr-page">
        <Header />
        <div className="dsr-wrap">
          <div className="dsr-empty">
            <div className="dsr-empty-ico"><Icon name="Lock" size={22} /></div>
            <h2 className="dsr-empty-t">Access restricted</h2>
            <p className="dsr-empty-s">
              Only Command, Chief and HOD can plan duties and rotations. You'll
              see and complete the duties issued to you on the Jobs board.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dsr-page" onClick={() => { setShowDeptMenu(false); setShowBoardMenu(false); setShowSortMenu(false); setShowBundleMenu(false); setShowSchedSort(false); }}>
      <Header />
      <div className="dsr-wrap">
        {/* Back to jobs — Manage rotation is reached from the Jobs header */}
        <button type="button" className="dsr-back" onClick={() => navigate('/team-jobs-management')}>
          <Icon name="ChevronLeft" size={16} />
          Back to Jobs
        </button>

        {/* Meta strip — canonical editorial inline data */}
        <p className="editorial-meta dsr-metastrip">
          <span className="dot">●</span>
          <span>Duties</span>
          <span className="bar" />
          <span className="muted">{activeDeptName}</span>
          <span className="bar" />
          <span>{templateCount} {templateCount === 1 ? 'Duty' : 'Duties'}</span>
          <span className="bar" />
          <span className="muted">{categoryCount} {categoryCount === 1 ? 'Category' : 'Categories'}</span>
        </p>

        {/* Header Row — page-level actions top-right, matching the Jobs page */}
        <div className="dsr-header">
          <div>
            <h1 className="dsr-headline">
              DUTIES<span className="punc">,</span> <em>on schedule</em><span className="punc">.</span>
            </h1>
          </div>
          <div className="dsr-actions">
            {renderViewOnlyTag()}
            {canEdit && (
              <button className="dsr-btn primary dsr-newduty-header" onClick={() => setShowCreateTemplate(true)}>
                <Icon name="Plus" size={15} />
                New duty
              </button>
            )}
          </div>
        </div>

        {/* Templates View */}
        {view === 'templates' && (
          <div>
            {/* Controls bar — search at the exact Jobs-page position/spacing */}
            <div className={`dsr-toolbar${(searchOpen || searchQuery) ? ' searching' : ''}`}>
              {renderNewDutyBtn()}
              {renderSearch(searchQuery, setSearchQuery, 'Search duties — name, category…')}

              <div className="dsr-toolrow">
                {renderDeptPicker()}
                {/* Sort — reads "Sort" until an order is chosen */}
                <div className="dsr-menuwrap" onClick={e => e?.stopPropagation()}>
                  <button
                    className={`dsr-tool${sortBy !== DEFAULT_TEMPLATE_SORT ? ' on' : ''}`}
                    onClick={() => { setShowSortMenu(v => !v); setShowDeptMenu(false); }}
                  >
                    <Icon name="ArrowUpDown" size={15} />
                    <span>Sort</span>
                    {sortLabel && <span className="dsr-tool-cur">· {sortLabel}</span>}
                    <Icon name="ChevronDown" size={13} className={showSortMenu ? 'rotate-180 transition-transform' : 'transition-transform'} />
                  </button>
                  {showSortMenu && (
                    <div className="dsr-menu">
                      {TEMPLATE_SORT_OPTIONS?.map(o => (
                        <button
                          key={o?.value}
                          className={`dsr-menuitem${sortBy === o?.value ? ' on' : ''}`}
                          onClick={() => { setSortBy(o?.value); setShowSortMenu(false); }}
                        >
                          {o?.label}
                          {sortBy === o?.value && <Icon name="Check" size={14} />}
                        </button>
                      ))}
                      <div className="dsr-menu-foot">
                        <button
                          className="dsr-menu-clear"
                          disabled={sortBy === DEFAULT_TEMPLATE_SORT}
                          onClick={() => setSortBy(DEFAULT_TEMPLATE_SORT)}
                        >
                          Reset
                        </button>
                        <button className="dsr-menu-done" onClick={() => setShowSortMenu(false)}>Done</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="dsr-viewcard">
              <div className="dsr-viewcard-bar">
                {renderTabs()}
                <div className="dsr-viewcard-barright">
                  {/* Bundles — a quiet dropdown, not a bar. Group duties that
                      rotate to one person in Auto-fill. */}
                  <div className="dsr-menuwrap" onClick={e => e?.stopPropagation()}>
                    <button
                      className="dsr-tool"
                      onClick={() => { setShowBundleMenu(v => !v); setShowDeptMenu(false); setShowSortMenu(false); }}
                      title="Group duties into bundles"
                    >
                      <Icon name="Layers" size={15} />
                      <span>Bundles</span>
                      {bundles?.length > 0 && <span className="dsr-tool-cur"><span className="dsr-tool-dot">· </span>{bundles.length}</span>}
                      <Icon name="ChevronDown" size={13} className={showBundleMenu ? 'rotate-180 transition-transform' : 'transition-transform'} />
                    </button>
                    {showBundleMenu && (
                      <div className="dsr-menu" style={{ minWidth: 248 }}>
                        <p className="dsr-menu-note">
                          <Icon name="Info" size={12} />
                          Bundled duties are scheduled together.
                        </p>
                        {bundles?.length === 0 ? (
                          <p className="dsr-menu-empty">No bundles yet. Group duties that should go to one person.</p>
                        ) : (
                          bundles.map(b => (
                            canEdit ? (
                              <button
                                key={b?.id}
                                className="dsr-menuitem"
                                onClick={() => { setEditingBundle(b); setShowBundleMenu(false); }}
                              >
                                <span className="dsr-menuitem-main">
                                  <Icon name="Layers" size={13} />
                                  {b?.name}
                                </span>
                                <span className="dsr-menuitem-count">{(b?.template_ids || [])?.length}</span>
                              </button>
                            ) : (
                              <div key={b?.id} className="dsr-menuitem static">
                                <span className="dsr-menuitem-main">
                                  <Icon name="Layers" size={13} />
                                  {b?.name}
                                </span>
                                <span className="dsr-menuitem-count">{(b?.template_ids || [])?.length}</span>
                              </div>
                            )
                          ))
                        )}
                        {canEdit && (
                          <div className="dsr-menu-foot">
                            <span />
                            <button
                              className="dsr-menu-done"
                              disabled={!templates?.length}
                              onClick={() => { setEditingBundle({}); setShowBundleMenu(false); }}
                            >
                              + New bundle
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="dsr-viewcard-body">
                {/* Template library */}
                {loadingTemplates ? (
                  <div className="dsr-empty">
                    <LogoSpinner size={32} className="mx-auto mb-4" />
                    <p className="dsr-empty-s">Loading templates…</p>
                  </div>
                ) : (
              <div>
                {Object.entries(groupedTemplates)?.map(([category, categoryTemplates]) => (
                  <div key={category} className="dsr-cat">
                    {/* The category heading only earns its place when duties span
                        more than one category — otherwise it just echoes the
                        department already shown in the picker and meta strip. */}
                    {categoryCount > 1 && (
                    <div className="dsr-cat-head">
                      {renamingCategory?.old === category ? (
                        <>
                          <input
                            autoFocus
                            type="text"
                            className="dsr-cat-input"
                            value={renamingCategory?.value}
                            onChange={(e) => setRenamingCategory(prev => ({ ...prev, value: e?.target?.value }))}
                            onKeyDown={handleRenameCategoryKeyDown}
                            onBlur={handleSaveRenameCategory}
                          />
                          <button className="dsr-cat-ok" onClick={handleSaveRenameCategory} title="Save">
                            <Icon name="Check" size={15} />
                          </button>
                          <button className="dsr-cat-cancel" onClick={() => setRenamingCategory(null)} title="Cancel">
                            <Icon name="X" size={15} />
                          </button>
                        </>
                      ) : (
                        <>
                          {canEdit ? (
                            <button
                              className="dsr-cat-name"
                              onClick={() => handleStartRenameCategory(category)}
                              title="Rename category"
                            >
                              {category}
                              <Icon name="Pencil" size={13} />
                            </button>
                          ) : (
                            <span className="dsr-cat-name static">{category}</span>
                          )}
                          <span className="dsr-cat-count">
                            {categoryTemplates?.length} {categoryTemplates?.length === 1 ? 'template' : 'templates'}
                          </span>
                        </>
                      )}
                    </div>
                    )}
                    <div className="dsr-grid">
                      {categoryTemplates?.map(template => (
                        <DutySetTemplateCard
                          key={template?.id}
                          template={template}
                          onDuplicate={handleDuplicateTemplate}
                          onDelete={handleDeleteTemplate}
                          onEdit={setEditingTemplate}
                          lastDoneById={lastDoneById}
                          bundleNames={bundleNamesByTemplate[template?.id] || []}
                          canEdit={canEdit}
                        />
                      ))}
                    </div>
                  </div>
                ))}

                {filteredTemplates?.length === 0 && (
                  <div className="dsr-empty">
                    <div className="dsr-empty-ico"><Icon name="FileText" size={22} /></div>
                    <h3 className="dsr-empty-t">
                      {searchQuery || filterBoard !== 'all'
                        ? 'No duties found'
                        : 'No duties yet for this department'}
                    </h3>
                    <p className="dsr-empty-s">
                      {searchQuery || filterBoard !== 'all'
                        ? 'Try adjusting your search or filter.'
                        : canEdit
                          ? 'Create your first one with the “New duty” button above.'
                          : 'This department has no duties set up yet.'}
                    </p>
                  </div>
                )}
              </div>
            )}
              </div>
            </div>
          </div>
        )}

        {/* Schedule View */}
        {view === 'rotation' && (
          <div>
            {/* Controls bar — crew search + department + sort, same shape as
                the Duties view so the bar isn't empty */}
            <div className={`dsr-toolbar${(searchOpen || schedSearch) ? ' searching' : ''}`}>
              {renderNewDutyBtn()}
              {renderSearch(schedSearch, setSchedSearch, 'Search crew…')}
              <div className="dsr-toolrow">
                {renderDeptPicker()}
                <div className="dsr-menuwrap" onClick={e => e?.stopPropagation()}>
                  <button
                    className={`dsr-tool${schedSort !== 'default' ? ' on' : ''}`}
                    onClick={() => { setShowSchedSort(v => !v); setShowDeptMenu(false); }}
                  >
                    <Icon name="ArrowUpDown" size={15} />
                    <span>Sort</span>
                    {schedSortLabel && <span className="dsr-tool-cur">· {schedSortLabel}</span>}
                    <Icon name="ChevronDown" size={13} className={showSchedSort ? 'rotate-180 transition-transform' : 'transition-transform'} />
                  </button>
                  {showSchedSort && (
                    <div className="dsr-menu">
                      {SCHED_SORT_OPTIONS?.map(o => (
                        <button
                          key={o?.value}
                          className={`dsr-menuitem${schedSort === o?.value ? ' on' : ''}`}
                          onClick={() => { setSchedSort(o?.value); setShowSchedSort(false); }}
                        >
                          {o?.label}
                          {schedSort === o?.value && <Icon name="Check" size={14} />}
                        </button>
                      ))}
                      <div className="dsr-menu-foot">
                        <button className="dsr-menu-clear" disabled={schedSort === 'default'} onClick={() => setSchedSort('default')}>Reset</button>
                        <button className="dsr-menu-done" onClick={() => setShowSchedSort(false)}>Done</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="dsr-viewcard">
              <div className="dsr-viewcard-bar">
                {renderTabs()}
              </div>
              <div className="dsr-viewcard-body sched">
                <RotationCalendar
                  templates={templates}
                  bundles={bundles}
                  departmentId={effectiveDepartmentId}
                  tenantId={activeTenantId}
                  currentUserId={actingUserId}
                  memberFilter={schedSearch}
                  memberSort={schedSort}
                  canEdit={canEdit}
                  departmentName={activeDeptName}
                  vesselName={vesselName}
                />
              </div>
            </div>
          </div>
        )}

        {/* History View */}
        {view === 'history' && (
          <div>
            <div className={`dsr-toolbar${(searchOpen || histSearch) ? ' searching' : ''}`}>
              {renderNewDutyBtn()}
              {renderSearch(histSearch, setHistSearch, 'Search by crew or duty…')}
              <div className="dsr-toolrow">
                {renderDeptPicker()}
              </div>
            </div>

            <div className="dsr-viewcard">
              <div className="dsr-viewcard-bar">
                {renderTabs()}
              </div>
              <div className="dsr-viewcard-body">
                <DutyHistory
                  tenantId={activeTenantId}
                  departmentId={effectiveDepartmentId}
                  memberFilter={histSearch}
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Create Template Modal */}
      {showCreateTemplate && (
        <CreateTemplateModal
          existingTemplates={templates}
          onClose={() => setShowCreateTemplate(false)}
          onCreate={handleCreateTemplate}
        />
      )}

      {editingTemplate && (
        <EditTemplateModal
          template={editingTemplate}
          existingTemplates={templates}
          onClose={() => setEditingTemplate(null)}
          onSave={handleEditTemplate}
        />
      )}

      {editingBundle && (
        <BundleModal
          bundle={editingBundle}
          templates={templates}
          onClose={() => setEditingBundle(null)}
          onSave={handleSaveBundle}
          onDelete={handleDeleteBundle}
        />
      )}
    </div>
  );
};

export default DutySetsRotationManagement;
