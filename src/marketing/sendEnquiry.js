import { supabase } from '../lib/supabaseClient';

/* Emails a website message to the Cargo inbox (site-enquiry edge function).
 * Resolves true only once the email has been accepted. */
export async function sendEnquiry(details) {
  try {
    const { data, error } = await supabase.functions.invoke('site-enquiry', { body: details });
    return !error && data?.ok === true;
  } catch {
    return false;
  }
}
