import type { Actions, PageServerLoad } from './$types';
import { listOperators, operatorActions } from '$lib/server/operators';

// Pump operators (src/lib/server/operators.ts): who they are, their photo and their pump.
export const load: PageServerLoad = async ({ locals, url }) => listOperators(locals.user!, url);

export const actions: Actions = operatorActions;
