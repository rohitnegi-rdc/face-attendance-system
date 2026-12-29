import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { withdrawRequest } from '$lib/server/operatorRequests';

// The waiting phone takes its request back (Cancel, or Wrong plant? Change it): the plant managers
// stop seeing it. Needs the secret only that phone holds.
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => ({}));
	return json({ withdrawn: await withdrawRequest(body?.secret) });
};
