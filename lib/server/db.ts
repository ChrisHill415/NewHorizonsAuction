import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { normalizeSupabaseUrl } from '@/supabase-url';
import { required } from './config';

export function database() {
  return createDatabase('SUPABASE_SERVICE_ROLE_KEY');
}

export function catalogDatabase() {
  return createDatabase('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
}

function createDatabase(keyName: string) {
  return createClient(normalizeSupabaseUrl(required('NEXT_PUBLIC_SUPABASE_URL')), required(keyName), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (url, options) => fetch(url, { ...options, cache: 'no-store' }) },
  });
}

export const itemFields = 'id,title,description,image_url,minimum_bid,bid_increment,current_bid,closes_at,status';
export const orderFields = 'id,item_id,item_title,amount,status,payment_url,payment_instructions,created_at';
