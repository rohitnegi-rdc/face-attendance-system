import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { RequestHandler } from './$types';
import { clearSession, returnToAdmin } from '$lib/server/users';

// Ends an admin's Sign in as (Users page) and brings back the admin's own session. With none to go
// back to (it ran out after 8 hours) the browser is signed out instead.
export const POST: RequestHandler = async ({ cookies, request }) => {
	if (await returnToAdmin(cookies, request)) redirect(303, resolve('/admin/users'));
	clearSession(cookies, request);
	redirect(303, resolve('/login'));
};
