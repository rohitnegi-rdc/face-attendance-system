import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	return {
		user: locals.user
			? {
					id: locals.user.id,
					role: locals.user.role,
					email: locals.user.email
				}
			: null,
		// An admin testing as this login (Users page, src/lib/server/users.ts): every page says so.
		acting: locals.user?.actingAdmin ? { admin: locals.user.actingAdmin.email } : null
	};
};
