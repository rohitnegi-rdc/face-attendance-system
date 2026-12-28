import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createRequest } from '$lib/server/operatorRequests';
import { tryKey } from '$lib/server/operatorSignIn';

// A new operator's registration request from the operator link (operatorRequests.ts): their
// photo, an optional name and the phone's location. The answer carries the secret the phone keeps.
export const POST: RequestHandler = async (event) => {
	const form = await event.request.formData().catch(() => null);
	if (!form) return json({ result: 'problem', message: 'Take your photo first.' }, { status: 400 });
	const answer = await createRequest(form, tryKey(event));
	return json(answer, { status: answer.result === 'slow_down' ? 429 : 200 });
};
