// Unit tests for face sign-in (signInOperator in worker/operators.js) and its accuracy check on
// past operator photos (worker/operatorSignInEval.js), step 2 of "attendance straight from one link".
// Run: npm run test:unit (scripts/run-unit.mjs).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { signInOperator } from '../../worker/operators.js';
import { evaluateOperatorSignIn } from '../../worker/operatorSignInEval.js';
import { TODAY, area, db, face, person, pump, seen, session } from './fixtures';

before(() => db.connect());
after(() => db.end());
beforeEach(() => db.query('BEGIN'));
afterEach(() => db.query('ROLLBACK'));

// An operator at a pump, known by the given faces.
async function operator(pumpId: string, faces: string[], status = 'active') {
	const { rows } = await db.query(
		`INSERT INTO operators (pump_id, source, status) VALUES ($1, 'admin', $2) RETURNING id`,
		[pumpId, status]
	);
	for (const vector of faces)
		await db.query('INSERT INTO operator_faces (operator_id, embedding) VALUES ($1, $2::vector)', [
			rows[0].id,
			vector
		]);
	return rows[0].id as string;
}

// A past shift whose operator photo showed this worker with this face.
async function operatorPhoto(pumpId: string, personId: string, vector: string) {
	const s = await session(pumpId, TODAY);
	await seen(personId, s, vector);
	await db.query(
		'UPDATE attendance_face_evidence SET is_operator = true WHERE session_id = $1 AND person_id = $2',
		[s, personId]
	);
	return s;
}

async function workerOf(pumpId: string, operatorId: string | null) {
	const id = await person(pumpId);
	await db.query('UPDATE persons SET operator_id = $2 WHERE id = $1', [id, operatorId]);
	return id;
}

describe('signInOperator', () => {
	test('a clear match opens that operator and their pump', async () => {
		const { plantId } = await area();
		const [a, b] = [await pump(plantId), await pump(plantId)];
		const ramesh = await operator(a, [face({ 0: 1 })]);
		await operator(b, [face({ 2: 1 })]);
		const match = await signInOperator(db, face({ 0: 0.9, 1: 0.436 }));
		assert.equal(match?.id, ramesh);
		assert.equal(match?.pumpId, a);
		assert.equal(match?.clear, true);
	});

	test('below 0.40, or less than 0.10 ahead of the next operator, asks again', async () => {
		const { plantId } = await area();
		const p = await pump(plantId);
		await operator(p, [face({ 0: 1 })]);
		assert.equal((await signInOperator(db, face({ 0: 0.35, 1: 0.937 })))?.clear, false);
		// A lookalike operator 0.855 like the photo, 0.045 behind Ramesh's 0.90: too close to call.
		await operator(p, [face({ 0: 0.95, 2: 0.312 })]);
		const close = await signInOperator(db, face({ 0: 0.9, 1: 0.436 }));
		assert.equal(close?.clear, false);
		assert.ok(close?.runnerUp);
	});

	test('a removed operator never signs in', async () => {
		const { plantId } = await area();
		await operator(await pump(plantId), [face({ 0: 1 })], 'removed');
		assert.equal(await signInOperator(db, face({ 0: 1 })), null);
	});

	test('skipSame leaves out a stored face identical to the photo', async () => {
		const { plantId } = await area();
		const id = await operator(await pump(plantId), [face({ 0: 1 })]);
		assert.equal((await signInOperator(db, face({ 0: 1 })))?.id, id);
		assert.equal(await signInOperator(db, face({ 0: 1 }), { skipSame: true }), null);
	});
});

describe('evaluateOperatorSignIn', () => {
	test('counts right, ask and refused, and passes with no wrong pump', async () => {
		const { plantId } = await area();
		const [a, b, c] = [await pump(plantId), await pump(plantId), await pump(plantId)];
		// Ramesh: his photo is also one of his stored faces; the other stored face still opens him.
		const ramesh = await operator(a, [face({ 0: 1 }), face({ 0: 0.9, 1: 0.436 })]);
		await operatorPhoto(a, await workerOf(a, ramesh), face({ 0: 1 }));
		// Suresh in poor light: no clear match, asked for one more photo.
		const suresh = await operator(b, [face({ 5: 1 })]);
		await operatorPhoto(b, await workerOf(b, suresh), face({ 5: 0.35, 6: 0.937 }));
		// A stand-in nobody registered: kept out.
		await operatorPhoto(c, await workerOf(c, null), face({ 8: 1 }));

		const result = await evaluateOperatorSignIn(db, { days: 30 });
		assert.equal(result.photos, 3);
		assert.equal(result.right, 1);
		assert.equal(result.ask, 1);
		assert.equal(result.refused, 1);
		assert.equal(result.wrong, 0);
		assert.equal(result.openFirstTry, 0.5);
		assert.equal(result.pass, true);
	});

	test('a stand-in who looks like an operator is a wrong pump and fails the check', async () => {
		const { plantId } = await area();
		const [a, b] = [await pump(plantId), await pump(plantId)];
		await operator(a, [face({ 0: 1 })]);
		// Not an operator, but 0.80 like Ramesh: sign-in would open Ramesh's pump.
		const s = await operatorPhoto(b, await workerOf(b, null), face({ 0: 0.8, 4: 0.6 }));

		const result = await evaluateOperatorSignIn(db, { days: 30 });
		assert.equal(result.wrong, 1);
		assert.equal(result.pass, false);
		assert.equal(result.closest[0].outcome, 'wrong');
		assert.equal(result.closest[0].session_id, s);
		assert.ok(Math.abs((result.closest[0].otherBest ?? 0) - 0.8) < 1e-6);
	});

	test('the right operator sending from a pump they left counts as right, noted as moved', async () => {
		const { plantId } = await area();
		const [oldPump, newPump] = [await pump(plantId), await pump(plantId)];
		const ramesh = await operator(newPump, [face({ 0: 1 })]);
		await operatorPhoto(oldPump, await workerOf(oldPump, ramesh), face({ 0: 0.9, 1: 0.436 }));
		const result = await evaluateOperatorSignIn(db, { days: 30 });
		assert.equal(result.right, 1);
		assert.equal(result.rightOtherPump, 1);
	});

	test('only operator photos within the days asked are checked', async () => {
		const { plantId } = await area();
		const p = await pump(plantId);
		const ramesh = await operator(p, [face({ 0: 1 })]);
		const s = await operatorPhoto(p, await workerOf(p, ramesh), face({ 0: 0.9, 1: 0.436 }));
		await db.query(
			`UPDATE attendance_sessions SET submitted_at = now() - interval '40 days' WHERE id = $1`,
			[s]
		);
		assert.equal((await evaluateOperatorSignIn(db, { days: 30 })).photos, 0);
		assert.equal((await evaluateOperatorSignIn(db, { days: 60 })).photos, 1);
	});
});
