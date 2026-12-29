import type { LayoutServerLoad } from './$types';
import { queryOne } from '$lib/server/db';
import { operatorBadge } from '$lib/server/operatorSignIn';

// The first sign-in guide opens until the pump finishes it once (PumpGuide.svelte). The screen
// opens in English unless the pump's Area is ticked for Hindi at /admin/settings (areas.pump_english).
// operator: signed in by face (/operator), their face and name at the top of the screen.
export const load: LayoutServerLoad = async ({ locals }) => {
	if (locals.user?.role !== 'pump') return { guideDone: true, english: true, operator: null };
	const [pump, operator] = await Promise.all([
		queryOne<{ done: boolean; english: boolean; pump_code: string }>(
			`SELECT p.guide_done_at IS NOT NULL AS done, COALESCE(a.pump_english, true) AS english,
			        p.pump_code
			 FROM pumps p LEFT JOIN plants pl ON pl.id = p.plant_id LEFT JOIN areas a ON a.id = pl.area_id
			 WHERE p.id = $1`,
			[locals.user.id]
		),
		locals.user.operator ? operatorBadge(locals.user.operator.id) : Promise.resolve(null)
	]);
	return {
		guideDone: pump?.done ?? true,
		english: pump?.english ?? true,
		operator: operator ? { ...operator, pumpCode: pump?.pump_code ?? '' } : null
	};
};
