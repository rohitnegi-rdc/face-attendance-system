// OPL: the Operators page (migration 062, worker/operators.js, src/lib/server/operators.ts), step 1
// of "attendance straight from one link". Existing operators are registered from the photos pumps
// already send; a plant manager adds, moves, renames and removes them. Pump logins do not change.
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
	count,
	createAdmin,
	createArea,
	createPlantManager,
	createPump,
	db,
	login,
	photo,
	recordSession,
	type Pump
} from './helpers';
import { noSidewaysScroll, signIn } from './regularisationHelpers';

const SHOTS = 'artifacts/operators';
const HEADERS = { accept: 'application/json', 'x-sveltekit-action': 'true' };
const who = (name: string) => `${name}-${randomUUID()}`;

async function plantUnder(areaId: string) {
	const { rows } = await db.query(
		'INSERT INTO plants (area_id, name) VALUES ($1, $2) RETURNING id',
		[areaId, `PLANT${randomUUID().slice(0, 8)}`.toUpperCase()]
	);
	return rows[0].id as string;
}
const managerOf = async (plantId: string) => login((await createPlantManager(plantId)).email);

// The Add operator form as the page sends it.
async function add(
	context: APIRequestContext,
	pump: Pump,
	face: Parameters<typeof photo>[0],
	extra: Record<string, string> = {}
) {
	const response = await context.post('/plant-manager/operators?/add', {
		multipart: {
			pump: pump.id,
			...extra,
			photo: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: await photo(face) }
		},
		headers: HEADERS
	});
	const body = await response.json();
	return { type: body.type as string, status: body.status as number, data: String(body.data) };
}

async function edit(context: APIRequestContext, name: string, form: Record<string, string>) {
	const response = await context.post(`/plant-manager/operators?/${name}`, {
		form,
		headers: HEADERS
	});
	const body = await response.json();
	return { type: body.type as string, status: body.status as number };
}

async function operatorsAt(pump: Pump) {
	const { rows } = await db.query(
		`SELECT id, name, source FROM operators WHERE pump_id = $1 AND status = 'active'`,
		[pump.id]
	);
	return rows as { id: string; name: string | null; source: string }[];
}

async function shot(page: Page, name: string) {
	fs.mkdirSync(SHOTS, { recursive: true });
	await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test('OPL-01 an operator in 3 shifts is registered by itself; the pump login still works', async () => {
	test.setTimeout(90_000);
	const area = await createArea();
	const pump = await createPump(area.plantId);
	const context = await login(pump.email);
	const operator = who('OP');
	for (let i = 0; i < 3; i++) {
		const id = await recordSession(context, [operator, who('W')]);
		// Moved to a day of its own with its start closed, so the next photo is a start again.
		await db.query(
			`UPDATE attendance_sessions SET session_date = session_date - $2::int,
			   submitted_at = submitted_at - $2::int * interval '1 day', pairing_status = 'expired'
			 WHERE id = $1`,
			[id, 3 - i]
		);
		await db.query(
			`UPDATE daily_person_attendance SET session_date = session_date - $2::int
			 WHERE pump_id = $1 AND session_date = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
			[pump.id, 3 - i]
		);
		if (i === 1) expect(await operatorsAt(pump)).toHaveLength(0);
	}
	await expect.poll(async () => (await operatorsAt(pump)).length, { timeout: 15_000 }).toBe(1);
	expect((await operatorsAt(pump))[0].source).toBe('auto');

	// Nothing changes for the pump: the same session, and the ID and password still sign in.
	expect((await context.get('/pump')).status()).toBe(200);
	expect((await (await login(pump.email)).get('/pump')).status()).toBe(200);
});

test('OPL-02 a manager adds only at their own pumps, and a bad photo registers nobody', async () => {
	const area = await createArea();
	const mine = await createPump(area.plantId);
	const theirs = await createPump(await plantUnder(area.areaId));
	const manager = await managerOf(area.plantId);

	expect((await add(manager, theirs, [who('A')])).status).toBe(400);
	expect(await operatorsAt(theirs)).toHaveLength(0);
	const none = await add(manager, mine, []);
	expect(none.status).toBe(422);
	expect(none.data).toContain('No face was found');
	expect((await add(manager, mine, [who('A'), who('B')])).data).toContain('More than one person');
	expect((await add(manager, mine, [who('A')], { name: '1' })).status).toBe(400);
	expect(await operatorsAt(mine)).toHaveLength(0);

	const face = who('A');
	expect((await add(manager, mine, [face], { name: 'Ramesh' })).type).toBe('success');
	expect(await operatorsAt(mine)).toMatchObject([{ name: 'Ramesh', source: 'plant-manager' }]);
	expect((await add(manager, mine, [face])).data).toContain('already registered');
	expect(await operatorsAt(mine)).toHaveLength(1);

	// A pump login cannot open an operator's photo.
	const [{ id }] = await operatorsAt(mine);
	const pump = await login(mine.email);
	expect((await pump.get(`/api/operators/${id}/photo`)).status()).toBe(404);
});

test('OPL-03 an operator of another plant moves in only with their photo, and moves are kept', async () => {
	const area = await createArea();
	const otherPlant = await plantUnder(area.areaId);
	const from = await createPump(otherPlant);
	const to = await createPump(area.plantId);
	const oldManager = await managerOf(otherPlant);
	const newManager = await managerOf(area.plantId);
	const face = who('MOVER');
	await add(oldManager, from, [face], { name: 'Suresh' });
	const [{ id }] = await operatorsAt(from);

	// Knowing the id is not enough, and neither is someone else's photo.
	expect((await edit(newManager, 'move', { operator: id, pump: to.id })).status).toBe(404);
	expect((await edit(newManager, 'rename', { operator: id, name: 'Wrong' })).status).toBe(404);
	expect((await edit(newManager, 'remove', { operator: id })).status).toBe(404);
	expect((await newManager.get(`/api/operators/${id}/photo`)).status()).toBe(404);
	await add(newManager, to, [who('X')], { answer: 'same', operator: id });
	expect(await operatorsAt(from)).toHaveLength(1);

	const asked = await add(newManager, to, [face]);
	expect(asked.status).toBe(409);
	expect(asked.data).toContain(from.code);
	// A clear match cannot be answered "different", so nobody is on the list twice.
	const different = { answer: 'different', operator: id };
	expect((await add(newManager, to, [face], different)).status).toBe(409);
	const same = { answer: 'same', operator: id };
	expect((await add(newManager, to, [face], same)).type).toBe('success');
	expect(await operatorsAt(from)).toHaveLength(0);
	expect((await operatorsAt(to)).map((o) => o.id)).toContain(id);
	expect(
		await count(
			'SELECT 1 FROM operator_moves WHERE operator_id = $1 AND from_pump_id = $2 AND to_pump_id = $3',
			[id, from.id, to.id]
		)
	).toBe(1);
	// The old plant can no longer change them.
	expect((await edit(oldManager, 'move', { operator: id, pump: from.id })).status).toBe(404);
});

test('OPL-04 an unclear face asks, a removed operator comes back as the same record', async () => {
	const area = await createArea();
	const pump = await createPump(area.plantId);
	const manager = await managerOf(area.plantId);
	const face = who('LOOK');
	await add(manager, pump, [face], { name: 'Mahesh' });
	const [{ id }] = await operatorsAt(pump);

	const close = [{ identity: face, similarity: 0.34 }];
	expect((await add(manager, pump, close)).status).toBe(409);
	const different = { answer: 'different', operator: id, name: 'Dinesh' };
	expect((await add(manager, pump, close, different)).type).toBe('success');
	expect((await operatorsAt(pump)).map((o) => o.name).sort()).toEqual(['Dinesh', 'Mahesh']);

	expect((await edit(manager, 'remove', { operator: id })).type).toBe('success');
	expect((await operatorsAt(pump)).map((o) => o.name)).toEqual(['Dinesh']);
	expect((await add(manager, pump, [face])).status).toBe(409);
	const same = { answer: 'same', operator: id };
	expect((await add(manager, pump, [face], same)).type).toBe('success');
	expect((await operatorsAt(pump)).map((o) => o.id)).toContain(id);
	// Added, removed and added back are all in the audit log.
	expect(await count('SELECT 1 FROM admin_audit_log WHERE target_id = $1', [id])).toBe(3);
});

test('OPL-05 an operator sending from another pump is flagged and moved with one tap', async ({
	page
}) => {
	test.setTimeout(90_000);
	const area = await createArea();
	const otherPlant = await plantUnder(area.areaId);
	const home = await createPump(otherPlant);
	const now = await createPump(area.plantId);
	const face = who('ROAM');
	await add(await managerOf(otherPlant), home, [face], { name: 'Roshan' });
	await recordSession(await login(now.email), [face, who('W')]);
	const linked = 'SELECT 1 FROM persons WHERE pump_id = $1 AND operator_id IS NOT NULL';
	await expect.poll(() => count(linked, [now.id]), { timeout: 15_000 }).toBe(1);

	await page.setViewportSize({ width: 390, height: 844 });
	await signIn(page, (await createPlantManager(area.plantId)).email);
	await page.goto('/plant-manager/operators');
	const card = page.getByTestId('operator-card');
	await expect(card).toHaveCount(1);
	await expect(card).toContainText(`Now sending photos from ${now.code}`);
	await shot(page, 'moved-390');
	await card.getByRole('button', { name: `Move to ${now.code}` }).click();
	await expect(page.getByTestId('operator-message')).toContainText(now.code);
	await expect(page.getByTestId('operator-moved')).toHaveCount(0);
	await expect(card).toContainText(`Moved from ${home.code}`);
});

test('OPL-06 the page on a phone: add, question, move, name, remove; not for a monitor', async ({
	page
}) => {
	test.setTimeout(120_000);
	const area = await createArea();
	const otherPlant = await plantUnder(area.areaId);
	const [a, b] = [await createPump(area.plantId), await createPump(area.plantId)];
	const away = await createPump(otherPlant);
	const manager = await createPlantManager(area.plantId);
	const mover = { identity: who('MOVER'), crop: 'face-man_38.jpg' };
	await add(await managerOf(otherPlant), away, [mover], { name: 'Suresh Yadav' });

	await page.setViewportSize({ width: 390, height: 844 });
	await signIn(page, manager.email);
	await page.goto('/plant-manager/operators');
	await expect(page.getByTestId('pumps-without')).toContainText('(2)');
	await shot(page, 'empty-390');

	const form = page.getByTestId('operator-add-form');
	const send = async (face: Parameters<typeof photo>[0], image: string) => {
		const buffer = await photo(face, { image });
		await page
			.getByTestId('operator-photo')
			.setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer });
		await page.getByTestId('operator-save').click();
	};
	await page.getByRole('button', { name: `Add operator for ${a.code}` }).click();
	await form.getByLabel('Name').fill('Ramesh Kumar');
	// A photo with nobody in it says so and keeps what was typed.
	await send([], 'face-man_33.jpg');
	await expect(page.getByTestId('operator-problem')).toContainText('No face was found');
	await expect(form.getByLabel('Name')).toHaveValue('Ramesh Kumar');
	await shot(page, 'problem-390');
	await send([{ identity: who('A'), crop: 'face-man_33.jpg' }], 'face-man_33.jpg');
	await expect(page.getByTestId('operator-message')).toContainText('Ramesh Kumar is registered');

	// Someone from another plant: the question shows both photos, and one tap moves them.
	await page.getByTestId('operator-add').click();
	await form.locator(`input[name="pump"][value="${b.id}"]`).check();
	await send([mover], 'face-man_38.jpg');
	await expect(page.getByTestId('operator-match')).toContainText(
		`Already an operator at ${away.code}`
	);
	await noSidewaysScroll(page);
	await shot(page, 'match-390');
	await page.getByTestId('operator-same').click();
	await expect(page.getByTestId('operator-message')).toContainText(`operator of ${b.code}`);
	await expect(page.getByTestId('operator-card')).toHaveCount(2);
	await noSidewaysScroll(page);

	const card = page.getByTestId('operator-card').filter({ hasText: 'Ramesh Kumar' });
	await card.getByTestId('operator-change-pump').click();
	await card.locator(`input[name="pump"][value="${b.id}"]`).check();
	await shot(page, 'change-pump-390');
	await card.getByTestId('operator-move-save').click();
	await expect(card).toContainText(`Moved from ${a.code}`);
	await card.getByTestId('operator-name').click();
	await card.getByLabel('Name').fill('Rajesh K');
	await card.getByTestId('operator-name-save').click();
	const renamed = page.getByTestId('operator-card').filter({ hasText: 'Rajesh K' });
	await expect(renamed).toBeVisible();
	await page.reload();
	await expect(renamed).toBeVisible();

	// The admin sees the same list, for every Area.
	const admin = await createAdmin();
	await page.context().clearCookies();
	await page.setViewportSize({ width: 1280, height: 900 });
	await signIn(page, admin.email);
	await page.goto(`/admin/operators?q=${b.code}`);
	await expect(page.getByTestId('operator-card')).toHaveCount(2);
	await shot(page, 'admin-1280');
	await renamed.getByTestId('operator-remove').click();
	await renamed.getByTestId('operator-remove-save').click();
	await expect(page.getByTestId('operator-card')).toHaveCount(1);

	// A monitor with no plants of its own is sent to Attendance.
	const { rows } = await db.query(
		`INSERT INTO plant_managers (name, email, password_hash, must_change_password, is_monitor)
		 SELECT 'Monitor', 'mon-' || email, password_hash, FALSE, TRUE FROM plant_managers WHERE id = $1
		 RETURNING email`,
		[manager.id]
	);
	const monitor = await login(rows[0].email);
	const response = await monitor.get('/plant-manager/operators', { maxRedirects: 0 });
	expect(response.status()).toBe(303);
	expect(response.headers().location).toContain('/plant-manager/attendance');
});
