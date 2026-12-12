// Department guides — the pure decisions: which folders a person sees, which
// guides sit in them, and who may edit. No imports, so it runs under node
// --test. These mirror the database rules in 20261212090000_department_guides
// .sql for display only; the database is what actually enforces them.

export const VIRT_VESSEL = 'virt:vessel';
export const VIRT_PEOPLE = 'virt:people';
export const VIRT_DEPTS = 'virt:depts';
export const ALL_CREW = 'all';

export const GUIDE_KINDS = [
  { id: 'sop', label: 'SOP' },
  { id: 'quick_guide', label: 'Quick guide' },
  { id: 'area_guide', label: 'Area guide' },
  { id: 'handbook', label: 'Handbook' },
];
export const kindLabel = (id) => GUIDE_KINDS.find((k) => k.id === id)?.label || 'Guide';

/** tenant_members row → what the page needs to know about the reader. */
export function accessFrom(member, userId = null) {
  const tier = String(member?.permission_tier_override || member?.permission_tier || '').toUpperCase();
  // The ship's papers rules read permission_tier alone, so this one does too.
  const paperTier = String(member?.permission_tier || '').toUpperCase();
  return {
    userId,
    tier,
    isCommand: tier === 'COMMAND',
    isSenior: paperTier === 'COMMAND' || paperTier === 'CHIEF',
    departmentId: member?.department_id || null,
  };
}

/** departmentId null = vessel-wide, which only Command writes. */
export function canEditGuides(access, departmentId) {
  if (!access) return false;
  if (access.isCommand) return true;
  return ['CHIEF', 'HOD'].includes(access.tier) && !!departmentId && departmentId === access.departmentId;
}

export const deptFolderId = (departmentId) => `${VIRT_DEPTS}:${departmentId}`;
export const isDeptFolder = (id) => typeof id === 'string' && (id === VIRT_DEPTS || id.startsWith(`${VIRT_DEPTS}:`));
export const deptOfFolder = (id) => (isDeptFolder(id) && id !== VIRT_DEPTS ? id.slice(VIRT_DEPTS.length + 1) : null);

/** Where "Departments" opens: your own team, unless you are Command. */
export function departmentsLanding(access) {
  if (access?.isCommand) return VIRT_DEPTS;
  return access?.departmentId ? deptFolderId(access.departmentId) : deptFolderId(ALL_CREW);
}

/** Where "Crew" opens for someone who only sees their own documents. */
export const ownDocsFolder = (userId) => `virt:crew:active:${userId}`;

/**
 * May this person open this folder? A folder id can arrive in a link, and some
 * linked stores (signed hours of rest, contract templates) are readable by any
 * member at the database, so this has to say no rather than rely on the read
 * coming back empty.
 */
export function canOpenFolder(folderId, access) {
  if (!folderId) return true;
  if (!access) return false;
  if (isDeptFolder(folderId)) {
    const dept = deptOfFolder(folderId);
    return access.isCommand || !dept || dept === ALL_CREW || dept === access.departmentId;
  }
  if (access.isSenior) return true;
  const own = ownDocsFolder(access.userId);
  return !!access.userId && (folderId === own || folderId.startsWith(`${own}:`));
}

/** Guides in one department folder; "all" = shared or vessel-wide. */
export function guidesInFolder(guides, dept) {
  const list = (guides || []).filter((g) => (dept === ALL_CREW
    ? (!g.department_id || g.shared_with_all)
    : g.department_id === dept));
  return list.sort((a, b) => String(a.title).localeCompare(String(b.title), undefined, { sensitivity: 'base' }));
}

/** Departments worth listing: ones with crew or guides, plus your own. */
export function departmentsToShow({ departments, guides, staffedIds, access }) {
  const all = departments || [];
  if (!access?.isCommand) return all.filter((d) => d.id === access?.departmentId);
  const live = new Set([...(staffedIds || []), ...(guides || []).map((g) => g.department_id), access.departmentId].filter(Boolean));
  return all.filter((d) => live.has(d.id));
}

/** Free-text search across the title and everything written inside. */
export function searchGuides(guides, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return guides || [];
  return (guides || []).filter((g) => {
    const b = cleanBody(g.body);
    const text = [g.title, g.summary, kindLabel(g.kind), b.warning, ...b.products, ...b.steps.map((s) => s.text), g.file_name]
      .filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Whatever is stored → { steps, products, warning }, with blanks dropped. */
export function cleanBody(body) {
  const b = body && typeof body === 'object' ? body : {};
  return {
    steps: (Array.isArray(b.steps) ? b.steps : [])
      .map((s, i) => ({ id: String(s?.id || `s${i + 1}`), text: String(s?.text || '').trim(), photo_path: s?.photo_path || null }))
      .filter((s) => s.text || s.photo_path),
    products: (Array.isArray(b.products) ? b.products : []).map((p) => String(p || '').trim()).filter(Boolean),
    warning: String(b.warning || '').trim(),
  };
}

/** Every stored file a guide points at. */
export const guidePaths = (g) => [g?.file_path, ...cleanBody(g?.body).steps.map((s) => s.photo_path)].filter(Boolean);
