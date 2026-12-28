import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { RequestHandler } from './$types';
import { COOKIE_PATH } from '$lib/server/cookies';
import { returnToAdmin } from '$lib/server/users';

export const POST: RequestHandler = async ({ request, cookies, locals }) => {
	// An admin testing as another login (Users page) goes back to being the admin, like switching
	// back to your own account.
	if (locals.user?.actingAdmin && (await returnToAdmin(cookies, request)))
		throw redirect(303, resolve('/admin/users'));
	const isHttps = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https';
	cookies.delete(isHttps ? 'session' : 'session_http', { path: COOKIE_PATH, secure: isHttps });
	cookies.delete('admin_return', { path: COOKIE_PATH, secure: isHttps });
	// Signed in by face: back to the operator link, where the next photo signs in again.
	throw redirect(303, resolve(locals.user?.operator ? '/operator' : '/login'));
};
