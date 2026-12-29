// Step 4 of "attendance straight from one link" (migration 064): new operators.
// - A face the link does not know can send a request with its photo and the plant it works at,
//   picked from a search list (nearest first when the phone gives its location). It goes to that
//   plant's plant managers only, never to admins (they cannot know who a pump's operator is), who
//   choose the pump. The phone asks with its secret and opens the pump by itself once approved.
// - "New person acting as operator": someone in the operator photo of a pump that has registered
//   operators, who is not one of them. The plant manager registers them or ignores it (plant
//   managers only, for the same reason).
// - Admins switch face sign-in on per Area.
// Registration is always a person's decision, never automatic for an unknown face.
import { createHash, randomBytes } from 'node:crypto';
import { fail, type Cookies, type RequestEvent } from '@sveltejs/kit';
import { pool, query, queryOne } from './db';
import { logger } from './log';
import {
	actorName,
	allowed,
	audit,
	inTransaction,
	pumpInArea,
	readFace,
	setPump,
	NAME,
	type Viewer
} from './operators';
import { startOperatorSession, type SignInAnswer } from './operatorSignIn';
import { cleanPersonName } from '$lib/personLabel';
import {
	addOperatorFaces,
	closestOperator,
	signInOperator,
	OPERATOR_FACES,
	OPERATOR_THRESHOLD
} from '../../../worker/operators.js';

// A request nobody answered is closed after this many days; the operator can send a new one.
export const REQUEST_DAYS = 7;
const UUID_PATTERN = /^[0-9a-f-]{36}$/i;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;

const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');

// Requests from one address, so a loop cannot fill the plant managers' list.
const sent = new Map<string, number[]>();
function tooManyRequests(address: string) {
	const hourAgo = Date.now() - 60 * 60 * 1000;
	const times = (sent.get(address) ?? []).filter((t) => t > hourAgo);
	sent.set(address, times);
	if (sent.size > 5000) sent.clear();
	return times.length >= 5;
}

// Plants a new operator can ask to join: in an Area with face sign-in on, with at least one plant
// manager to decide. Nearest first when the phone gave its position (the plant's own position,
// else the newest GPS of its pumps in 30 days), then by name. Positions never leave the server.
const JOIN_PLANTS = `
	WITH spots AS (
	  SELECT pl.id, COALESCE(pl.latitude, g.lat) AS lat, COALESCE(pl.longitude, g.lng) AS lng
	  FROM plants pl
	  LEFT JOIN LATERAL (
	    SELECT avg(last.lat) AS lat, avg(last.lng) AS lng FROM (
	      SELECT DISTINCT ON (pu.id) loc.lat, loc.lng
	      FROM pumps pu JOIN pump_locations loc ON loc.pump_id = pu.id
	      WHERE pu.plant_id = pl.id AND loc.recorded_at > now() - interval '30 days'
	      ORDER BY pu.id, loc.recorded_at DESC) last) g ON true
	)
	SELECT pl.id, pl.name, a.name AS area,
	       CASE WHEN $1::float8 IS NULL OR s.lat IS NULL THEN NULL ELSE round(6371 * 2 * asin(sqrt(
	         power(sin(radians(s.lat - $1) / 2), 2) +
	         cos(radians($1)) * cos(radians(s.lat)) * power(sin(radians(s.lng - $2) / 2), 2))))::int
	       END AS km
	FROM plants pl
	JOIN areas a ON a.id = pl.area_id
	JOIN spots s ON s.id = pl.id
	WHERE a.operator_link_enabled
	  AND EXISTS (SELECT 1 FROM plant_manager_assignments pma
	              JOIN plant_managers m ON m.id = pma.manager_id
	              WHERE pma.plant_id = pl.id AND m.disabled_at IS NULL)`;

const validPoint = (lat: number, lng: number) =>
	Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export async function joinPlants(lat: number | null, lng: number | null) {
	const located = lat !== null && lng !== null && validPoint(lat, lng);
	return query<{ id: string; name: string; area: string; km: number | null }>(
		`${JOIN_PLANTS} ORDER BY km NULLS LAST, pl.name LIMIT 1000`,
		[located ? lat : null, located ? lng : null]
	);
}

export type RequestAnswer =
	| { result: 'sent'; secret: string; plant: string }
	| { result: 'known' }
	| { result: 'problem'; message: string }
	| { result: 'slow_down' };

export async function createRequest(form: FormData, address: string): Promise<RequestAnswer> {
	if (tooManyRequests(address)) return { result: 'slow_down' };
	const photo = form.get('photo');
	if (!(photo instanceof File) || !photo.size)
		return { result: 'problem', message: 'Take your photo first.' };
	if (photo.size > MAX_PHOTO_BYTES)
		return { result: 'problem', message: 'The photo is too large.' };
	const typed = String(form.get('name') ?? '').trim();
	const name = typed ? cleanPersonName(typed) : null;
	const lat = Number(form.get('lat'));
	const lng = Number(form.get('lng'));
	const located = form.get('lat') !== null && validPoint(lat, lng);
	const plantId = String(form.get('plant') ?? '');
	const plant = UUID_PATTERN.test(plantId)
		? await queryOne<{ id: string; name: string }>(
				`SELECT q.id, q.name FROM (${JOIN_PLANTS}) q WHERE q.id = $3`,
				[null, null, plantId]
			)
		: null;
	if (!plant) return { result: 'problem', message: 'Choose your plant.' };

	const face = await readFace(photo, { largest: true });
	if (face.problem !== undefined) return { result: 'problem', message: face.problem };
	// Already an operator: the screen takes the photo again and signs in, no request needed.
	const match = await signInOperator(pool, face.vector);
	if (match?.clear) return { result: 'known' };

	const secret = randomBytes(24).toString('base64url');
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		// The same person asking again replaces their earlier request.
		await client.query(
			`UPDATE operator_requests SET status = 'expired'
			 WHERE status = 'pending' AND 1 - (embedding <=> $1::vector) >= $2`,
			[face.vector, OPERATOR_THRESHOLD]
		);
		await client.query(
			`INSERT INTO operator_requests (secret_hash, embedding, photo, name, lat, lng, near_plant_ids)
			 VALUES ($1, $2::vector, $3, $4, $5, $6, $7::uuid[])`,
			[
				hashOf(secret),
				face.vector,
				face.crop,
				name,
				located ? lat : null,
				located ? lng : null,
				[plant.id]
			]
		);
		await client.query('COMMIT');
	} catch (err) {
		await client.query('ROLLBACK').catch(() => {});
		throw err;
	} finally {
		client.release();
	}
	sent.set(address, [...(sent.get(address) ?? []), Date.now()]);
	logger.info({ plant: plant.id }, 'operator registration request sent');
	return { result: 'sent', secret, plant: plant.name };
}

export type RequestState =
	| { result: 'waiting'; plant: string | null }
	| { result: 'rejected'; reason: string | null }
	| { result: 'closed' }
	| SignInAnswer;

// The phone asking about its request. An approved request signs the phone in once.
export async function requestStatus(
	secret: unknown,
	cookies: Cookies,
	request: Request
): Promise<RequestState> {
	if (typeof secret !== 'string' || secret.length < 20 || secret.length > 100)
		return { result: 'closed' };
	await expireOld();
	const row = await queryOne<{
		id: string;
		status: string;
		operator_id: string | null;
		reject_reason: string | null;
		used_at: Date | null;
		plant: string | null;
	}>(
		`SELECT r.id, r.status, r.operator_id, r.reject_reason, r.used_at, pl.name AS plant
		 FROM operator_requests r LEFT JOIN plants pl ON pl.id = r.near_plant_ids[1]
		 WHERE r.secret_hash = $1`,
		[hashOf(secret)]
	);
	if (!row) return { result: 'closed' };
	// The plant deciding now: it changes when a plant manager sends the request on.
	if (row.status === 'pending') return { result: 'waiting', plant: row.plant };
	if (row.status === 'rejected') return { result: 'rejected', reason: row.reject_reason };
	if (row.status !== 'approved' || !row.operator_id || row.used_at) return { result: 'closed' };
	const used = await pool.query(
		'UPDATE operator_requests SET used_at = now() WHERE id = $1 AND used_at IS NULL',
		[row.id]
	);
	if (!used.rowCount) return { result: 'closed' };
	return startOperatorSession(cookies, request, row.operator_id);
}

// The phone takes its request back (Cancel, or Wrong plant? Change it): nobody sees it any more.
export async function withdrawRequest(secret: unknown) {
	if (typeof secret !== 'string' || secret.length < 20 || secret.length > 100) return false;
	const done = await pool.query(
		`UPDATE operator_requests SET status = 'expired' WHERE secret_hash = $1 AND status = 'pending'`,
		[hashOf(secret)]
	);
	return Boolean(done.rowCount);
}

function expireOld() {
	return pool.query(
		`UPDATE operator_requests SET status = 'expired'
		 WHERE status = 'pending' AND created_at < now() - $1 * interval '1 day'`,
		[REQUEST_DAYS]
	);
}

// Requests the viewer decides: the plant managers of the plant the operator chose. Never admins:
// they cannot know who a pump's operator is. (near_plant_ids holds that one plant.)
const REQUEST_SCOPE = `($1 = 'plant-manager' AND r.near_plant_ids && ARRAY(
	SELECT pma.plant_id FROM plant_manager_assignments pma WHERE pma.manager_id = $2::uuid))`;

export async function listRequests(viewer: Viewer) {
	await expireOld();
	return query<{
		id: string;
		photo: string | null;
		name: string | null;
		created_at: Date;
		plant_id: string | null;
		plant_name: string | null;
		forwarded_from: string | null;
		forwarded_by_name: string | null;
	}>(
		`SELECT r.id, r.photo, r.name, r.created_at, pl.id AS plant_id, pl.name AS plant_name,
		        fp.name AS forwarded_from, r.forwarded_by_name
		 FROM operator_requests r
		 LEFT JOIN plants pl ON pl.id = r.near_plant_ids[1]
		 LEFT JOIN plants fp ON fp.id = r.forwarded_from_plant_id
		 WHERE r.status = 'pending' AND ${REQUEST_SCOPE}
		 ORDER BY r.created_at DESC LIMIT 50`,
		[viewer.role, viewer.id]
	);
}

// New requests since the viewer last opened Operators, for the navigation badge (navCounts.ts).
export async function newRequestCount(role: string, userId: string, since: string) {
	const row = await queryOne<{ n: number }>(
		`SELECT count(*)::int AS n FROM operator_requests r
		 WHERE r.status = 'pending' AND r.created_at > ${since} AND ${REQUEST_SCOPE}`,
		[role, userId]
	);
	return row?.n ?? 0;
}

// People in the operator photo at a pump that has registered operators, not one of them, in the
// last 7 days. A person who becomes an operator by the 3-shift rule drops out by themselves.
export async function listStandins(viewer: Viewer) {
	return query<{
		person_id: string;
		name: string | null;
		pump_id: string;
		pump_code: string;
		plant_name: string;
		photo: string | null;
		last_at: Date;
		shifts: number;
	}>(
		`SELECT * FROM (
		   SELECT DISTINCT ON (p.id) p.id AS person_id, p.name, p.pump_id, pu.pump_code,
		          pl.name AS plant_name, e.face_crop_url AS photo, s.submitted_at AS last_at,
		          (SELECT count(DISTINCT s2.session_date)::int FROM attendance_face_evidence e2
		           JOIN attendance_sessions s2 ON s2.id = e2.session_id
		           WHERE e2.person_id = p.id AND e2.is_operator
		             AND s2.submitted_at > now() - interval '30 days') AS shifts
		   FROM attendance_face_evidence e
		   JOIN attendance_sessions s ON s.id = e.session_id
		   JOIN persons p ON p.id = e.person_id
		   JOIN pumps pu ON pu.id = p.pump_id JOIN plants pl ON pl.id = pu.plant_id
		   WHERE e.is_operator AND s.status = 'completed' AND s.submitted_at > now() - interval '7 days'
		     AND p.operator_id IS NULL AND p.status IN ('active', 'pending_review')
		     AND EXISTS (SELECT 1 FROM operators o WHERE o.pump_id = p.pump_id AND o.status = 'active')
		     AND NOT EXISTS (SELECT 1 FROM operator_standin_dismissed d WHERE d.person_id = p.id)
		     AND $1 <> 'admin' AND ${allowed('pl.id')}
		   ORDER BY p.id, s.submitted_at DESC) q
		 ORDER BY q.last_at DESC LIMIT 20`,
		[viewer.role, viewer.id]
	);
}

// Face sign-in per Area (admins). Plant managers see whether it is on for their plants.
export async function linkAreas(viewer: Viewer) {
	return query<{ id: string; name: string; enabled: boolean }>(
		`SELECT a.id, a.name, a.operator_link_enabled AS enabled FROM areas a
		 WHERE $1 = 'admin' OR EXISTS (SELECT 1 FROM manager_plants mp JOIN plants pl ON pl.id = mp.plant_id
		   WHERE pl.area_id = a.id AND mp.manager_id = $2::uuid)
		 ORDER BY a.name`,
		[viewer.role, viewer.id]
	);
}

const refused = (status: number, message: string) =>
	fail(status, { formKind: 'edit', success: false, message });
const saved = (message: string) => ({ formKind: 'edit', success: true, message });

async function approveRequest({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const id = String(form.get('request') ?? '');
	const pump = await pumpInArea(viewer, String(form.get('pump') ?? ''));
	if (!pump) return refused(400, 'Choose the pump.');
	if (!UUID_PATTERN.test(id)) return refused(404, 'This request is not open any more.');
	return inTransaction(async (client) => {
		const { rows } = await client.query(
			`SELECT r.id, r.embedding::text AS vector, r.photo, r.name FROM operator_requests r
			 WHERE r.id = $3 AND r.status = 'pending' AND ${REQUEST_SCOPE} FOR UPDATE`,
			[viewer.role, viewer.id, id]
		);
		const asked = rows[0];
		if (!asked) return refused(404, 'This request is not open any more.');
		const by = await actorName(viewer);
		// Someone already on the list (removed, or registered meanwhile): the same person, moved here.
		const closest = await closestOperator(client, asked.vector);
		let operatorId: string;
		if (closest?.clear) {
			operatorId = closest.id;
			const { rows: known } = await client.query(
				'SELECT id, pump_id FROM operators WHERE id = $1',
				[operatorId]
			);
			await client.query(
				`UPDATE operators SET status = 'active', removed_at = NULL, name = COALESCE(name, $2),
				   photo = COALESCE($3, photo), photo_at = now() WHERE id = $1`,
				[operatorId, asked.name, asked.photo]
			);
			await addOperatorFaces(client, operatorId, [asked.vector]);
			if (known[0].pump_id !== pump.id) await setPump(client, viewer, known[0], pump.id);
		} else {
			const { rows: made } = await client.query(
				`INSERT INTO operators (pump_id, name, photo, source) VALUES ($1, $2, $3, $4) RETURNING id`,
				[pump.id, asked.name, asked.photo, viewer.role]
			);
			operatorId = made[0].id;
			await addOperatorFaces(client, operatorId, [asked.vector]);
			await client.query(
				`INSERT INTO operator_moves (operator_id, to_pump_id, by_role, by_name)
				 VALUES ($1, $2, $3, $4)`,
				[operatorId, pump.id, viewer.role, by]
			);
		}
		await client.query(
			`UPDATE operator_requests SET status = 'approved', operator_id = $2, decided_by_role = $3,
			   decided_by_name = $4, decided_at = now() WHERE id = $1`,
			[asked.id, operatorId, viewer.role, by]
		);
		await audit(client, viewer, 'approve_operator_request', operatorId, {
			request: asked.id,
			pump: pump.id
		});
		return saved(
			`${asked.name ?? 'The new operator'} is registered at ${pump.pump_code}. Their phone opens the pump by itself.`
		);
	});
}

// "Not our plant": a plant manager sends the request on to the plant the person works at. The phone
// keeps waiting and shows the new plant; the operator does nothing.
async function forwardRequest({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const id = String(form.get('request') ?? '');
	const plantId = String(form.get('plant') ?? '');
	if (!UUID_PATTERN.test(id)) return refused(404, 'This request is not open any more.');
	const plant = UUID_PATTERN.test(plantId)
		? await queryOne<{ id: string; name: string }>(
				`SELECT q.id, q.name FROM (${JOIN_PLANTS}) q WHERE q.id = $3`,
				[null, null, plantId]
			)
		: null;
	if (!plant) return refused(400, 'Choose the plant they work at.');
	return inTransaction(async (client) => {
		const { rows } = await client.query(
			`SELECT r.id, r.near_plant_ids[1] AS plant_id FROM operator_requests r
			 WHERE r.id = $3 AND r.status = 'pending' AND ${REQUEST_SCOPE} FOR UPDATE`,
			[viewer.role, viewer.id, id]
		);
		const asked = rows[0];
		if (!asked) return refused(404, 'This request is not open any more.');
		if (asked.plant_id === plant.id) return refused(400, 'Choose another plant.');
		await client.query(
			`UPDATE operator_requests SET near_plant_ids = ARRAY[$2::uuid], forwarded_from_plant_id = $3,
			   forwarded_by_name = $4, forwarded_at = now() WHERE id = $1`,
			[asked.id, plant.id, asked.plant_id, await actorName(viewer)]
		);
		await client.query(
			`INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details)
			 VALUES (NULL, 'forward_operator_request', 'operator_request', $1, $2)`,
			[
				asked.id,
				JSON.stringify({
					from: asked.plant_id,
					to: plant.id,
					by: { role: viewer.role, id: viewer.id }
				})
			]
		);
		return saved(`Sent on to ${plant.name}. Their plant managers choose the pump.`);
	});
}

async function rejectRequest({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const id = String(form.get('request') ?? '');
	const reason =
		String(form.get('reason') ?? '')
			.trim()
			.slice(0, 200) || null;
	if (!UUID_PATTERN.test(id)) return refused(404, 'This request is not open any more.');
	const done = await pool.query(
		`UPDATE operator_requests r SET status = 'rejected', reject_reason = $4, decided_by_role = $1,
		   decided_by_name = $5, decided_at = now()
		 WHERE r.id = $3 AND r.status = 'pending' AND ${REQUEST_SCOPE}`,
		[viewer.role, viewer.id, id, reason, await actorName(viewer)]
	);
	if (!done.rowCount) return refused(404, 'This request is not open any more.');
	return saved('The request is turned down. The phone shows it.');
}

async function standinInScope(viewer: Viewer, personId: string) {
	if (!UUID_PATTERN.test(personId)) return null;
	return queryOne<{ id: string; pump_id: string; pump_code: string; name: string | null }>(
		`SELECT p.id, p.pump_id, pu.pump_code, p.name FROM persons p
		 JOIN pumps pu ON pu.id = p.pump_id
		 WHERE p.id = $3 AND p.operator_id IS NULL AND $1 <> 'admin' AND ${allowed('pu.plant_id')}`,
		[viewer.role, viewer.id, personId]
	);
}

// Registers a stand-in as an operator of the pump they sent from, with their faces from there.
async function registerStandin({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const person = await standinInScope(viewer, String(form.get('person') ?? ''));
	if (!person) return refused(404, 'This person is not on your list any more.');
	return inTransaction(async (client) => {
		const { rows: faces } = await client.query(
			`SELECT v.embedding::text AS vector FROM person_face_vectors v
			 LEFT JOIN attendance_face_evidence e ON e.session_id = v.session_id AND e.person_id = v.person_id
			 WHERE v.person_id = $1 AND v.in_gallery
			 ORDER BY COALESCE(e.is_operator, false) DESC, v.created_at DESC LIMIT $2`,
			[person.id, OPERATOR_FACES]
		);
		if (!faces.length) return refused(422, 'No clear face of this person yet. Use Add operator.');
		const closest = await closestOperator(client, faces[0].vector);
		if (closest?.clear) {
			await client.query('UPDATE persons SET operator_id = $2 WHERE id = $1', [
				person.id,
				closest.id
			]);
			const { rows } = await client.query(
				`SELECT ${NAME} AS name, pu.pump_code FROM operators o JOIN pumps pu ON pu.id = o.pump_id
				 WHERE o.id = $1`,
				[closest.id]
			);
			return saved(
				`This is ${rows[0].name ?? 'an operator'} of ${rows[0].pump_code}. Change their pump if they moved.`
			);
		}
		const { rows: made } = await client.query(
			`INSERT INTO operators (pump_id, name, photo, source)
			 VALUES ($1, $2, (SELECT e.face_crop_url FROM attendance_face_evidence e
			   JOIN attendance_sessions s ON s.id = e.session_id
			   WHERE e.person_id = $3 AND e.is_operator AND e.face_crop_url IS NOT NULL
			   ORDER BY s.submitted_at DESC LIMIT 1), $4)
			 RETURNING id`,
			[person.pump_id, person.name, person.id, viewer.role]
		);
		const operatorId = made[0].id;
		await addOperatorFaces(
			client,
			operatorId,
			faces.map((f: { vector: string }) => f.vector).reverse()
		);
		await client.query(
			`INSERT INTO operator_moves (operator_id, to_pump_id, by_role, by_name) VALUES ($1, $2, $3, $4)`,
			[operatorId, person.pump_id, viewer.role, await actorName(viewer)]
		);
		await client.query('UPDATE persons SET operator_id = $2 WHERE id = $1', [
			person.id,
			operatorId
		]);
		await audit(client, viewer, 'add_operator', operatorId, {
			pump: person.pump_id,
			from_person: person.id
		});
		return saved(`${person.name ?? 'They'} are registered as an operator of ${person.pump_code}.`);
	});
}

async function ignoreStandin({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	const form = await request.formData();
	const person = await standinInScope(viewer, String(form.get('person') ?? ''));
	if (!person) return refused(404, 'This person is not on your list any more.');
	await pool.query(
		`INSERT INTO operator_standin_dismissed (person_id, dismissed_by_role, dismissed_by_id)
		 VALUES ($1, $2, $3) ON CONFLICT (person_id) DO NOTHING`,
		[person.id, viewer.role, viewer.id]
	);
	return saved('Hidden. Their attendance is counted as before.');
}

async function setLinkAreas({ request, locals }: RequestEvent) {
	const viewer = locals.user!;
	if (viewer.role !== 'admin') return refused(403, 'Only an admin can switch this.');
	const form = await request.formData();
	const ids = form
		.getAll('area')
		.map(String)
		.filter((id) => UUID_PATTERN.test(id));
	return inTransaction(async (client) => {
		const { rows: before } = await client.query(
			'SELECT id FROM areas WHERE operator_link_enabled ORDER BY name'
		);
		await client.query('UPDATE areas SET operator_link_enabled = (id = ANY($1::uuid[]))', [ids]);
		await client.query(
			`INSERT INTO admin_audit_log (admin_id, action, target_type, target_id, details)
			 VALUES ($1, 'update_operator_link_areas', 'areas', NULL, $2)`,
			[viewer.id, JSON.stringify({ before: before.map((r) => r.id), after: ids })]
		);
		return saved(
			ids.length
				? `Face sign-in is on in ${ids.length} ${ids.length === 1 ? 'area' : 'areas'}.`
				: 'Face sign-in is off in every area.'
		);
	});
}

export const requestActions = {
	approveRequest,
	forwardRequest,
	rejectRequest,
	registerStandin,
	ignoreStandin,
	setLinkAreas
};
