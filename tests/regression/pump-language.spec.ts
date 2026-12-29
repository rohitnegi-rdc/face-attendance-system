// UI-08: the pump screen is in English by default (since 2026-12-29); one toggle switches to Hindi
// and the choice stays after a reload. An Area ticked for Hindi at /admin/settings opens in Hindi.
// The operator link opens in English too. The first step is the operator photo.
import { test, expect } from '@playwright/test';
import { BASE_URL, PASSWORD, createArea, createPump, db, openPumpScreen } from './helpers';

test('UI-08 pump screen starts in English, the toggle switches to Hindi and is remembered', async ({
	page
}) => {
	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const response = await page.request.post('/api/auth/login', {
		data: { email: pump.email, password: PASSWORD },
		headers: { origin: BASE_URL }
	});
	expect(response.status()).toBe(200);

	await openPumpScreen(page);
	const toggle = page.getByTestId('lang-toggle');
	await expect(toggle).toHaveAttribute('aria-checked', 'false');
	await expect(page.getByText('Shift details')).toBeVisible();
	await expect(
		page.getByRole('button', { name: 'Take Pump Operator photo', exact: true })
	).toBeVisible();
	// The operator photo comes first; the group photo step opens only after it.
	await expect(page.getByTestId('group-photo')).toHaveCount(0);

	await toggle.click();
	await expect(toggle).toHaveAttribute('aria-checked', 'true');
	await expect(page.getByText('शिफ्ट की जानकारी')).toBeVisible();
	await expect(
		page.getByRole('button', { name: 'पंप ऑपरेटर फोटो लें', exact: true })
	).toBeVisible();

	await page.reload();
	await expect(page.getByText('शिफ्ट की जानकारी')).toBeVisible();
	await expect(page.getByTestId('lang-toggle')).toHaveAttribute('aria-checked', 'true');
});

test('UI-08 an Area ticked for Hindi opens in Hindi; the operator link opens in English', async ({
	page
}) => {
	const { areaId, plantId } = await createArea();
	await db.query('UPDATE areas SET pump_english = false WHERE id = $1', [areaId]);
	const pump = await createPump(plantId);
	await page.request.post('/api/auth/login', {
		data: { email: pump.email, password: PASSWORD },
		headers: { origin: BASE_URL }
	});
	await openPumpScreen(page);
	await expect(page.getByTestId('lang-toggle')).toHaveAttribute('aria-checked', 'true');
	await expect(page.getByText('शिफ्ट की जानकारी')).toBeVisible();

	// A new Area opens in English (the column default).
	const { rows } = await db.query('SELECT pump_english FROM areas WHERE id = $1', [
		(await createArea()).areaId
	]);
	expect(rows[0].pump_english).toBe(true);

	const phone = await page.context().browser()!.newContext();
	const link = await phone.newPage();
	await link.goto('/operator');
	await expect(link.getByTestId('lang-toggle')).toHaveAttribute('aria-checked', 'false');
	await expect(link.getByTestId('operator-take-photo')).toContainText('Take my photo');
	await phone.close();
});
