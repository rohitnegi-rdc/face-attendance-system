import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { cropResponse } from '$lib/server/faceAccess';
import { operatorPhoto } from '$lib/server/operators';

// An operator's photo on the Operators page: admins, and plant managers who see that operator.
export const GET: RequestHandler = async ({ params, locals }) => {
	const user = locals.user;
	if (!user) return error(401, 'Unauthorized');
	if (user.role !== 'admin' && user.role !== 'plant-manager') return error(404, 'Photo not found');
	if (!/^[0-9a-f-]{36}$/i.test(params.id)) return error(404, 'Photo not found');
	return cropResponse(await operatorPhoto(user, params.id)) ?? error(404, 'Photo not found');
};
