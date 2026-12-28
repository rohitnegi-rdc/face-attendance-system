import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { signInWithPhoto, tryKey } from '$lib/server/operatorSignIn';

// Face sign-in from the operator link (/operator). Open to anyone: a face that is not clearly one
// registered operator opens nothing.
export const POST: RequestHandler = async (event) => {
	const form = await event.request.formData().catch(() => null);
	const photo = form?.get('photo');
	if (!(photo instanceof File) || !photo.size)
		return json({ result: 'problem', message: 'Take your photo first.' }, { status: 400 });
	const answer = await signInWithPhoto(photo, event.cookies, event.request, tryKey(event));
	return json(answer, { status: answer.result === 'slow_down' ? 429 : 200 });
};
