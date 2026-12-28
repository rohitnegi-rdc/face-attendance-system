// OSI: operator face sign-in (migration 064, src/lib/server/operatorSignIn.ts and
// operatorRequests.ts), steps 3 and 4 of "attendance straight from one link". One link for the
// whole company (/operator): a face that is clearly one registered operator opens their pump; the
// session follows them when the plant manager moves them; new faces ask to be registered.
import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import {
	BASE_URL,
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

test('OSI-05 a new face asks to join; the nearest plant manager chooses the pump and the phone opens it', async () => {
	const area = await areaWithLink();
	// Somewhere no other test plant is: only this plant is near the phone.
	const lat = 6 + Math.random();
	const lng = 93 + Math.random();
	await db.query('UPDATE plants SET latitude = $2, longitude = $3 WHERE id = $1', [
		area.plantId,
		lat,
		lng
	]);
	const pump = await createPump(area.plantId);
	const near = await login((await createPlantManager(area.plantId)).email);
	const elsewhere = await createArea();
	const far = await login((await createPlantManager(elsewhere.plantId)).email);

	const device = await phone();
	const face = who('NEW');
	expect((await signInByFace(device, [face])).body.result).toBe('unknown');
	const asked = await device.post('/api/operator/request', {
		multipart: {
			photo: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: await photo([face]) },
			name: 'Suresh Yadav',
			lat: String(lat + 0.01),
			lng: String(lng)
		}
	});
	const sent = await asked.json();
	expect(sent).toMatchObject({ result: 'sent', toAdmins: false });
	const status = async () =>
		(await device.post('/api/operator/request/status', { data: { secret: sent.secret } })).json();
	expect((await status()).result).toBe('waiting');

	const { rows } = await db.query(
		`SELECT id FROM operator_requests WHERE status = 'pending' AND name = 'Suresh Yadav'
		 ORDER BY created_at DESC LIMIT 1`
	);
	const requestId = rows[0].id as string;
	// Only the plant manager of the near plant sees it and can decide it.
	expect(await (await near.get('/plant-manager/operators/__data.json')).text()).toContain(
		requestId
	);
	expect(await (await far.get('/plant-manager/operators/__data.json')).text()).not.toContain(
		requestId
	);
	expect((await action(far, 'approveRequest', { request: requestId, pump: pump.id })).type).toBe(
		'failure'
	);

	const approved = await action(near, 'approveRequest', { request: requestId, pump: pump.id });
	expect(approved.type).toBe('success');
	expect(await status()).toMatchObject({ result: 'signed_in', pumpCode: pump.code });
	expect(await pumpOpened(device)).toBe(pump.code);
	// The secret opens nothing a second time, and the face now signs in by itself.
	expect((await status()).result).toBe('closed');
	expect((await signInByFace(await phone(), [face])).body.result).toBe('signed_in');
});

test('OSI-06 a turned-down request shows its reason; a phone with no location goes to admins only', async () => {
	const area = await areaWithLink();
	const manager = await login((await createPlantManager(area.plantId)).email);
	const device = await phone();
	const face = who('NEW');
	const sent = await (
		await device.post('/api/operator/request', {
			multipart: {
				photo: { name: 'me.jpg', mimeType: 'image/jpeg', buffer: await photo([face]) }
			}
		})
	).json();
	expect(sent).toMatchObject({ result: 'sent', toAdmins: true });
	const { rows } = await db.query(
		`SELECT id FROM operator_requests WHERE status = 'pending' ORDER BY created_at DESC LIMIT 1`
	);
	expect(await (await manager.get('/plant-manager/operators/__data.json')).text()).not.toContain(
		rows[0].id
	);
	await db.query(
		`UPDATE operator_requests SET status = 'rejected', reject_reason = 'Not our operator'
		 WHERE id = $1`,
		[rows[0].id]
	);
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
	await ask.getByTestId('operator-request-pump').selectOption(pump.id);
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
