import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { PageServerLoad } from './$types';

// The operator link, one for the whole company (operatorSignIn.ts). A phone already signed in by
// face goes straight on to its pump: the installed app's icon opens this page. A phone signed in
// with a pump ID or another login is told so, and can still sign in by face.
export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user;
	if (user?.role === 'pump' && user.operator && !user.actingAdmin) redirect(303, resolve('/pump'));
	return {
		signedInPump: user?.role === 'pump' ? user.email : null,
		otherLogin: user && user.role !== 'pump' ? user.role : null
	};
};
