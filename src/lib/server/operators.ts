// The Operators page, the same for admins and plant managers (src/lib/components/OperatorsPage.svelte):
// who sends attendance for each pump, with their photo. Existing operators are registered by the
// worker from their operator photos (worker/operators.js); here people add, move, rename and remove
// them. A plant manager works on the pumps of their plants (manager_plants). An operator of another
// plant can be moved in only by taking their photo, or when they already send photos from one of
// the manager's pumps. Pump logins do not depend on this list.
import { randomUUID } from 'node:crypto';
import { fail, type RequestEvent } from '@sveltejs/kit';
import type { PoolClient } from 'pg';
import { pool, query, queryOne } from './db';
import { logger } from './log';
import { faceMatchThreshold } from './matching';
import { cleanPersonName } from '$lib/personLabel';
import { addOperatorFaces, closestOperator, lockOperators } from '../../../worker/operators.js';

type Viewer = { role: string; id: string; email: string };
const UUID_PATTERN = /^[0-9a-f-]{36}$/i;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const NAME_RULE = "Write a name of 2 to 60 letters (digits, space, . ' - allowed).";

const allowed = (plant: string) =>
	`($1 = 'admin' OR EXISTS (SELECT 1 FROM manager_plants mp
	  WHERE mp.plant_id = ${plant} AND mp.manager_id = $2::uuid))`;

// A pump an operator can be sent to: any pump in an Area where the viewer has a plant. Operators
// and gangs move between the pumps of an Area; seeing and editing operators stays with their plants.
const inArea = (plant: string) =>
	`($1 = 'admin' OR EXISTS (SELECT 1 FROM plants tp JOIN plants mine ON mine.area_id = tp.area_id
	  JOIN manager_plants mp ON mp.plant_id = mine.id
	  WHERE tp.id = ${plant} AND mp.manager_id = $2::uuid))`;

// An operator's name: the one typed here, else the name the worker already has at their pump.
const NAME = `COALESCE(o.name, (SELECT p.name FROM persons p
	WHERE p.operator_id = o.id AND p.name IS NOT NULL
	ORDER BY p.last_seen_at DESC NULLS LAST LIMIT 1))`;

// Operators the viewer sees, with their latest operator photo. seen_pump_id: that photo came from
// another pump after their pump was set, so they probably moved.
const VISIBLE = `SELECT q.*, ${allowed('q.plant_id')} AS mine,
	(q.seen_pump_id IS NOT NULL AND ${allowed('q.last_plant_id')}) AS seen_mine
	FROM (
	  SELECT o.id, o.pump_id, o.photo_at, o.photo IS NOT NULL AS has_photo, o.source, ${NAME} AS name,
	         o.last_sign_in_at, pu.pump_code, pu.plant_id,
	         pl.name AS plant_name, pl.area_id, a.name AS area_name,
	         last.submitted_at AS last_at, last.pump_code AS last_pump_code,
	         last.plant_id AS last_plant_id,
	         CASE WHEN last.pump_id <> o.pump_id AND last.submitted_at > o.pump_since
	           THEN last.pump_id END AS seen_pump_id
	  FROM operators o
	  JOIN pumps pu ON pu.id = o.pump_id JOIN plants pl ON pl.id = pu.plant_id
	  JOIN areas a ON a.id = pl.area_id
	  LEFT JOIN LATERAL (
	    SELECT s.submitted_at, s.pump_id, lp.pump_code, lp.plant_id
	    FROM persons p JOIN attendance_face_evidence e ON e.person_id = p.id AND e.is_operator
	    JOIN attendance_sessions s ON s.id = e.session_id JOIN pumps lp ON lp.id = s.pump_id
	    WHERE p.operator_id = o.id ORDER BY s.submitted_at DESC LIMIT 1) last ON true
	  WHERE o.status = 'active') q`;

type OperatorRow = {
	id: string;
	pump_id: string;
	photo_at: Date;
	has_photo: boolean;
	source: 'auto' | 'admin' | 'plant-manager';
	name: string | null;
	last_sign_in_at: Date | null;
	pump_code: string;
	plant_id: string;
	plant_name: string;
	area_id: string;
	area_name: string;
	last_at: Date | null;
	last_pump_code: string | null;
	seen_pump_id: string | null;
	mine: boolean;
	seen_mine: boolean;
};
type PumpRow = Pick<
	OperatorRow,
	'id' | 'pump_code' | 'plant_id' | 'plant_name' | 'area_id' | 'area_name'
>;

export async function listOperators(viewer: Viewer, url: URL) {
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const area = url.searchParams.get('area') ?? '';
	const plant = url.searchParams.get('plant') ?? '';
	const [operators, pumps, targetPumps, moves] = await Promise.all([
		query<OperatorRow>(
			`SELECT * FROM (${VISIBLE}) v WHERE v.mine OR v.seen_mine
			 ORDER BY (v.seen_pump_id IS NULL), v.area_name, v.plant_name, v.pump_code, v.name NULLS LAST, v.id`,
			[viewer.role, viewer.id]
		),
		query<PumpRow>(
			`SELECT pu.id, pu.pump_code, pl.id AS plant_id, pl.name AS plant_name, a.id AS area_id,
			        a.name AS area_name
			 FROM pumps pu JOIN plants pl ON pl.id = pu.plant_id JOIN areas a ON a.id = pl.area_id
			 WHERE ${allowed('pl.id')} ORDER BY a.name, pl.name, pu.pump_code`,
			[viewer.role, viewer.id]
		),
		// Every pump an operator can be sent to, the viewer's own plants first.
		query<PumpRow & { mine: boolean }>(
			`SELECT pu.id, pu.pump_code, pl.id AS plant_id, pl.name AS plant_name, a.id AS area_id,
			        a.name AS area_name, ${allowed('pl.id')} AS mine
			 FROM pumps pu JOIN plants pl ON pl.id = pu.plant_id JOIN areas a ON a.id = pl.area_id
			 WHERE ${inArea('pl.id')}
			 ORDER BY ${allowed('pl.id')} DESC, a.name, pl.name, pu.pump_code`,
			[viewer.role, viewer.id]
		),
		// The latest move of each operator, not the first registration.
		query<{
			operator_id: string;
			from_code: string;
			by_name: string | null;
			moved_at: Date;
		}>(
			`SELECT DISTINCT ON (m.operator_id) m.operator_id, f.pump_code AS from_code, m.by_name, m.moved_at
			 FROM operator_moves m JOIN pumps f ON f.id = m.from_pump_id
			 ORDER BY m.operator_id, m.moved_at DESC`
		)
	]);
	const moveOf = new Map(moves.map((m) => [m.operator_id, m]));
	const withOperator = new Set(operators.map((o) => o.pump_id));
	const names = (rows: [string, string][]) =>
		[...new Map(rows)].map(([id, name]) => ({ id, name }));
	const areas = names(pumps.map((p) => [p.area_id, p.area_name]));
	const areaShown = areas.some((a) => a.id === area) ? area : '';
	const plants = names(
		pumps
			.filter((p) => !areaShown || p.area_id === areaShown)
			.map((p) => [p.plant_id, p.plant_name])
	);
	const plantShown = plants.some((p) => p.id === plant) ? plant : '';
	const needle = q.toLowerCase();
	const matches = (row: Omit<PumpRow, 'id'> & { name?: string | null }) =>
		(!areaShown || row.area_id === areaShown) &&
		(!plantShown || row.plant_id === plantShown) &&
		(!needle ||
			[row.name, row.pump_code, row.plant_name, row.area_name].some((text) =>
				text?.toLowerCase().includes(needle)
			));

	return {
		operators: operators.filter(matches).map((o) => ({ ...o, move: moveOf.get(o.id) ?? null })),
		// Pumps where nobody is registered yet, so a gap in the list is seen.
		withoutOperator: pumps.filter((p) => !withOperator.has(p.id) && matches(p)),
		pumps,
		targetPumps,
		areas,
		plants,
		filters: { q, area: areaShown, plant: plantShown }
	};
}

// The operator's photo, for people who see them on the page.
export async function operatorPhoto(viewer: Viewer, id: string) {
	const row = await queryOne<{ photo: string | null }>(
		`SELECT o.photo FROM operators o JOIN (${VISIBLE}) v ON v.id = o.id
		 WHERE o.id = $3 AND (v.mine OR v.seen_mine)`,
		[viewer.role, viewer.id, id]
	);
	return row?.photo;
}

async function actorName(viewer: Viewer) {
	if (viewer.role === 'admin') return viewer.email;
	const manager = await queryOne<{ name: string }>(
		'SELECT name FROM plant_managers WHERE id = $1',
		[viewer.id]
	);
	return manager?.name ?? viewer.email;
}

// A plant manager's change is logged with no admin and the manager in `by`, as in personNames.ts.
function audit(
	client: PoolClient,
	viewer: Viewer,
	action: string,
	operatorId: string,
	details: object
) {
	const admin = viewer.role === 'admin';
	return client.query(
		`INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details)
		 VALUES ($1, $2, 'operator', $3, $4)`,
		[
			admin ? viewer.id : null,
			action,
			operatorId,
			JSON.stringify(admin ? details : { ...details, by: { role: viewer.role, id: viewer.id } })
		]
	);
}

async function setPump(
	client: PoolClient,
	viewer: Viewer,
	operator: { id: string; pump_id: string },
	pumpId: string
) {
	await client.query('UPDATE operators SET pump_id = $2, pump_since = now() WHERE id = $1', [
		operator.id,
		pumpId
	]);
	// Shift end reminders of a phone signed in by face go to the new pump too.
	await client.query('UPDATE push_subscriptions SET pump_id = $2 WHERE operator_id = $1', [
		operator.id,
		pumpId
	]);
	await client.query(
		`INSERT INTO operator_moves (operator_id, from_pump_id, to_pump_id, by_role, by_name)
		 VALUES ($1, $2, $3, $4, $5)`,
		[operator.id, operator.pump_id, pumpId, viewer.role, await actorName(viewer)]
	);
	await audit(client, viewer, 'move_operator', operator.id, { from: operator.pump_id, to: pumpId });
}

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>) {
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		await lockOperators(client);
		const result = await work(client);
		await client.query('COMMIT');
		return result;
	} catch (err) {
		await client.query('ROLLBACK').catch(() => {});
		throw err;
	} finally {
		client.release();
	}
}

// A pump in the viewer's Areas (inArea): where an operator can be added, moved or registered.
async function pumpInArea(viewer: Viewer, pumpId: string) {
	if (!UUID_PATTERN.test(pumpId)) return null;
	return queryOne<{ id: string; pump_code: string }>(
		`SELECT pu.id, pu.pump_code FROM pumps pu WHERE pu.id = $3 AND ${inArea('pu.plant_id')}`,
		[viewer.role, viewer.id, pumpId]
	);
}

async function pumpInScope(viewer: Viewer, pumpId: string) {
	if (!UUID_PATTERN.test(pumpId)) return null;
	return queryOne<{ id: string; pump_code: string }>(
		`SELECT pu.id, pu.pump_code FROM pumps pu WHERE pu.id = $3 AND ${allowed('pu.plant_id')}`,
		[viewer.role, viewer.id, pumpId]
	);
}

// The one face in a photo, or what to tell the person taking it. `largest`: a sign-in photo may
// catch someone behind the operator, so the biggest face is theirs (as with the shift's operator
// photo in the worker).
export async function readFace(photo: File, { largest = false } = {}) {
	const body = new FormData();
	body.append('file', photo, 'operator.jpg');
	let faces: { embedding: number[]; crop_base64?: string; bbox?: number[] }[];
	try {
		const response = await fetch(`${process.env.AI_SERVICE_URL?.trim()}/internal/face/extract`, {
			method: 'POST',
			headers: { 'x-request-id': randomUUID() },
			body,
			signal: AbortSignal.timeout(30_000)
		});
		if (response.status === 413 || response.status === 415)
			return { problem: 'This photo cannot be read. Take a new one with the camera.' };
		if (!response.ok) throw new Error(`face service returned ${response.status}`);
		faces = (await response.json()).faces ?? [];
	} catch (err) {
		logger.error({ error: String(err) }, 'operator photo could not be read');
		return { problem: 'The photo could not be checked just now. Try again in a minute.' };
	}
	if (!faces.length)
		return {
			problem: 'No face was found. Take the photo closer, in good light, without a helmet.'
		};
	if (faces.length > 1 && !largest)
		return { problem: 'More than one person is in the photo. Take it with only the operator.' };
	const area = (bbox?: number[]) =>
		bbox && bbox.length >= 4 ? Math.abs((bbox[2] - bbox[0]) * (bbox[3] - bbox[1])) : 0;
	const face = faces.reduce((best, next) => (area(next.bbox) > area(best.bbox) ? next : best));
	return {
		vector: `[${face.embedding.join(',')}]`,
		crop: face.crop_base64 ? `data:image/jpeg;base64,${face.crop_base64}` : null
	};
}

// Adds an operator from a photo. A face that is, or may be, someone already on the list comes back
// as a question with both photos; the same form is then sent again with the answer and the photo
// is checked again, so an operator of another plant can only be moved by someone who has a photo.
async function add({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const photo = form.get('photo');
	const typed = String(form.get('name') ?? '').trim();
	const answer = String(form.get('answer') ?? '');
	const asked = String(form.get('operator') ?? '');
	const problem = (status: number, message: string) =>
		fail(status, { formKind: 'add', success: false, message });

	const pump = await pumpInScope(viewer, String(form.get('pump') ?? ''));
	if (!pump) return problem(400, 'Choose the pump.');
	const name = typed ? cleanPersonName(typed) : null;
	if (typed && !name) return problem(400, NAME_RULE);
	if (!(photo instanceof File) || !photo.size) return problem(400, 'Take a photo of the operator.');
	if (photo.size > MAX_PHOTO_BYTES) return problem(413, 'The photo is too large.');
	const face = await readFace(photo);
	if (face.problem !== undefined) return problem(422, face.problem);

	return inTransaction(async (client) => {
		const closest = await closestOperator(client, face.vector);
		if (closest && closest.similarity >= faceMatchThreshold()) {
			const { rows } = await client.query(
				`SELECT o.id, o.pump_id, o.status, o.photo, ${NAME} AS name, pu.pump_code,
				        pl.name AS plant_name
				 FROM operators o JOIN pumps pu ON pu.id = o.pump_id JOIN plants pl ON pl.id = pu.plant_id
				 WHERE o.id = $1`,
				[closest.id]
			);
			const known = rows[0];
			const label = name ?? known.name ?? 'This operator';
			const here = known.status === 'active' && known.pump_id === pump.id;
			if (here && closest.clear)
				return problem(409, `${known.name ?? label} is already registered at ${pump.pump_code}.`);
			const same = answer === 'same' && asked === known.id;
			const different = answer === 'different' && asked === known.id && !closest.clear;
			if (!same && !different)
				return fail(409, {
					formKind: 'match',
					success: false,
					message: '',
					match: {
						id: known.id as string,
						clear: closest.clear,
						removed: known.status === 'removed',
						name: known.name as string | null,
						pumpCode: known.pump_code as string,
						plantName: known.plant_name as string,
						photo: known.photo as string | null,
						newPhoto: face.crop,
						toCode: pump.pump_code
					}
				});
			if (same) {
				await addOperatorFaces(client, known.id, [face.vector]);
				await client.query(
					`UPDATE operators SET status = 'active', removed_at = NULL, name = COALESCE($2, name),
					   photo = COALESCE($3, photo), photo_at = now() WHERE id = $1`,
					[known.id, name, face.crop]
				);
				if (known.pump_id !== pump.id) await setPump(client, viewer, known, pump.id);
				else await audit(client, viewer, 'restore_operator', known.id, { pump: pump.id });
				return {
					formKind: 'add',
					success: true,
					message: `${label} is now the operator of ${pump.pump_code}.`
				};
			}
		}
		const { rows } = await client.query(
			`INSERT INTO operators (pump_id, name, photo, source) VALUES ($1, $2, $3, $4) RETURNING id`,
			[pump.id, name, face.crop, viewer.role]
		);
		await addOperatorFaces(client, rows[0].id, [face.vector]);
		await client.query(
			`INSERT INTO operator_moves (operator_id, to_pump_id, by_role, by_name)
			 VALUES ($1, $2, $3, $4)`,
			[rows[0].id, pump.id, viewer.role, await actorName(viewer)]
		);
		await audit(client, viewer, 'add_operator', rows[0].id, { pump: pump.id, name });
		return {
			formKind: 'add',
			success: true,
			message: `${name ?? 'The operator'} is registered at ${pump.pump_code}.`
		};
	});
}

// The operator named by a form, if the viewer sees them.
async function visible(client: PoolClient, viewer: Viewer, id: string) {
	if (!UUID_PATTERN.test(id)) return null;
	const { rows } = await client.query<OperatorRow>(
		`SELECT * FROM (${VISIBLE}) v WHERE v.id = $3 AND (v.mine OR v.seen_mine)`,
		[viewer.role, viewer.id, id]
	);
	return rows[0] ?? null;
}

const refused = (status: number, message: string) =>
	fail(status, { formKind: 'edit', success: false, message });
const notFound = () => refused(404, 'This operator is not on your list any more.');
const saved = (message: string) => ({ formKind: 'edit', success: true, message });

async function move({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const pump = await pumpInArea(viewer, String(form.get('pump') ?? ''));
	if (!pump) return refused(400, 'Choose the pump.');
	return inTransaction(async (client) => {
		const operator = await visible(client, viewer, String(form.get('operator') ?? ''));
		// Someone of another plant, only to the pump they already send photos from.
		if (!operator || (!operator.mine && operator.seen_pump_id !== pump.id)) return notFound();
		if (operator.pump_id !== pump.id) await setPump(client, viewer, operator, pump.id);
		const label = operator.name ?? 'The operator';
		// A shift they started by face stays theirs to end (hooks.server.ts keeps them there).
		const { rows: open } = await client.query(
			`SELECT pu.pump_code FROM attendance_sessions s JOIN pumps pu ON pu.id = s.pump_id
			 WHERE s.operator_id = $1 AND s.pump_id <> $2 AND s.session_type = 'morning'
			   AND s.pairing_status = 'open' AND s.status <> 'failed' LIMIT 1`,
			[operator.id, pump.id]
		);
		if (open[0])
			return saved(
				`${label} moves to ${pump.pump_code} once their open shift at ${open[0].pump_code} has ended.`
			);
		return saved(`${label} is now the operator of ${pump.pump_code}.`);
	});
}

async function rename({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const name = cleanPersonName(form.get('name'));
	if (!name) return refused(400, NAME_RULE);
	return inTransaction(async (client) => {
		const operator = await visible(client, viewer, String(form.get('operator') ?? ''));
		if (!operator?.mine) return notFound();
		await client.query('UPDATE operators SET name = $2 WHERE id = $1', [operator.id, name]);
		await audit(client, viewer, 'rename_operator', operator.id, { from: operator.name, to: name });
		return saved(`Name saved: ${name}.`);
	});
}

async function remove({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	return inTransaction(async (client) => {
		const operator = await visible(client, viewer, String(form.get('operator') ?? ''));
		if (!operator?.mine) return notFound();
		await client.query(
			`UPDATE operators SET status = 'removed', removed_at = now() WHERE id = $1`,
			[operator.id]
		);
		await audit(client, viewer, 'remove_operator', operator.id, { pump: operator.pump_id });
		return saved(`${operator.name ?? 'The operator'} is removed from ${operator.pump_code}.`);
	});
}

// Ends every phone signed in by face as this operator (a lost or changed phone). The pump's own
// login and its links are not touched.
async function signOutPhone({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	return inTransaction(async (client) => {
		const operator = await visible(client, viewer, String(form.get('operator') ?? ''));
		if (!operator?.mine) return notFound();
		await client.query(
			`UPDATE operators SET signout_version = signout_version + 1, last_sign_in_at = NULL
			 WHERE id = $1`,
			[operator.id]
		);
		await client.query('DELETE FROM push_subscriptions WHERE operator_id = $1', [operator.id]);
		await audit(client, viewer, 'sign_out_operator_phone', operator.id, {});
		return saved(
			`${operator.name ?? 'The operator'} is signed out on their phone. Their face opens the pump again next time.`
		);
	});
}

// The pages add the actions of step 4 (operatorRequests.ts) beside these.
export const operatorActions = { add, move, rename, remove, signOutPhone };

export { actorName, audit, allowed, inTransaction, pumpInArea, pumpInScope, setPump, NAME };
export type { Viewer };
