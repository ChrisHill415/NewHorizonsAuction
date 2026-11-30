import 'server-only';
import { database } from './db';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api(action: () => Promise<unknown>) {
  try {
    return Response.json(await action(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const known = error instanceof HttpError;
    // Do not return database details, provider responses, tokens, or config values.
    return Response.json({ error: known ? error.message : 'This service is unavailable. Please try again or contact the auction organizer.' }, {
      status: known ? error.status : 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}

export async function requireUser(request: Request) {
  const match = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!match) throw new HttpError(401, 'Please sign in to continue.');
  const db = database();
  const { data, error } = await db.auth.getUser(match[1]);
  if (error || !data.user) throw new HttpError(401, 'Your session expired. Please sign in again.');
  return { db, user: data.user };
}

export async function requireAdmin(request: Request) {
  const result = await requireUser(request);
  const { data, error } = await result.db.from('auction_admins').select('user_id').eq('user_id', result.user.id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(403, 'This page is for auction organizers.');
  return result;
}

export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new HttpError(400, 'Invalid record identifier.');
  }
  return value;
}

export async function body(request: Request): Promise<Record<string, unknown>> {
  const raw = await request.text();
  if (raw.length > 20000) throw new HttpError(413, 'This request is too large.');
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error();
    return parsed;
  } catch { throw new HttpError(400, 'Invalid request.'); }
}

const publicDatabaseErrors = [
  'Item not found', 'Confirm your email before bidding', 'Bidding is closed',
  'Bid is below the next minimum or above the limit', 'Bid request already used',
  'Choose draft or published and a future closing time', 'Items with bids or a closed auction cannot be edited',
  'Only failed sends can be retried', 'Only unpaid orders can receive payment reminders',
  'Please wait five minutes before sending another reminder', 'Please wait before placing another bid',
];
export function checkDatabase(error: { message: string } | null) {
  if (!error) return;
  if (publicDatabaseErrors.includes(error.message)) throw new HttpError(409, error.message);
  throw new Error('Database operation failed');
}
