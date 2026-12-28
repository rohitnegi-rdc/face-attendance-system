// Pump operators (migration 062), step 1 of "attendance straight from one link": the list of who
// the operators are. The worker fills it from the operator photos pumps already send; plant
// managers and admins correct it (src/lib/server/operators.ts uses the same matching rules).
// Nothing on the pump side reads the list yet.

/** @typedef {{ query: (text: string, params?: any[]) => Promise<{ rows: any[], rowCount: number | null }> }} Db */

// Someone is an existing operator after this many shifts in the operator photo within these days,
// so a person who stood in once is not registered.
export const OPERATOR_MIN_SHIFTS = 3;
export const OPERATOR_DAYS = 30;
// The same person only on a clear match, clearly ahead of the next operator: the bar already used
// to link workers between pumps (worker/gangs.js), stricter than the attendance threshold.
export const OPERATOR_THRESHOLD = 0.4;
export const OPERATOR_MARGIN = 0.1;
export const OPERATOR_FACES = 5;
// One writer at a time (the worker's sweep, or someone adding an operator), so the same face can
// never be registered twice at once.
const LOCK = 6202;

/** @param {Db} client inside a transaction */
export async function lockOperators(client) {
	await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
}

// The closest operator to a face, removed ones included. `clear` = surely the same person.
/**
 * @param {Db} db
 * @param {string} vector
 * @returns {Promise<{ id: string, similarity: number, clear: boolean } | null>}
 */
export async function closestOperator(db, vector) {
	const { rows } = await db.query(
		`SELECT operator_id AS id, MAX(1 - (embedding <=> $1::vector)) AS similarity
		 FROM operator_faces GROUP BY operator_id ORDER BY similarity DESC LIMIT 2`,
		[vector]
	);
	if (!rows[0]) return null;
	const similarity = Number(rows[0].similarity);
	return {
		id: rows[0].id,
		similarity,
		clear:
			similarity >= OPERATOR_THRESHOLD &&
			similarity - Number(rows[1]?.similarity ?? 0) >= OPERATOR_MARGIN
	};
}

// Face sign-in (step 3 of the plan; step 2 measures it on past photos, worker/operatorSignInEval.js):
// which active operator a face opens. It opens one only when `clear`; otherwise the screen asks for
// one more photo. Removed operators never sign in. `skipSame` leaves out a stored face identical to
// this one, so a past photo is not matched against itself.
/**
 * @param {Db} db
 * @param {string} vector
 * @param {{ skipSame?: boolean }} [options]
 * @returns {Promise<{ id: string, pumpId: string, similarity: number, runnerUp: { id: string, similarity: number } | null, clear: boolean } | null>}
 */
export async function signInOperator(db, vector, { skipSame = false } = {}) {
	const { rows } = await db.query(
		`SELECT f.operator_id AS id, o.pump_id, MAX(1 - (f.embedding <=> $1::vector)) AS similarity
		 FROM operator_faces f JOIN operators o ON o.id = f.operator_id AND o.status = 'active'
		 WHERE NOT ($2::boolean AND f.embedding = $1::vector)
		 GROUP BY f.operator_id, o.pump_id ORDER BY similarity DESC LIMIT 2`,
		[vector, skipSame]
	);
	if (!rows[0]) return null;
	const similarity = Number(rows[0].similarity);
	const runnerUp = rows[1] ? { id: rows[1].id, similarity: Number(rows[1].similarity) } : null;
	return {
		id: rows[0].id,
		pumpId: rows[0].pump_id,
		similarity,
		runnerUp,
		clear:
			similarity >= OPERATOR_THRESHOLD &&
			similarity - (runnerUp?.similarity ?? 0) >= OPERATOR_MARGIN
	};
}

// Keeps the newest few faces, so an operator is recognised as they look now.
/** @param {Db} client @param {string} operatorId @param {string[]} vectors oldest first */
export async function addOperatorFaces(client, operatorId, vectors) {
	for (const vector of vectors)
		await client.query(
			`INSERT INTO operator_faces (operator_id, embedding, created_at)
			 VALUES ($1, $2::vector, clock_timestamp())`,
			[operatorId, vector]
		);
	await client.query(
		`DELETE FROM operator_faces WHERE id IN (
		   SELECT id FROM operator_faces WHERE operator_id = $1
		   ORDER BY created_at DESC OFFSET $2)`,
		[operatorId, OPERATOR_FACES]
	);
}

// Registers the operators the pumps already have, and links the workers who are operators to them.
// The most recent pump comes first, so someone who qualifies at two pumps is registered at the
// one they work at now. A face too close to an operator to call is left for a person to add.
/**
 * @param {Db} client inside a transaction
 * @returns {Promise<{ registered: number, linked: number }>}
 */
export async function registerOperators(client) {
	await lockOperators(client);
	const { rows: people } = await client.query(
		`SELECT p.id, p.pump_id, max(s.submitted_at) AS last_at,
		        count(DISTINCT (s.session_date, s.gang_slot))::int AS shifts
		 FROM attendance_face_evidence e
		 JOIN attendance_sessions s ON s.id = e.session_id
		 JOIN persons p ON p.id = e.person_id
		 WHERE e.is_operator AND p.operator_id IS NULL AND s.status = 'completed'
		   AND p.status IN ('active', 'pending_review')
		   AND s.submitted_at > now() - $1 * interval '1 day'
		 GROUP BY p.id ORDER BY last_at DESC`,
		[OPERATOR_DAYS]
	);
	let registered = 0;
	let linked = 0;
	for (const person of people) {
		// The faces from the operator photos themselves first, newest first.
		const { rows: faces } = await client.query(
			`SELECT v.embedding::text AS vector FROM person_face_vectors v
			 LEFT JOIN attendance_face_evidence e
			   ON e.session_id = v.session_id AND e.person_id = v.person_id
			 WHERE v.person_id = $1 AND v.in_gallery
			 ORDER BY COALESCE(e.is_operator, false) DESC, v.created_at DESC LIMIT $2`,
			[person.id, OPERATOR_FACES]
		);
		if (!faces.length) continue;
		const closest = await closestOperator(client, faces[0].vector);
		let operatorId;
		if (closest?.clear) {
			operatorId = closest.id;
			linked++;
		} else {
			if (person.shifts < OPERATOR_MIN_SHIFTS) continue;
			if (closest && closest.similarity >= OPERATOR_THRESHOLD) continue;
			const { rows: made } = await client.query(
				`INSERT INTO operators (pump_id, source, photo)
				 VALUES ($1, 'auto', (SELECT e.face_crop_url FROM attendance_face_evidence e
				   JOIN attendance_sessions s ON s.id = e.session_id
				   WHERE e.person_id = $2 AND e.is_operator AND e.face_crop_url IS NOT NULL
				   ORDER BY s.submitted_at DESC LIMIT 1))
				 RETURNING id`,
				[person.pump_id, person.id]
			);
			operatorId = made[0].id;
			await addOperatorFaces(client, operatorId, faces.map((f) => f.vector).reverse());
			await client.query(
				`INSERT INTO operator_moves (operator_id, to_pump_id, by_role) VALUES ($1, $2, 'system')`,
				[operatorId, person.pump_id]
			);
			registered++;
		}
		await client.query('UPDATE persons SET operator_id = $2 WHERE id = $1', [
			person.id,
			operatorId
		]);
	}
	return { registered, linked };
}

/**
 * @param {{ connect: () => Promise<Db & { release: () => void }> }} pool
 * @param {(level: string, fields: object, message: string) => void} log
 */
export async function sweepOperators(pool, log) {
	const client = await pool.connect();
	try {
		await client.query('BEGIN');
		const done = await registerOperators(client);
		await client.query('COMMIT');
		if (done.registered || done.linked) log('info', done, 'operators registered from pump photos');
	} catch (err) {
		await client.query('ROLLBACK').catch(() => {});
		throw err;
	} finally {
		client.release();
	}
}
