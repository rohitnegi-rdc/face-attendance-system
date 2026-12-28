// Step 2 of "attendance straight from one link": the accuracy check for face sign-in, run on the
// operator photos pumps already sent. Each past operator photo is signed in as if from a new
// phone (signInOperator, its own stored face left out) and the result is compared with who that
// worker is on the operators list. Reads only; nothing is written.
//
// Outcomes per photo:
//   right    a clear match to the operator the worker is (opens their pump)
//   ask      no clear match; the screen would ask for one more photo
//   wrong    a clear match to ANYONE ELSE (opens another operator's pump). The target is 0.
//   refused  the worker is not an operator and no one clear matched (correctly not let in)
// The check passes only when wrong = 0.

import { OPERATOR_MARGIN, OPERATOR_THRESHOLD, signInOperator } from './operators.js';

/** @typedef {{ query: (text: string, params?: any[]) => Promise<{ rows: any[], rowCount: number | null }> }} Db */

/**
 * @param {Db} db
 * @param {{ days?: number, closest?: number }} [options]
 */
export async function evaluateOperatorSignIn(db, { days = 90, closest = 20 } = {}) {
	// One row per operator photo: the operator's own face from it, and who that worker is.
	const { rows: photos } = await db.query(
		`SELECT DISTINCT ON (e.session_id, e.person_id)
		        e.session_id, e.person_id, s.pump_id AS sent_from,
		        p.operator_id AS truth, o.pump_id AS truth_pump, v.embedding::text AS vector
		 FROM attendance_face_evidence e
		 JOIN attendance_sessions s ON s.id = e.session_id
		 JOIN persons p ON p.id = e.person_id
		 JOIN person_face_vectors v ON v.session_id = e.session_id AND v.person_id = e.person_id
		 LEFT JOIN operators o ON o.id = p.operator_id AND o.status = 'active'
		 WHERE e.is_operator AND s.status = 'completed'
		   AND s.submitted_at > now() - $1 * interval '1 day'
		 ORDER BY e.session_id, e.person_id, v.created_at DESC`,
		[days]
	);

	const counts = { photos: photos.length, right: 0, ask: 0, wrong: 0, refused: 0 };
	// Right person, but sent from another pump than theirs today (they moved since): not an error.
	let rightOtherPump = 0;
	/** @type {{ session_id: string, person_id: string, outcome: string, similarity: number, otherBest: number | null }[]} */
	const cases = [];

	for (const photo of photos) {
		// A removed operator counts as not an operator.
		const truth = photo.truth_pump ? photo.truth : null;
		const match = await signInOperator(db, photo.vector, { skipSame: true });
		/** @type {'right' | 'ask' | 'wrong' | 'refused'} */
		let outcome;
		if (match?.clear) outcome = match.id === truth ? 'right' : 'wrong';
		else outcome = truth ? 'ask' : 'refused';
		counts[outcome]++;
		if (outcome === 'right' && photo.truth_pump !== photo.sent_from) rightOtherPump++;

		// How close the best OTHER operator came: the headroom before a wrong pump would open.
		const otherBest = !match
			? null
			: match.id !== truth
				? match.similarity
				: (match.runnerUp?.similarity ?? null);
		cases.push({
			session_id: photo.session_id,
			person_id: photo.person_id,
			outcome,
			similarity: match?.similarity ?? 0,
			otherBest
		});
	}

	const rate = (/** @type {number} */ n) => (counts.photos ? n / counts.photos : 0);
	const ofOperators = counts.right + counts.ask;
	return {
		days,
		rule: { threshold: OPERATOR_THRESHOLD, margin: OPERATOR_MARGIN },
		...counts,
		rightOtherPump,
		rates: {
			right: rate(counts.right),
			ask: rate(counts.ask),
			wrong: rate(counts.wrong),
			refused: rate(counts.refused)
		},
		// Of the operators' own photos (wrong ones aside), how many open on the first photo.
		openFirstTry: ofOperators ? counts.right / ofOperators : 0,
		pass: counts.wrong === 0,
		// Wrong ones first, then the photos where another operator came closest.
		closest: cases
			.filter((c) => c.otherBest !== null)
			.sort(
				(a, b) =>
					Number(b.outcome === 'wrong') - Number(a.outcome === 'wrong') ||
					(b.otherBest ?? 0) - (a.otherBest ?? 0)
			)
			.slice(0, closest)
	};
}
