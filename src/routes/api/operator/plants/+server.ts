import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { joinPlants } from '$lib/server/operatorRequests';

// The plants a new operator can ask to join, for the search list on the operator link
// (operatorRequests.ts): names and Areas only, nearest first when the phone sends its position.
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => ({}));
	const lat = typeof body?.lat === 'number' ? body.lat : null;
	const lng = typeof body?.lng === 'number' ? body.lng : null;
	return json({ plants: await joinPlants(lat, lng) });
};
