import { supabase } from '@/supabase';

export async function requestApi<T>(path: string, options: { method?: string; data?: unknown; form?: FormData; authenticated?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.authenticated) {
    const session = supabase ? await supabase.auth.getSession() : null;
    if (!session?.data.session) throw new Error('Please sign in to continue.');
    headers.Authorization = `Bearer ${session.data.session.access_token}`;
  }
  if (options.data !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method: options.method ?? 'GET', headers, cache: 'no-store',
    body: options.form ?? (options.data === undefined ? undefined : JSON.stringify(options.data)),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The request failed. Please try again.');
  return result as T;
}

export const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';
