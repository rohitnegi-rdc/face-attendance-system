import type { Handle, HandleServerError } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { base, resolve as resolvePath } from '$app/paths';
import { verifyToken } from '$lib/server/auth';
import { COOKIE_PATH, LINK_SESSION_SECONDS, setSessionCookie } from '$lib/server/cookies';
import { queryOne } from '$lib/server/db';
import { logger } from '$lib/server/log';
import { isLinkActive } from '$lib/server/pumpLinks';
import { resolveOperatorSession } from '$lib/server/operatorSignIn';
import { CONTACT_ADMIN } from '$lib/errorMessages';

// Any exception no route handled. The user gets a short reference to quote to the admin; the
// details (stack, SQL error) stay in the server log under the same reference.
export const handleError: HandleServerError = ({ error, event, status, message }) => {
	if (status === 404) return { message: 'Page not found.' };
	const errorId = randomUUID().slice(0, 8);
	logger.error(
		{
			errorId,
			status,
			method: event.request.method,
			path: event.url.pathname,
			error: error instanceof Error ? error.stack : String(error)
		},
		message
	);
	return { message: CONTACT_ADMIN, errorId };
};

export const handle: Handle = async ({ event, resolve }) => {
	const isHttps = event.request.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https';
	const token = isHttps
		? event.cookies.get('session')
		: (event.cookies.get('session_http') ?? event.cookies.get('session'));
	let auth = token ? verifyToken(token) : null;
	// A plant-manager login an admin switched off (a removed monitor) is signed out at once,
	// not when its 7-day session runs out.
	// A business manager or business head that manages no plants of its own (and monitors none)
	// only looks: a business manager may change nothing but its regularisation decisions, a
	// business head nothing at all.
	let businessManagerOnly = false;
	let decidesMissedDays = false;
	if (auth?.role === 'plant-manager') {
		const manager = await queryOne<{
			disabled: boolean;
			read_only: boolean;
			is_business_manager: boolean;
		}>(
			`SELECT disabled_at IS NOT NULL AS disabled, is_business_manager,
			        (is_business_manager OR is_business_head) AND NOT is_monitor
			          AND NOT EXISTS (SELECT 1 FROM plant_manager_assignments WHERE manager_id = $1)
			          AS read_only
			 FROM plant_managers WHERE id = $1`,
			[auth.id]
		);
		businessManagerOnly = Boolean(manager?.read_only);
		decidesMissedDays = Boolean(manager?.is_business_manager);
		if (!manager || manager.disabled) {
			event.cookies.delete(isHttps ? 'session' : 'session_http', {
				path: COOKIE_PATH,
				secure: isHttps
			});
			auth = null;
		}
	}
	// A session opened with a pump link ends as soon as the admin revokes the link or disables the
	// pump. Otherwise it stays until the pump logs out: each page opened renews the cookie.
	if (auth?.role === 'pump' && auth.linkId && token) {
		if (!(await isLinkActive(auth.linkId))) {
			event.cookies.delete(isHttps ? 'session' : 'session_http', {
				path: COOKIE_PATH,
				secure: isHttps
			});
			auth = null;
		} else if (event.request.method === 'GET' && !event.url.pathname.includes('/api/')) {
			setSessionCookie(event.cookies, event.request, token, LINK_SESSION_SECONDS);
		}
	}
	// A face sign-in (operatorSignIn.ts) is the operator's: it opens their present pump, and ends
	// when they are removed, signed out from the Operators page, or the Area is switched off.
	if (auth?.role === 'pump' && auth.operator && token) {
		const resolved = await resolveOperatorSession(auth);
		if (!resolved) {
			event.cookies.delete(isHttps ? 'session' : 'session_http', {
				path: COOKIE_PATH,
				secure: isHttps
			});
		} else if (event.request.method === 'GET' && !event.url.pathname.includes('/api/')) {
			setSessionCookie(event.cookies, event.request, token, LINK_SESSION_SECONDS);
		}
		auth = resolved;
	}
	event.locals.user = auth;

	// With BASE_PATH set, URLs arrive prefixed (/pump-attendance/admin). Guard on the path inside
	// the app, otherwise every startsWith('/admin') check below would silently never match.
	const pathname = event.url.pathname;
	const path =
		base && (pathname === base || pathname.startsWith(`${base}/`))
			? pathname.slice(base.length) || '/'
			: pathname;
	if (
		auth?.mustChangePassword &&
		path !== '/change-password' &&
		path !== '/api/auth/password' &&
		path !== '/api/auth/logout'
	) {
		if (path.startsWith('/api/')) {
			return new Response(JSON.stringify({ error: 'Password change required' }), {
				status: 403,
				headers: { 'content-type': 'application/json' }
			});
		}
		return new Response(null, {
			status: 302,
			headers: { location: resolvePath('/change-password') }
		});
	}
	if (
		businessManagerOnly &&
		event.request.method !== 'GET' &&
		event.request.method !== 'HEAD' &&
		!(decidesMissedDays && path.startsWith('/plant-manager/regularisations')) &&
		!path.startsWith('/api/auth/')
	) {
		return new Response(JSON.stringify({ error: 'This login can only view' }), {
			status: 403,
			headers: { 'content-type': 'application/json' }
		});
	}
	const guardedPrefix = (['/admin', '/vendor', '/plant-manager', '/pump'] as const).find((p) =>
		path.startsWith(p)
	);

	if (guardedPrefix) {
		const requiredRole = guardedPrefix.slice(1) as 'admin' | 'vendor' | 'plant-manager' | 'pump';
		if (!auth) {
			// Remember the page (e.g. an approval link from an email) to return to after login.
			const next =
				event.request.method === 'GET'
					? `?next=${encodeURIComponent(path + event.url.search)}`
					: '';
			return new Response(null, {
				status: 302,
				headers: { location: resolvePath('/login') + next }
			});
		}
		if (auth.role !== requiredRole) {
			// Opening another role's home is a wrong turn, not an attack: the app shortcut (manifest
			// start_url) opens /pump for everyone, so go to this login's own home instead.
			if (event.request.method === 'GET' && path === guardedPrefix) {
				return new Response(null, { status: 302, headers: { location: `${base}/${auth.role}` } });
			}
			return new Response('Forbidden', { status: 403 });
		}
	}

	if (path.startsWith('/api/admin') && auth?.role !== 'admin') {
		return new Response(JSON.stringify({ error: 'Forbidden' }), {
			status: auth ? 403 : 401,
			headers: { 'content-type': 'application/json' }
		});
	}
	if (path.startsWith('/api/vendor') && auth?.role !== 'vendor' && auth?.role !== 'admin') {
		return new Response(JSON.stringify({ error: 'Forbidden' }), {
			status: auth ? 403 : 401,
			headers: { 'content-type': 'application/json' }
		});
	}
	// Faces load on click from the session log; the face route checks the pump itself, so
	// vendors may read it too.
	const managerReadOnlyAttendance =
		event.request.method === 'GET' &&
		((auth?.role === 'plant-manager' &&
			/^\/api\/attendance\/(photo|status|backup|face)\//.test(path)) ||
			(auth?.role === 'vendor' && /^\/api\/attendance\/face\//.test(path)));
	if (
		path.startsWith('/api/attendance') &&
		path !== '/api/auth/login' &&
		auth?.role !== 'pump' &&
		auth?.role !== 'admin' &&
		!managerReadOnlyAttendance
	) {
		return new Response(JSON.stringify({ error: 'Forbidden' }), {
			status: auth ? 403 : 401,
			headers: { 'content-type': 'application/json' }
		});
	}
	if (path.startsWith('/api/pump') && auth?.role !== 'pump' && auth?.role !== 'admin') {
		return new Response(JSON.stringify({ error: 'Forbidden' }), {
			status: auth ? 403 : 401,
			headers: { 'content-type': 'application/json' }
		});
	}

	// The operator link installs its own app (static/operator.webmanifest), whose icon opens
	// /operator: a signed-in phone goes straight on to its pump from there. A phone signed in by face
	// installs that app from the pump screen too (PumpInstall.svelte): an iPhone's home screen app
	// keeps its own cookies, so it must start where a face signs it in, not at the password page.
	const operatorApp =
		path === '/operator' || (path.startsWith('/pump') && Boolean(event.locals.user?.operator));
	const response = await resolve(
		event,
		operatorApp
			? {
					transformPageChunk: ({ html }) =>
						html.replace('/manifest.webmanifest"', '/operator.webmanifest"')
				}
			: undefined
	);
	// SvelteKit lists every script of a page in a `link` header as well as in the page itself. On a
	// big page (a monitor's Attendance) that header passed nginx's 4 KB limit for response headers,
	// and nginx answered 502 Bad Gateway. The page's own preload tags stay, so loading is the same.
	if (response.headers.has('link')) {
		try {
			response.headers.delete('link');
		} catch {
			// Immutable headers (a fetched response passed through): leave them.
		}
	}
	return response;
};
