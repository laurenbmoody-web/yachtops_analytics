// Provisioning notifications, on the real table.
//
// These used to go through team-jobs-management/utils/notifications.js
// sendNotification(), which writes to localStorage ('cargo.notifications.v1').
// A delivery scanned on the bosun's phone therefore "notified" the board owner
// and the rest of the crew only in the bosun's own browser: nobody else ever
// saw it. public.notifications is RLS'd to its owner and already merged into
// the nav bell by lib/dbNotifications, so a row written here reaches the
// recipient on whatever device they next open (and goes through the offline
// outbox when the scan happens at sea).

import { supabase } from '../../../lib/supabaseClient';
import { sendDbNotification } from '../../../lib/dbNotifications';

export const PROVISIONING_NOTIFICATION_TYPES = {
  DELIVERY_CROSS_MATCH: 'DELIVERY_CROSS_MATCH',
  DELIVERY_INBOX_ITEM: 'DELIVERY_INBOX_ITEM',
};

/** One row per recipient. Never throws: the delivery saved even if telling people didn't. */
export const notifyUsers = async (userIds, { type, title, message, actionUrl, severity = 'info' }) => {
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean))];
  if (!ids.length) return 0;
  await Promise.all(
    ids.map((id) => sendDbNotification(id, { type, title, message, actionUrl, severity }).catch(() => {}))
  );
  return ids.length;
};

/**
 * Active crew on a vessel. Read from tenant_members (the membership table),
 * not profiles.tenant_id, which only holds a person's last-selected vessel.
 */
export const fetchActiveTenantUserIds = async (tenantId) => {
  if (!tenantId) return [];
  const { data, error } = await supabase
    ?.from('tenant_members')
    ?.select('user_id')
    ?.eq('tenant_id', tenantId)
    ?.eq('active', true);
  if (error) {
    console.warn('[provisioningNotify] crew lookup failed:', error?.message || error);
    return [];
  }
  return (data || []).map((r) => r?.user_id).filter(Boolean);
};

/** Everyone active on the vessel. */
export const notifyTenant = async (tenantId, payload) =>
  notifyUsers(await fetchActiveTenantUserIds(tenantId), payload);
