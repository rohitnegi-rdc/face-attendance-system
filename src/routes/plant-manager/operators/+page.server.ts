import type { Actions, PageServerLoad } from './$types';
import { base } from '$app/paths';
import { listOperators, operatorActions } from '$lib/server/operators';
import {
	linkAreas,
	listRequests,
	listStandins,
	requestActions
} from '$lib/server/operatorRequests';

// Pump operators (src/lib/server/operators.ts): who they are, their photo and their pump. New
// operators' requests and stand-ins come first (operatorRequests.ts), with the operator link.
export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = locals.user!;
	const [list, requests, standins, areas] = await Promise.all([
		listOperators(viewer, url),
		listRequests(viewer),
		listStandins(viewer),
		linkAreas(viewer)
	]);
	return {
		...list,
		requests,
		standins,
		linkAreas: areas,
		operatorLink: `${url.origin}${base}/operator`
	};
};

export const actions: Actions = { ...operatorActions, ...requestActions };
