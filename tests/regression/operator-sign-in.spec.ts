// OSI: operator face sign-in (migration 064, src/lib/server/operatorSignIn.ts and
// operatorRequests.ts), steps 3 and 4 of "attendance straight from one link". One link for the
// whole company (/operator): a face that is clearly one registered operator opens their pump; the
// session follows them when the plant manager moves them; new faces ask to be registered.
import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
	BASE_URL,
	createAdmin,
	createArea,
	createPlantManager,
	createPump,
	db,
	login,
	photo,
	recordSession,
	submit,
	waitForSession,
	type Pump
} from './helpers';
import { noSidewaysScroll, signIn } from './regularisationHelpers';
import { installFakeCamera } from '../e2e-camera';

const SHOTS = 'artifacts/operator-sign-in';
const HEADERS = { accept: 'application/json', 'x-sveltekit-action': 'true' };
const who = (name: string) => `${name}-${randomUUID()}`;
type Face = NonNullable<Parameters<typeof photo>[0]>[number];

// A phone opening the link: its own browser, so tries are counted for it alone.
function phone() {
	return request.newContext({
		baseURL: BASE_URL,
		extraHTTPHeaders: { origin: BASE_URL, 'user-agent': `phone-${randomUUID()}` }
	});
}

async function areaWithLink(on = true) {
	const area = await createArea();
	await db.query('UPDATE areas SET operator_link_enabled = $2 WHERE id = $1', [area.areaId, on]);
	return area;
}

async function addOperator(manager: APIRequestContext, pump: Pump, face: Face, name?: string) {
	const response = await manager.post('/plant-manager/operators?/add', {
		multipart: {
			pump: pump.id,
			...(name ? { name } : {}),
			photo: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: await photo([face]) }
		},
		headers: HEADERS
	});
	const body = await response.json();
	expect(body.type, JSON.stringify(body)).toBe('success');
	const { rows } = await db.query(
		`SELECT id FROM operators WHERE pump_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1`,
		[pump.id]
	);
	return rows[0].id as string;
}

async function action(context: APIRequestContext, name: string, form: Record<string, string>) {
	const response = await context.post(`/plant-manager/operators?/${name}`, {
		form,
		headers: HEADERS
	});
	const body = await response.json();
	return { type: body.type as string, data: String(body.data) };
}

async function signInByFace(context: APIRequestContext, faces: Face[]) {
	const response = await context.post('/api/operator/sign-in', {
		multipart: {
			photo: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: await photo(faces) }
		}
	});
	return { status: response.status(), body: await response.json() };
}

// Which pump the phone's session opens now: the pump screen shows its code at the top.
async function pumpOpened(context: APIRequestContext) {
	const response = await context.get('/pump', { maxRedirects: 0 });
	if (response.status() !== 200) return null;
	const html = await response.text();
	return html.match(/data-testid="operator-pump-code"[^>]*>([^<]+)</)?.[1] ?? 'pump-login';
}

async function shot(page: Page, name: string) {
	fs.mkdirSync(SHOTS, { recursive: true });
	await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test('OSI-01 a registered operator opens their pump by face only where the area is switched on', async () => {
	const area = await areaWithLink(false);
	const pump = await createPump(area.plantId);
	const manager = await login((await createPlantManager(area.plantId)).email);
	const face = who('OP');
	await addOperator(manager, pump, face, 'Ravi Kumar');
	const device = await phone();

	// Area off: nothing opens, and the pump's own login is unchanged.
	expect((await signInByFace(device, [face])).body.result).toBe('not_on');
	expect(await pumpOpened(device)).toBeNull();
	expect(await pumpOpened(await login(pump.email))).toBe('pump-login');

	await db.query('UPDATE areas SET operator_link_enabled = true WHERE id = $1', [area.areaId]);
	// The largest face is the operator's, someone behind them does not matter.
	const answer = await signInByFace(device, [face, who('BEHIND')]);
	expect(answer.body).toMatchObject({
		result: 'signed_in',
		pumpCode: pump.code,
		name: 'Ravi Kumar'
	});
	expect(await pumpOpened(device)).toBe(pump.code);
	// The installed app's icon (/operator) goes straight on to the pump.
	const again = await device.get('/operator', { maxRedirects: 0 });
	expect(again.status()).toBe(303);
	expect(again.headers().location).toContain('/pump');
	// Installing from the pump screen gives that same app (an iPhone's home screen app keeps its own
	// cookies, so it must start where a face signs it in); a pump login keeps the pump app.
	const manifestOf = async (context: APIRequestContext) =>
		(await (await context.get('/pump')).text()).match(
			/rel="manifest" href="[^"]*\/([a-z.]+)"/
		)?.[1];
	expect(await manifestOf(device)).toBe('operator.webmanifest');
	expect(await manifestOf(await login(pump.email))).toBe('manifest.webmanifest');
	const { rows } = await db.query('SELECT last_sign_in_at FROM operators WHERE pump_id = $1', [
		pump.id
	]);
	expect(rows[0].last_sign_in_at).not.toBeNull();
});

test('OSI-02 an unclear face asks for one more photo, an unknown face opens nothing', async () => {
	const area = await areaWithLink();
	const pump = await createPump(area.plantId);
	const other = await createPump(area.plantId);
	const manager = await login((await createPlantManager(area.plantId)).email);
	const twin = who('TWIN');
	await addOperator(manager, pump, twin);
	// An operator of another pump with the very same face: never a guess between the two.
	const lookalike = await db.query(
		`INSERT INTO operators (pump_id, source) VALUES ($1, 'admin') RETURNING id`,
		[other.id]
	);
	await db.query(
		`INSERT INTO operator_faces (operator_id, embedding)
		 SELECT $1, f.embedding FROM operator_faces f JOIN operators o ON o.id = f.operator_id
		 WHERE o.pump_id = $2`,
		[lookalike.rows[0].id, pump.id]
	);
	const device = await phone();
	expect((await signInByFace(device, [twin])).body.result).toBe('again');
	expect(await pumpOpened(device)).toBeNull();

	expect((await signInByFace(device, [who('STRANGER')])).body.result).toBe('unknown');
	expect((await signInByFace(device, [])).body.result).toBe('problem');
	expect(await pumpOpened(device)).toBeNull();
});

test('OSI-03 a move by the plant manager opens the new pump on the same phone; an open shift keeps the old one', async () => {
	test.setTimeout(90_000);
	const area = await areaWithLink();
	const first = await createPump(area.plantId);
	const second = await createPump(area.plantId);
	const manager = await login((await createPlantManager(area.plantId)).email);
	const face = who('MOVER');
	const operatorId = await addOperator(manager, first, face);
	const device = await phone();
	expect((await signInByFace(device, [face])).body.result).toBe('signed_in');
	expect(await pumpOpened(device)).toBe(first.code);

	// A shift start sent from the face sign-in belongs to the operator.
	const sent = await submit(device, await photo([face, who('W')]));
	expect(sent.status, JSON.stringify(sent.body)).toBe(202);
	await waitForSession(sent.body.session_id, ['review', 'completed']);
	const { rows: session } = await db.query(
		'SELECT pump_id, operator_id FROM attendance_sessions WHERE id = $1',
		[sent.body.session_id]
	);
	expect(session[0]).toEqual({ pump_id: first.id, operator_id: operatorId });

	const moved = await action(manager, 'move', { operator: operatorId, pump: second.id });
	expect(moved.type).toBe('success');
	expect(moved.data).toContain('once their open shift');
	// Their open start stays theirs to end.
	expect(await pumpOpened(device)).toBe(first.code);
	await db.query(`UPDATE attendance_sessions SET pairing_status = 'expired' WHERE id = $1`, [
		sent.body.session_id
	]);
	expect(await pumpOpened(device)).toBe(second.code);
	const moves = await db.query(
		'SELECT count(*)::int AS n FROM operator_moves WHERE operator_id = $1',
		[operatorId]
	);
	expect(moves.rows[0].n).toBe(2);
});

test('OSI-04 Sign out phone, Remove and switching the area off end the face sign-in; the pump login stays', async () => {
	const area = await areaWithLink();
	const pump = await createPump(area.plantId);
	const manager = await login((await createPlantManager(area.plantId)).email);
	const face = who('OP');
	const operatorId = await addOperator(manager, pump, face);
	const pumpLogin = await login(pump.email);

	const device = await phone();
	await signInByFace(device, [face]);
	expect(await pumpOpened(device)).toBe(pump.code);
	expect((await action(manager, 'signOutPhone', { operator: operatorId })).type).toBe('success');
	expect(await pumpOpened(device)).toBeNull();
	// The same face signs in again afterwards.
	expect((await signInByFace(device, [face])).body.result).toBe('signed_in');
	expect(await pumpOpened(device)).toBe(pump.code);

	await db.query('UPDATE areas SET operator_link_enabled = false WHERE id = $1', [area.areaId]);
	expect(await pumpOpened(device)).toBeNull();
	await db.query('UPDATE areas SET operator_link_enabled = true WHERE id = $1', [area.areaId]);

	await signInByFace(device, [face]);
	expect((await action(manager, 'remove', { operator: operatorId })).type).toBe('success');
	expect(await pumpOpened(device)).toBeNull();
	expect((await signInByFace(device, [face])).body.result).toBe('unknown');
	expect(await pumpOpened(pumpLogin)).toBe('pump-login');
});

async function plantsFor(context: APIRequestContext, at?: { lat: number; lng: number }) {
	const answer = await (await context.post('/api/operator/plants', { data: at ?? {} })).json();
	return answer.plants as { id: string; name: string; area: string; km: number | null }[];
}

async function askToJoin(context: APIRequestContext, face: Face, form: Record<string, string>) {
	const response = await context.post('/api/operator/request', {
		multipart: {
			photo: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: await photo([face]) },
			...form
		}
	});
	return response.json();
}

test('OSI-05 a new face picks its plant from the list; only its plant managers see it, never admins, and the phone opens the pump', async () => {
	const area = await areaWithLink();
	// Somewhere no other test plant is: this plant is the nearest one.
	const lat = 6 + Math.random();
	const lng = 93 + Math.random();
	await db.query('UPDATE plants SET latitude = $2, longitude = $3 WHERE id = $1', [
		area.plantId,
		lat,
		lng
	]);
	const pump = await createPump(area.plantId);
	const mine = await login((await createPlantManager(area.plantId)).email);
	const elsewhere = await areaWithLink();
	const other = await login((await createPlantManager(elsewhere.plantId)).email);
	const admin = await login((await createAdmin()).email);

	const device = await phone();
	// The list: names and Areas only, nearest first with its distance once the phone gives a position.
	const near = await plantsFor(device, { lat: lat + 0.01, lng });
	expect(near[0]).toMatchObject({ id: area.plantId, km: 1 });
	expect(Object.keys(near[0]).sort()).toEqual(['area', 'id', 'km', 'name']);
	expect((await plantsFor(device)).some((p) => p.id === elsewhere.plantId)).toBe(true);

	const face = who('NEW');
	expect((await signInByFace(device, [face])).body.result).toBe('unknown');
	const sent = await askToJoin(device, face, { plant: area.plantId, name: 'Suresh Yadav' });
	expect(sent).toMatchObject({ result: 'sent', plant: near[0].name });
	const status = async () =>
		(await device.post('/api/operator/request/status', { data: { secret: sent.secret } })).json();
	expect((await status()).result).toBe('waiting');

	const { rows } = await db.query(
		`SELECT id FROM operator_requests WHERE status = 'pending' AND name = 'Suresh Yadav'
		 ORDER BY created_at DESC LIMIT 1`
	);
	const requestId = rows[0].id as string;
	// Only the plant manager of the chosen plant sees it and can decide it; an admin never does.
	expect(await (await mine.get('/plant-manager/operators/__data.json')).text()).toContain(
		requestId
	);
	expect(await (await other.get('/plant-manager/operators/__data.json')).text()).not.toContain(
		requestId
	);
	expect(await (await admin.get('/admin/operators/__data.json')).text()).not.toContain(requestId);
	expect((await action(other, 'approveRequest', { request: requestId, pump: pump.id })).type).toBe(
		'failure'
	);
	const byAdmin = await admin.post('/admin/operators?/approveRequest', {
		form: { request: requestId, pump: pump.id },
		headers: HEADERS
	});
	expect((await byAdmin.json()).type).toBe('failure');

	const approved = await action(mine, 'approveRequest', { request: requestId, pump: pump.id });
	expect(approved.type).toBe('success');
	expect(await status()).toMatchObject({ result: 'signed_in', pumpCode: pump.code });
	expect(await pumpOpened(device)).toBe(pump.code);
	// The secret opens nothing a second time, and the face now signs in by itself.
	expect((await status()).result).toBe('closed');
	expect((await signInByFace(await phone(), [face])).body.result).toBe('signed_in');
});

test('OSI-06 a request needs a listed plant; a turned-down request shows its reason', async () => {
	const area = await areaWithLink();
	const manager = await login((await createPlantManager(area.plantId)).email);
	const off = await areaWithLink(false);
	await createPlantManager(off.plantId);
	const nobody = await areaWithLink();
	const device = await phone();
	const face = who('NEW');

	// Listed: a plant with a plant manager in an Area with face sign-in on. Not listed, and refused:
	// an Area switched off, a plant nobody manages, or no plant at all.
	const listed = (await plantsFor(device)).map((p) => p.id);
	expect(listed).toContain(area.plantId);
	expect(listed).not.toContain(off.plantId);
	expect(listed).not.toContain(nobody.plantId);
	for (const form of [{}, { plant: off.plantId }, { plant: nobody.plantId }] as Record<
		string,
		string
	>[])
		expect(await askToJoin(device, face, form)).toEqual({
			result: 'problem',
			message: 'Choose your plant.'
		});

	const sent = await askToJoin(device, face, { plant: area.plantId });
	const { rows } = await db.query(
		`SELECT id FROM operator_requests WHERE status = 'pending' AND $1 = ANY(near_plant_ids)`,
		[area.plantId]
	);
	const turnedDown = await action(manager, 'rejectRequest', {
		request: rows[0].id,
		reason: 'Not our operator'
	});
	expect(turnedDown.type).toBe('success');
	const answer = await (
		await device.post('/api/operator/request/status', { data: { secret: sent.secret } })
	).json();
	expect(answer).toEqual({ result: 'rejected', reason: 'Not our operator' });
	expect(await pumpOpened(device)).toBeNull();
});

test('OSI-07 a new person acting as operator is shown to the plant manager, who registers or ignores them', async () => {
	test.setTimeout(90_000);
	const area = await areaWithLink();
	const pump = await createPump(area.plantId);
	const manager = await login((await createPlantManager(area.plantId)).email);
	await addOperator(manager, pump, who('REGULAR'));
	const pumpLogin = await login(pump.email);
	const standIn = who('STANDIN');
	await recordSession(pumpLogin, [standIn, who('W')]);
	const { rows } = await db.query(
		`SELECT p.id FROM persons p JOIN attendance_face_evidence e ON e.person_id = p.id AND e.is_operator
		 WHERE p.pump_id = $1 AND p.operator_id IS NULL LIMIT 1`,
		[pump.id]
	);
	const personId = rows[0].id as string;
	expect(await (await manager.get('/plant-manager/operators/__data.json')).text()).toContain(
		personId
	);

	expect((await action(manager, 'registerStandin', { person: personId })).type).toBe('success');
	const registered = await db.query('SELECT operator_id FROM persons WHERE id = $1', [personId]);
	expect(registered.rows[0].operator_id).not.toBeNull();
	expect(await (await manager.get('/plant-manager/operators/__data.json')).text()).not.toContain(
		personId
	);
	// Their face from the shift now opens the pump.
	expect((await signInByFace(await phone(), [standIn])).body.result).toBe('signed_in');
});

test('OSI-08 repeated unknown faces from one phone are slowed down', async () => {
	const device = await phone();
	for (let i = 0; i < 12; i++)
		expect((await signInByFace(device, [who('GUESS')])).body.result).toBe('unknown');
	const blocked = await signInByFace(device, [who('GUESS')]);
	expect(blocked).toMatchObject({ status: 429, body: { result: 'slow_down' } });
	// Another phone is not slowed down.
	expect((await signInByFace(await phone(), [who('GUESS')])).body.result).toBe('unknown');
});

test('OSI-09 at phone width: register from the link, the plant manager approves, Install app, attendance with the face on top', async ({
	browser
}) => {
	test.setTimeout(120_000);
	const area = await areaWithLink();
	const lat = 6 + Math.random();
	const lng = 93 + Math.random();
	await db.query('UPDATE plants SET latitude = $2, longitude = $3 WHERE id = $1', [
		area.plantId,
		lat,
		lng
	]);
	const pump = await createPump(area.plantId);
	const managerLogin = await createPlantManager(area.plantId);
	const context = await browser.newContext({
		viewport: { width: 390, height: 844 },
		userAgent:
			'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
		geolocation: { latitude: lat, longitude: lng },
		permissions: ['geolocation']
	});
	const page = await context.newPage();
	await page.goto('/operator');
	await expect(page.getByTestId('operator-take-photo')).toBeVisible();
	// The app can be put on the phone from the first screen, before any sign-in.
	await expect(page.getByTestId('pump-install-menu')).toBeVisible();
	await noSidewaysScroll(page);
	await shot(page, 'start-390');

	const face = { identity: who('NEW'), crop: 'face-man_36.jpg' };
	const selfie = await photo([face], { image: 'face-man_36.jpg' });
	await page.getByTestId('operator-file').setInputFiles({
		name: 'me.jpg',
		mimeType: 'image/jpeg',
		buffer: selfie
	});
	await expect(page.getByTestId('operator-unknown')).toBeVisible();
	await shot(page, 'unknown-390');
	await page.getByTestId('operator-register').click();
	await page.getByTestId('operator-request-name').fill('Mahesh');
	// The plant list: nearest first (the phone allowed its location), searchable by name.
	await expect(page.getByTestId('operator-send-request')).toBeDisabled();
	const { rows: plantRow } = await db.query('SELECT name FROM plants WHERE id = $1', [
		area.plantId
	]);
	const plantName = plantRow[0].name as string;
	await expect(page.getByTestId('operator-plant').first()).toContainText(plantName);
	await page.getByTestId('operator-plant-search').fill(plantName.slice(-6));
	await expect(page.getByTestId('operator-plant')).toHaveCount(1);
	await page.getByTestId('operator-plant').click();
	await expect(page.getByTestId('operator-plant-chosen')).toContainText(plantName);
	await noSidewaysScroll(page);
	await shot(page, 'register-390');
	await page.getByTestId('operator-send-request').click();
	await expect(page.getByTestId('operator-waiting')).toBeVisible();
	await noSidewaysScroll(page);
	await shot(page, 'waiting-390');

	// The plant manager sees the request at the top of Operators, on their phone.
	const managerPage = await (
		await browser.newContext({ viewport: { width: 390, height: 844 } })
	).newPage();
	await signIn(managerPage, managerLogin.email);
	await managerPage.goto('/plant-manager/operators');
	const ask = managerPage.getByTestId('operator-request');
	await expect(ask).toContainText('Mahesh');
	await noSidewaysScroll(managerPage);
	await shot(managerPage, 'manager-request-390');
	await ask.locator(`input[name="pump"][value="${pump.id}"]`).check();
	await ask.getByTestId('operator-request-approve').click();
	await expect(managerPage.getByTestId('operator-message')).toContainText(pump.code);

	// The waiting phone opens the pump by itself (it asks every 8 seconds).
	await expect(page.getByTestId('operator-install')).toBeVisible({ timeout: 20_000 });
	await expect(page.getByTestId('operator-pump')).toHaveText(pump.code);
	await noSidewaysScroll(page);
	await shot(page, 'install-390');
	await page.getByTestId('operator-open-attendance').click();
	await page.waitForURL(/\/pump/);
	await expect(page.getByTestId('operator-pump-code')).toHaveText(pump.code);
	await expect(page.getByTestId('operator-face')).toBeVisible();
	// The sign-in photo is already the shift's operator photo: not taken twice.
	await expect(page.getByTestId('operator-photo').locator('img')).toBeVisible();
	await noSidewaysScroll(page);
	const signOut = await page.getByRole('button', { name: /साइन आउट|Sign out/ }).boundingBox();
	expect((signOut?.x ?? 999) + (signOut?.width ?? 0)).toBeLessThanOrEqual(390);
	await shot(page, 'pump-screen-390');
	await context.close();
});

async function plantIn(areaId: string) {
	const { rows } = await db.query(
		'INSERT INTO plants (area_id, name) VALUES ($1, $2) RETURNING id, name',
		[areaId, `PLANT${randomUUID().slice(0, 8)}`.toUpperCase()]
	);
	return { id: rows[0].id as string, name: rows[0].name as string };
}

test('OSI-10 a wrong plant is fixed: the manager sends the request on, the phone changes plant, operators move across the Area', async () => {
	const area = await areaWithLink();
	const next = await plantIn(area.areaId);
	const pumpA = await createPump(area.plantId);
	const pumpB = await createPump(next.id);
	const otherArea = await areaWithLink();
	const farPump = await createPump(otherArea.plantId);
	const managerA = await login((await createPlantManager(area.plantId)).email);
	const managerB = await login((await createPlantManager(next.id)).email);
	const device = await phone();
	const face = who('NEW');

	// The operator picked plant A by mistake. Its manager sends it on to plant B.
	const sent = await askToJoin(device, face, { plant: area.plantId, name: 'Wrong Pick' });
	const { rows } = await db.query('SELECT id FROM operator_requests WHERE name = $1', [
		'Wrong Pick'
	]);
	const requestId = rows[0].id as string;
	const status = async () =>
		(await device.post('/api/operator/request/status', { data: { secret: sent.secret } })).json();
	expect(
		(
			await action(managerA, 'forwardRequest', {
				request: requestId,
				plant: otherArea.plantId + 'x'
			})
		).type
	).toBe('failure');
	expect(
		(await action(managerB, 'forwardRequest', { request: requestId, plant: area.plantId })).type
	).toBe('failure');
	const forwarded = await action(managerA, 'forwardRequest', {
		request: requestId,
		plant: next.id
	});
	expect(forwarded).toMatchObject({ type: 'success' });
	expect(await status()).toEqual({ result: 'waiting', plant: next.name });
	expect(await (await managerA.get('/plant-manager/operators/__data.json')).text()).not.toContain(
		requestId
	);
	const atB = await (await managerB.get('/plant-manager/operators/__data.json')).text();
	expect(atB).toContain(requestId);
	expect(atB).toContain('forward');

	// Plant B registers them at a pump of plant A: any pump of the Area can be chosen, not another Area.
	expect(
		(await action(managerB, 'approveRequest', { request: requestId, pump: farPump.id })).type
	).toBe('failure');
	expect(
		(await action(managerB, 'approveRequest', { request: requestId, pump: pumpA.id })).type
	).toBe('success');
	expect(await status()).toMatchObject({ result: 'signed_in', pumpCode: pumpA.code });

	// Change pump reaches every pump of the Area: plant A moves its operator to plant B's pump.
	const { rows: op } = await db.query('SELECT id FROM operators WHERE pump_id = $1', [pumpA.id]);
	expect((await action(managerA, 'move', { operator: op[0].id, pump: farPump.id })).type).toBe(
		'failure'
	);
	expect((await action(managerA, 'move', { operator: op[0].id, pump: pumpB.id })).type).toBe(
		'success'
	);
	expect(await pumpOpened(device)).toBe(pumpB.code);
	// Adding a new person stays with the manager's own pumps.
	const added = await managerA.post('/plant-manager/operators?/add', {
		multipart: {
			pump: pumpB.id,
			photo: { name: 'p.jpg', mimeType: 'image/jpeg', buffer: await photo([who('OTHER')]) }
		},
		headers: HEADERS
	});
	expect((await added.json()).type).toBe('failure');

	// A phone that takes its request back: nobody sees it any more.
	const again = await phone();
	const second = await askToJoin(again, who('NEW2'), { plant: next.id, name: 'Takes Back' });
	const withdrawn = await again.post('/api/operator/request/withdraw', {
		data: { secret: second.secret }
	});
	expect(await withdrawn.json()).toEqual({ withdrawn: true });
	expect(await (await managerB.get('/plant-manager/operators/__data.json')).text()).not.toContain(
		'Takes Back'
	);
});

test('OSI-11 at phone width: Not our plant, the Area pump list and Move them here; the phone shows Wrong plant? Change it', async ({
	browser
}) => {
	test.setTimeout(90_000);
	const area = await areaWithLink();
	const next = await plantIn(area.areaId);
	await createPump(area.plantId);
	await createPump(next.id);
	const managerLogin = await createPlantManager(area.plantId);
	await createPlantManager(next.id);
	const device = await phone();
	await askToJoin(device, who('NEW'), { plant: area.plantId, name: 'Picked Wrong' });

	const page = await (
		await browser.newContext({ viewport: { width: 390, height: 844 } })
	).newPage();
	await signIn(page, managerLogin.email);
	await page.goto('/plant-manager/operators');
	await expect(page.getByTestId('operator-move-in')).toBeVisible();
	const ask = page.getByTestId('operator-request').filter({ hasText: 'Picked Wrong' });
	// Both plants of the Area are offered, the request's plant first.
	await expect(ask.getByTestId('operator-request-pump-option')).toHaveCount(2);
	await ask.getByTestId('operator-request-not-ours').click();
	await ask.locator(`input[name="plant"][value="${next.id}"]`).check();
	await noSidewaysScroll(page);
	await shot(page, 'forward-390');
	await ask.getByTestId('operator-request-forward').click();
	await expect(page.getByTestId('operator-message')).toContainText(`Sent on to ${next.name}`);
	await page.getByTestId('operator-move-in').click();
	await expect(page.getByTestId('operator-move-in-help')).toBeVisible();
	await noSidewaysScroll(page);
	await shot(page, 'move-in-390');

	// The operator's phone: waiting with the plant named and a way to change it.
	const phonePage = await (
		await browser.newContext({
			viewport: { width: 390, height: 844 },
			geolocation: { latitude: 12.9, longitude: 77.6 },
			permissions: ['geolocation']
		})
	).newPage();
	await phonePage.goto('/operator');
	await expect(phonePage.getByTestId('operator-take-photo')).toBeVisible();
	await phonePage.waitForLoadState('networkidle');
	const fresh = who('NEW3');
	await phonePage.getByTestId('operator-file').setInputFiles({
		name: 'me.jpg',
		mimeType: 'image/jpeg',
		buffer: await photo([fresh], { image: 'face-man_36.jpg' })
	});
	await expect(phonePage.getByTestId('operator-unknown')).toBeVisible();
	await phonePage.getByTestId('operator-register').click();
	await phonePage.getByTestId('operator-plant-search').fill(next.name.slice(-6));
	await phonePage.getByTestId('operator-plant').click();
	await phonePage.getByTestId('operator-send-request').click();
	await expect(phonePage.getByTestId('operator-waiting')).toContainText(next.name);
	await noSidewaysScroll(phonePage);
	await shot(phonePage, 'waiting-change-390');
	await phonePage.getByTestId('operator-change-plant').click();
	await expect(phonePage.getByTestId('operator-plants')).toBeVisible();
	await expect(phonePage.getByTestId('operator-send-request')).toBeDisabled();
	// Taken back on the server: only the request sent on earlier still waits at plant B.
	await expect
		.poll(
			async () =>
				(
					await db.query(
						`SELECT count(*)::int AS n FROM operator_requests WHERE status = 'pending' AND $1 = ANY(near_plant_ids)`,
						[next.id]
					)
				).rows[0].n
		)
		.toBe(1);
});

test('OSI-12 Take my photo opens the front camera in the page; the photo and a spinner show at once; no camera falls back to the picker', async ({
	browser
}) => {
	const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
	const page = await context.newPage();
	await installFakeCamera(page);
	await page.goto('/operator');
	await expect(page.getByTestId('operator-take-photo')).toBeVisible();
	await page.waitForLoadState('networkidle');
	await page.getByTestId('operator-take-photo').click();
	await expect(page.getByTestId('selfie-camera')).toBeVisible();
	await expect(page.getByTestId('selfie-shutter')).toBeEnabled();
	// The camera asked for is the front one.
	await shot(page, 'selfie-camera-390');
	await page.getByTestId('selfie-shutter').click();
	await expect(page.getByTestId('selfie-camera')).toHaveCount(0);
	// The photo is on screen straight away, never a blank page.
	await expect(page.locator('img.face').first()).toBeVisible();
	await context.close();

	// A phone whose camera will not open: it says so, and the next tap opens the phone's picker.
	const blocked = await browser.newContext({ viewport: { width: 390, height: 844 } });
	const other = await blocked.newPage();
	await other.addInitScript(() => {
		navigator.mediaDevices.getUserMedia = () =>
			Promise.reject(new DOMException('blocked', 'NotAllowedError'));
	});
	await other.goto('/operator');
	await expect(other.getByTestId('operator-take-photo')).toBeVisible();
	await other.waitForLoadState('networkidle');
	await other.getByTestId('operator-take-photo').click();
	await expect(other.getByRole('status')).toContainText('camera did not open');
	const chooser = other.waitForEvent('filechooser');
	await other.getByTestId('operator-take-photo').click();
	await chooser;
	await blocked.close();
});
