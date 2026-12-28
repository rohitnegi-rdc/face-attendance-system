import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requestStatus } from '$lib/server/operatorRequests';

// The waiting phone asks about its request with its secret. Approved: this answer signs it in.
export const POST: RequestHandler = async ({ request, cookies }) => {
	const body = await request.json().catch(() => null);
	return json(await requestStatus(body?.secret, cookies, request));
};
