// Unit tests for the "still on the default password" flag of the admin Users page (migration 063):
// the database works it out from the hash itself, on every insert and password change.
// Run: npm run test:unit (scripts/run-unit.mjs).
import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { DEFAULT_PASSWORD } from '../../src/lib/server/auth';
import { area, db, pump } from './fixtures';

before(() => db.connect());
after(() => db.end());
beforeEach(() => db.query('BEGIN'));
afterEach(() => db.query('ROLLBACK'));

const isDefault = async (hash: string | null) =>
	(await db.query('SELECT is_default_password($1) AS yes', [hash])).rows[0].yes as boolean;

describe('is_default_password', () => {
	test('agrees with DEFAULT_PASSWORD in auth.ts', async () => {
		assert.equal(await isDefault(await bcrypt.hash(DEFAULT_PASSWORD, 4)), true);
		assert.equal(await isDefault(await bcrypt.hash('Someone-Own-9', 4)), false);
	});

	test('anything that is not a bcrypt hash is never the default', async () => {
		assert.equal(await isDefault(null), false);
		assert.equal(await isDefault('x'), false);
		assert.equal(await isDefault('$2a$broken'), false);
	});
});

describe('password_is_default', () => {
	test('is set on insert and kept on every password change, for each kind of login', async () => {
		const { plantId } = await area();
		const pumpId = await pump(plantId);
		const def = await bcrypt.hash(DEFAULT_PASSWORD, 4);
		const own = await bcrypt.hash('Someone-Own-9', 4);
		const { rows: m } = await db.query(
			`INSERT INTO plant_managers (name, email, password_hash) VALUES ('M', 'm@unit.test', $1)
			 RETURNING id`,
			[def]
		);
		const { rows: a } = await db.query(
			`INSERT INTO admins (email, password_hash) VALUES ('a@unit.test', $1) RETURNING id`,
			[own]
		);
		const flag = async (table: string, id: string) =>
			(await db.query(`SELECT password_is_default FROM ${table} WHERE id = $1`, [id])).rows[0]
				.password_is_default as boolean;

		assert.equal(await flag('plant_managers', m[0].id), true);
		assert.equal(await flag('admins', a[0].id), false);
		// The fixture pump's hash is 'x': not a password anyone can use.
		assert.equal(await flag('pumps', pumpId), false);

		await db.query('UPDATE pumps SET password_hash = $1 WHERE id = $2', [def, pumpId]);
		await db.query('UPDATE plant_managers SET password_hash = $1 WHERE id = $2', [own, m[0].id]);
		assert.equal(await flag('pumps', pumpId), true);
		assert.equal(await flag('plant_managers', m[0].id), false);

		// Changing anything else leaves it alone.
		await db.query(`UPDATE plant_managers SET name = 'N' WHERE id = $1`, [m[0].id]);
		assert.equal(await flag('plant_managers', m[0].id), false);
	});
});
