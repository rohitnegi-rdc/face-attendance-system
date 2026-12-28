// Admin Users page (/admin/users, migration 063): every login in one list, filtered by role, Area
// and "still on the default password". Passwords are hashed and never shown; Reset password sets the
// default again (passwordReset.ts). Sign in as opens the app as that login for testing: the admin's
// own session waits in the admin_return cookie and comes back with Back to admin or Log out.
import type { Cookies } from '@sveltejs/kit';
import { signToken, verifyToken, type AuthToken, type Role } from './auth';
import { COOKIE_PATH, SESSION_SECONDS, setSessionCookie } from './cookies';
import { query, queryOne } from './db';
import { logger } from './log';

import { KINDS, USERS_LIMIT, type UserKind } from '../userKinds';
export { KINDS, type UserKind };

export type UserRow = {
	role: Role;
	id: string;
	login: string;
	name: string | null;
	kinds: UserKind[];
	place: string | null;
	disabled: boolean;
	password: 'default' | 'changed' | 'none';
	last_login_at: Date | null;
};

export type UserFilters = {
	q: string;
	kind: UserKind | '';
	area: string;
	password: '' | 'default';
};

// One row per login. A plant-manager login can be several kinds at once (plant manager and monitor).
const USERS_SQL = `
WITH people AS (
  SELECT 'admin'::text AS role, a.id, a.email AS login, NULL::text AS name,
         ARRAY['admin']::text[] AS kinds, NULL::text AS place, ARRAY[]::uuid[] AS area_ids,
         false AS disabled, a.password_hash IS NULL AS no_password, a.password_is_default, a.last_login_at
  FROM admins a
  UNION ALL
  SELECT 'vendor', v.id, v.email, v.name, ARRAY['vendor'], ar.name,
         CASE WHEN v.area_id IS NULL THEN ARRAY[]::uuid[] ELSE ARRAY[v.area_id] END,
         false, v.password_hash IS NULL, v.password_is_default, v.last_login_at
  FROM vendors v LEFT JOIN areas ar ON ar.id = v.area_id
  UNION ALL
  SELECT 'pump', pu.id, pu.login_email, pu.pump_code, ARRAY['pump'], pl.name || ', ' || ar.name,
         ARRAY[ar.id], pu.status = 'disabled', pu.password_hash IS NULL, pu.password_is_default,
         pu.last_login_at
  FROM pumps pu JOIN plants pl ON pl.id = pu.plant_id JOIN areas ar ON ar.id = pl.area_id
  UNION ALL
  SELECT 'plant-manager', m.id, m.email, m.name,
         array_remove(ARRAY[
           CASE WHEN EXISTS (SELECT 1 FROM plant_manager_assignments x WHERE x.manager_id = m.id)
                     OR NOT (m.is_monitor OR m.is_business_manager OR m.is_business_head)
                THEN 'plant-manager' END,
           CASE WHEN m.is_monitor THEN 'monitor' END,
           CASE WHEN m.is_business_manager THEN 'business-manager' END,
           CASE WHEN m.is_business_head THEN 'business-head' END
         ], NULL),
         NULLIF(concat_ws('; ',
           (SELECT string_agg(DISTINCT pl.name, ', ') FROM plants pl WHERE pl.id IN (
              SELECT plant_id FROM plant_manager_assignments WHERE manager_id = m.id
              UNION SELECT plant_id FROM business_manager_plants WHERE manager_id = m.id
              UNION SELECT plant_id FROM business_head_plants WHERE manager_id = m.id)),
           (SELECT string_agg(DISTINCT ar.name, ', ') || ' (whole Area)' FROM monitor_areas ma
              JOIN areas ar ON ar.id = ma.area_id WHERE ma.manager_id = m.id)), ''),
         ARRAY(SELECT DISTINCT pl.area_id FROM manager_plants mp JOIN plants pl ON pl.id = mp.plant_id
               WHERE mp.manager_id = m.id),
         m.disabled_at IS NOT NULL, m.password_hash IS NULL, m.password_is_default, m.last_login_at
  FROM plant_managers m
)
SELECT role, id, login, name, kinds, place, disabled, last_login_at,
       CASE WHEN no_password THEN 'none' WHEN password_is_default THEN 'default' ELSE 'changed' END
         AS password
FROM people
WHERE ($1 = '' OR login ILIKE $2 OR name ILIKE $2 OR place ILIKE $2)
  AND ($3 = '' OR $3 = ANY(kinds))
  AND ($4 = '' OR $4::uuid = ANY(area_ids))
  AND ($5 = '' OR (password_is_default AND NOT no_password))
ORDER BY array_position(ARRAY['admin','plant-manager','vendor','pump'], role), lower(coalesce(name, login))
`;

export async function listUsers(filters: UserFilters) {
	const like = `%${filters.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	const params = [filters.q, like, filters.kind, filters.area, filters.password];
	const [rows, counts] = await Promise.all([
		query<UserRow>(`${USERS_SQL} LIMIT ${USERS_LIMIT}`, params),
		query<{ total: number; on_default: number }>(
			`SELECT count(*)::int AS total, count(*) FILTER (WHERE password = 'default')::int AS on_default
			 FROM (${USERS_SQL}) u`,
			params
		)
	]);
	return { users: rows, total: counts[0]?.total ?? 0, onDefault: counts[0]?.on_default ?? 0 };
}

const ACCOUNT: Record<Exclude<Role, 'admin'>, string> = {
	vendor: `SELECT id, email, false AS disabled FROM vendors WHERE id = $1`,
	pump: `SELECT id, login_email AS email, status = 'disabled' AS disabled FROM pumps WHERE id = $1`,
	'plant-manager': `SELECT id, email, disabled_at IS NOT NULL AS disabled FROM plant_managers WHERE id = $1`
};

export const ACTING_SECONDS = 8 * 60 * 60;
const RETURN_COOKIE = 'admin_return';

function isHttps(request: Request) {
	return request.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https';
}
function sessionCookieName(request: Request) {
	return isHttps(request) ? 'session' : 'session_http';
}

// The admin's Sign in as: the login's own session, marked as the admin testing it, for 8 hours. The
// admin's session is kept aside. Admins cannot sign in as another admin; a disabled login cannot sign
// in at all. Audited as sign_in_as.
export async function signInAs(
	admin: AuthToken,
	role: Role,
	id: string,
	cookies: Cookies,
	request: Request
): Promise<{ ok: true; home: string } | { ok: false; message: string }> {
	if (admin.role !== 'admin' || admin.actingAdmin)
		return { ok: false, message: 'Only an admin can do this.' };
	if (role === 'admin' || !(role in ACCOUNT))
		return { ok: false, message: 'Admins cannot sign in as another admin.' };
	if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, message: 'Login not found.' };
	const account = await queryOne<{ id: string; email: string; disabled: boolean }>(
		ACCOUNT[role as Exclude<Role, 'admin'>],
		[id]
	);
	if (!account) return { ok: false, message: 'Login not found.' };
	if (account.disabled)
		return { ok: false, message: 'This login is disabled, so nobody can sign in with it.' };

	const secure = isHttps(request);
	cookies.set(
		RETURN_COOKIE,
		signToken({ role: 'admin', id: admin.id, email: admin.email }, ACTING_SECONDS),
		{ path: COOKIE_PATH, httpOnly: true, sameSite: 'lax', secure, maxAge: ACTING_SECONDS }
	);
	setSessionCookie(
		cookies,
		request,
		signToken(
			{
				role,
				id: account.id,
				email: account.email,
				actingAdmin: { id: admin.id, email: admin.email }
			},
			ACTING_SECONDS
		),
		ACTING_SECONDS
	);
	await query(
		`INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details)
		 VALUES ($1, 'sign_in_as', $2, $3, $4)`,
		[admin.id, role, account.id, JSON.stringify({ login: account.email })]
	);
	logger.info({ adminId: admin.id, role, accountId: account.id }, 'admin signed in as a login');
	return { ok: true, home: `/${role}` };
}

// Back to admin: the admin's own session again. false when there is none to go back to (it ran out
// after 8 hours, or the admin was removed); the caller then signs out instead.
export async function returnToAdmin(cookies: Cookies, request: Request): Promise<boolean> {
	const saved = cookies.get(RETURN_COOKIE);
	cookies.delete(RETURN_COOKIE, { path: COOKIE_PATH, secure: isHttps(request) });
	const admin = saved ? verifyToken(saved) : null;
	if (admin?.role !== 'admin') return false;
	const still = await queryOne<{ id: string; email: string }>(
		'SELECT id, email FROM admins WHERE id = $1',
		[admin.id]
	);
	if (!still) return false;
	setSessionCookie(
		cookies,
		request,
		signToken({ role: 'admin', id: still.id, email: still.email }, '7d'),
		SESSION_SECONDS
	);
	return true;
}

export function clearSession(cookies: Cookies, request: Request) {
	cookies.delete(sessionCookieName(request), { path: COOKIE_PATH, secure: isHttps(request) });
	cookies.delete(RETURN_COOKIE, { path: COOKIE_PATH, secure: isHttps(request) });
}
