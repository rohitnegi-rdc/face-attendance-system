import { fail, redirect } from '@sveltejs/kit';
import { base } from '$app/paths';
import type { Actions, PageServerLoad } from './$types';
import type { Role } from '$lib/server/auth';
import { query } from '$lib/server/db';
import { issueTemporaryPassword } from '$lib/server/passwordReset';
import { KINDS, listUsers, signInAs, type UserKind } from '$lib/server/users';

// Every login in one list (src/lib/server/users.ts). Search, role, Area and "default password"
// filters apply as they change; Reset password and Sign in as on each row.
const ROLES: Role[] = ['admin', 'vendor', 'plant-manager', 'pump'];

export const load: PageServerLoad = async ({ url }) => {
	const kind = url.searchParams.get('role') ?? '';
	const area = url.searchParams.get('area') ?? '';
	const filters = {
		q: (url.searchParams.get('q') ?? '').trim().slice(0, 100),
		kind: (KINDS as string[]).includes(kind) ? (kind as UserKind) : ('' as const),
		area: /^[0-9a-f-]{36}$/i.test(area) ? area : '',
		password: url.searchParams.get('password') === 'default' ? ('default' as const) : ('' as const)
	};
	const [list, areas] = await Promise.all([
		listUsers(filters),
		query<{ id: string; name: string }>('SELECT id, name FROM areas ORDER BY name')
	]);
	return { ...list, areas, filters };
};

function target(form: FormData) {
	const role = String(form.get('role') ?? '') as Role;
	const id = String(form.get('id') ?? '');
	return ROLES.includes(role) && /^[0-9a-f-]{36}$/i.test(id) ? { role, id } : null;
}

export const actions: Actions = {
	// Back to the default password (an admin gets a random one), logged in password_reset_log.
	resetPassword: async ({ request, locals }) => {
		const to = target(await request.formData());
		const issued = to
			? await issueTemporaryPassword(to.role, to.id, { role: 'admin', id: locals.user!.id })
			: null;
		if (!issued) return fail(404, { message: 'Login not found.' });
		return { credentials: issued };
	},
	// Opens the app as that login; Back to admin returns (users.ts).
	signInAs: async ({ request, locals, cookies }) => {
		const to = target(await request.formData());
		if (!to) return fail(404, { message: 'Login not found.' });
		const done = await signInAs(locals.user!, to.role, to.id, cookies, request);
		if (!done.ok) return fail(400, { message: done.message });
		redirect(303, `${base}${done.home}`);
	}
};
