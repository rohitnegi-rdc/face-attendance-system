// Unit tests for the operators list filled from the pumps' operator photos (worker/operators.js,
// migration 062): who is registered, at which pump, and who is left for a person to decide.
// Run: npm run test:unit (scripts/run-unit.mjs).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { closestOperator, registerOperators } from '../../worker/operators.js';
import { area, db, face, person, pump, seen, session } from './fixtures';

before(() => db.connect());
after(() => db.end());
// The list covers every Area, so each test runs on an empty one and leaves nothing behind.
beforeEach(() => db.query('BEGIN'));
afterEach(() => db.query('ROLLBACK'));

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

// A worker in the operator photo of one shift start on each of the given days ago.
async function operatorAt(pumpId: string, vector: string, daysAgo: number[]) {
	const id = await person(pumpId);
	for (const ago of daysAgo) {
		const s = await session(pumpId, day(ago));
		await db.query(
			`UPDATE attendance_sessions SET submitted_at = now() - $2 * interval '1 day' WHERE id = $1`,
			[s, ago]
		);
		await seen(id, s, vector);
		await db.query('UPDATE attendance_face_evidence SET is_operator = true WHERE session_id = $1', [
			s
		]);
	}
	return id;
}

async function operators() {
	const { rows } = await db.query('SELECT * FROM operators');
	return rows;
}
async function operatorOf(personId: string) {
	const { rows } = await db.query('SELECT operator_id FROM persons WHERE id = $1', [personId]);
	return rows[0].operator_id as string | null;
}

describe('registerOperators', () => {
	test('3 shifts in 30 days registers; 2 shifts, or older ones, do not', async () => {
		const { plantId } = await area();
		const [a, b, c] = [await pump(plantId), await pump(plantId), await pump(plantId)];
		const regular = await operatorAt(a, face({ 0: 1 }), [1, 2, 3]);
		await operatorAt(b, face({ 1: 1 }), [1, 2]);
		await operatorAt(c, face({ 2: 1 }), [1, 2, 40]);
		assert.deepEqual(await registerOperators(db), { registered: 1, linked: 0 });
		const [only, ...rest] = await operators();
		assert.equal(rest.length, 0);
		assert.equal(only.pump_id, a);
		assert.equal(only.source, 'auto');
		assert.equal(await operatorOf(regular), only.id);
	});

	test('a start and an end of the same day are one shift', async () => {
		const { plantId } = await area();
		const p = await pump(plantId);
		const id = await operatorAt(p, face({ 0: 1 }), [1, 2]);
		const end = await session(p, day(1), 'evening');
		await seen(id, end, face({ 0: 1 }));
		await db.query('UPDATE attendance_face_evidence SET is_operator = true WHERE session_id = $1', [
			end
		]);
		assert.equal((await registerOperators(db)).registered, 0);
	});

	test('the same person at two pumps is one operator, at the most recent pump', async () => {
		const { plantId } = await area();
		const [old, now] = [await pump(plantId), await pump(plantId)];
		const before = await operatorAt(old, face({ 0: 1 }), [10, 11, 12]);
		const after = await operatorAt(now, face({ 0: 0.9, 1: 0.436 }), [1, 2, 3]);
		assert.deepEqual(await registerOperators(db), { registered: 1, linked: 1 });
		const [only, ...rest] = await operators();
		assert.equal(rest.length, 0);
		assert.equal(only.pump_id, now);
		assert.equal(await operatorOf(before), await operatorOf(after));
	});

	test('running again changes nothing, and never moves an operator', async () => {
		const { plantId } = await area();
		const [p, other] = [await pump(plantId), await pump(plantId)];
		await operatorAt(p, face({ 0: 1 }), [4, 5, 6]);
		await registerOperators(db);
		await operatorAt(other, face({ 0: 1 }), [1, 2, 3]);
		assert.deepEqual(await registerOperators(db), { registered: 0, linked: 1 });
		assert.deepEqual(await registerOperators(db), { registered: 0, linked: 0 });
		const [only, ...rest] = await operators();
		assert.equal(rest.length, 0);
		assert.equal(only.pump_id, p);
	});

	test('a removed operator is not registered again', async () => {
		const { plantId } = await area();
		const [p, other] = [await pump(plantId), await pump(plantId)];
		await operatorAt(p, face({ 0: 1 }), [4, 5, 6]);
		await registerOperators(db);
		await db.query(`UPDATE operators SET status = 'removed'`);
		await operatorAt(other, face({ 0: 1 }), [1, 2, 3]);
		assert.equal((await registerOperators(db)).registered, 0);
		assert.equal((await operators()).length, 1);
	});

	test('a face as close to two operators is left for a person', async () => {
		const { plantId } = await area();
		const [a, b, c] = [await pump(plantId), await pump(plantId), await pump(plantId)];
		await operatorAt(a, face({ 0: 1 }), [4, 5, 6]);
		await operatorAt(b, face({ 1: 1 }), [4, 5, 6]);
		await registerOperators(db);
		const between = face({ 0: 0.6, 1: 0.6, 2: 0.529 });
		const unsure = await operatorAt(c, between, [1, 2, 3]);
		assert.equal((await closestOperator(db, between))?.clear, false);
		assert.deepEqual(await registerOperators(db), { registered: 0, linked: 0 });
		assert.equal(await operatorOf(unsure), null);
	});
});
