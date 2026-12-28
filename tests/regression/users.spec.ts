// USR: the admin Users page (src/lib/server/users.ts, migration 063). Every login, filtered by role,
// Area and "still the default password"; no password is ever shown. Sign in as opens the app as that
// login for testing, with a banner on every page, and Back to admin or Sign out returns.
import { test, expect, type Page } from '@playwright/test';
import bcrypt from 'bcryptjs';
import fs from 'node:fs';
import { createAdmin, createArea, createPlantManager, createPump, db, login } from './helpers';
import { noSidewaysScroll, signIn } from './regularisationHelpers';

const SHOTS = 'artifacts/users';
const DEFAULT = 'Test1234!';
const ACTION = { accept: 'application/json', 'x-sveltekit-action': 'true' };

// fullPage: false for the testing bar, which is pinned to the bottom of the phone screen.
async function shot(page: Page, name: string, fullPage = true) {
	fs.mkdirSync(SHOTS, { recursive: true });
	await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage });
}

async function onDefault(table: string, id: string) {
	await db.query(`UPDATE ${table} SET password_hash = $1 WHERE id = $2`, [
		await bcrypt.hash(DEFAULT, 4),
		id
	]);
}

test('USR-01 every login with its role and password state, filtered by role and default password (390)', async ({
	page
}) => {
	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const manager = await createPlantManager(plantId);
	await onDefault('pumps', pump.id);
	const admin = await createAdmin();

	await page.setViewportSize({ width: 390, height: 844 });
	await signIn(page, admin.email);
	await page.goto(`/admin/users?q=${pump.code}`);
	const card = page.getByTestId('user-card');
	await expect(card).toHaveCount(1);
	await expect(card).toContainText(pump.code);
	await expect(card).toContainText(pump.email);
	await expect(card).toContainText('Pump');
	await expect(card).toContainText('Default password');
	await expect(card).toContainText('Not yet');
	// Never a password, not even the default.
	await expect(page.locator('body')).not.toContainText(DEFAULT);
	await noSidewaysScroll(page);
	await shot(page, 'list-390');

	// The pump signs in: its last sign-in shows.
	await login(pump.email, DEFAULT);
	await page.reload();
	await expect(card).not.toContainText('Not yet');

	const q = encodeURIComponent(manager.email);
	await page.goto(`/admin/users?q=${q}&role=plant-manager`);
	await expect(page.getByTestId('user-card')).toHaveCount(1);
	await expect(page.getByTestId('user-card')).toContainText('Own password');
	await page.goto(`/admin/users?q=${q}&password=default`);
	await expect(page.getByTestId('user-card')).toHaveCount(0);
	await page.goto(`/admin/users?q=${q}&role=pump`);
	await expect(page.getByTestId('user-card')).toHaveCount(0);
});

test('USR-02 sign in as a pump: its screen with the banner, admin pages closed, Back to admin returns (390)', async ({
	page
}) => {
	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const admin = await createAdmin();

	await page.setViewportSize({ width: 390, height: 844 });
	await signIn(page, admin.email);
	await page.goto(`/admin/users?q=${pump.code}`);
	await page.getByTestId('user-sign-in-as').click();
	await page.waitForURL(/\/pump$/);
	await expect(page.getByTestId('acting-banner')).toContainText(pump.email);
	await expect(page.getByTestId('acting-banner')).toContainText('Pump');
	await noSidewaysScroll(page);
	// The pump's own header (Sign out, language) stays visible above everything.
	await expect(page.getByRole('button', { name: /Sign out|साइन आउट/ })).toBeVisible();
	await shot(page, 'pump-banner-390', false);

	// Testing as a pump is the pump: the admin pages are closed.
	const response = await page.request.get('/admin/users');
	expect(response.status()).toBe(403);

	// Audited; the pump's own last sign-in is untouched.
	const { rows } = await db.query(
		`SELECT admin_id, target_type FROM admin_audit_log WHERE action = 'sign_in_as' AND target_id = $1`,
		[pump.id]
	);
	expect(rows).toEqual([{ admin_id: admin.id, target_type: 'pump' }]);
	const { rows: seen } = await db.query('SELECT last_login_at FROM pumps WHERE id = $1', [pump.id]);
	expect(seen[0].last_login_at).toBeNull();

	await page.getByTestId('back-to-admin').click();
	await page.waitForURL(/\/admin\/users$/);
	await expect(page.getByTestId('acting-banner')).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();

	// As many times as needed.
	await page.goto(`/admin/users?q=${pump.code}`);
	await page.getByTestId('user-sign-in-as').click();
	await page.waitForURL(/\/pump$/);
	await expect(page.getByTestId('acting-banner')).toBeVisible();
});

test('USR-03 sign in as a plant manager; Sign out goes back to the admin', async ({ page }) => {
	const { plantId } = await createArea();
	const manager = await createPlantManager(plantId);
	const admin = await createAdmin();

	await page.setViewportSize({ width: 390, height: 844 });
	await signIn(page, admin.email);
	await page.goto(`/admin/users?q=${encodeURIComponent(manager.email)}`);
	await page.getByTestId('user-sign-in-as').click();
	await page.waitForURL(/\/plant-manager/);
	await expect(page.getByTestId('acting-banner')).toContainText(manager.email);
	await expect(page.getByTestId('acting-banner')).toContainText('Plant manager');
	await noSidewaysScroll(page);
	await shot(page, 'plant-manager-banner-390', false);

	await page.getByRole('button', { name: 'Sign out' }).click();
	await page.waitForURL(/\/admin\/users$/);
	await expect(page.getByTestId('acting-banner')).toHaveCount(0);
});

test('USR-04 only an admin can sign in as; never as an admin or a disabled login', async () => {
	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const other = await createAdmin();
	const disabled = await createPlantManager(plantId);
	await db.query('UPDATE plant_managers SET disabled_at = now() WHERE id = $1', [disabled.id]);
	const admin = await login((await createAdmin()).email);
	const send = (context: typeof admin, role: string, id: string) =>
		context.post('/admin/users?/signInAs', {
			form: { role, id },
			headers: ACTION,
			maxRedirects: 0
		});

	const asAdmin = await (await send(admin, 'admin', other.id)).json();
	expect(asAdmin.type).toBe('failure');
	expect(String(asAdmin.data)).toContain('Admins cannot sign in as another admin');
	const asDisabled = await (await send(admin, 'plant-manager', disabled.id)).json();
	expect(asDisabled.type).toBe('failure');
	expect(String(asDisabled.data)).toContain('disabled');

	// A pump cannot use the admin page at all.
	const asPump = await send(await login(pump.email), 'pump', pump.id);
	expect(asPump.status()).toBe(403);
	const { rows } = await db.query(
		`SELECT count(*)::int AS n FROM admin_audit_log WHERE action = 'sign_in_as' AND target_id = ANY($1)`,
		[[other.id, disabled.id, pump.id]]
	);
	expect(rows[0].n).toBe(0);
});

test('USR-05 testing as a pump never saves the browser as the pump phone', async ({ page }) => {
	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const admin = await createAdmin();

	await signIn(page, admin.email);
	await page.goto(`/admin/users?q=${pump.code}`);
	await page.getByTestId('user-sign-in-as').click();
	await page.waitForURL(/\/pump$/);
	const response = await page.request.post('/api/pump/push', {
		data: { endpoint: 'https://push.example/x', keys: { p256dh: 'k', auth: 'a' } }
	});
	expect(await response.json()).toEqual({ ok: true, saved: false });
	const { rows } = await db.query(
		'SELECT count(*)::int AS n FROM push_subscriptions WHERE pump_id = $1',
		[pump.id]
	);
	expect(rows[0].n).toBe(0);
	await expect(page.getByTestId('acting-banner')).toBeVisible();
});
