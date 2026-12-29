// APP-01: the RDC truck logo is the browser tab icon, the sign-in mark and the pump header mark,
// and the manifest names the app with its icons (the reminders use them).
// APP-02: a phone that opens the pump screen in a browser tab sees "Put the app on your phone"
// (PumpInstall.svelte, back since 2026-12-28 at the user's request): the Share steps on an iPhone,
// the menu steps on Android and on Chrome or Edge on a computer until the browser offers its own
// button. Later hides it for the rest of that tab.
import { expect, test, type Browser } from '@playwright/test';
import { BASE_URL, PASSWORD, createArea, createPump } from './helpers';

const ANDROID =
	'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

async function pumpPhone(browser: Browser, userAgent: string) {
	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const context = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent });
	const page = await context.newPage();
	const signedIn = await page.request.post('/api/auth/login', {
		data: { email: pump.email, password: PASSWORD },
		headers: { origin: BASE_URL }
	});
	expect(signedIn.status()).toBe(200);
	return { context, page };
}

test('APP-01 manifest and icons make the pump screen installable', async ({ request }) => {
	const html = await (await request.get('/login')).text();
	expect(html).toMatch(/<link rel="manifest" href="[^"]*manifest\.webmanifest"/);
	expect(html).toMatch(/<link rel="apple-touch-icon" href="[^"]*icons\/apple-touch-icon\.png"/);

	const manifest = await (await request.get('/manifest.webmanifest')).json();
	expect(manifest).toMatchObject({
		name: 'RDC Pump Attendance',
		start_url: './pump',
		display: 'standalone'
	});
	const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
	expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']));
	expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === 'maskable')).toBe(
		true
	);
	// The browser tab shows the RDC truck, not the Svelte logo.
	expect(html).toMatch(
		/<link rel="icon" type="image\/png" sizes="32x32" href="[^"]*icons\/favicon-32\.png"/
	);
	expect(html).not.toContain('favicon.svg');
	for (const file of [
		...manifest.icons.map((icon: { src: string }) => icon.src),
		'icons/apple-touch-icon.png',
		'icons/badge-96.png',
		'icons/favicon-32.png',
		'icons/favicon-48.png',
		'icons/favicon-96.png',
		'icons/logo-wide.png'
	]) {
		const response = await request.get(`/${file}`);
		expect(response.status(), file).toBe(200);
		expect(response.headers()['content-type'], file).toBe('image/png');
	}
});

test('APP-01 the RDC logo on sign in and in the pump header, and Chrome on a computer gets the install steps too', async ({
	page
}, testInfo) => {
	await page.setViewportSize({ width: 390, height: 844 });
	// The sign-in page and the pump header carry the RDC truck.
	await page.goto('/login');
	await expect(page.locator('.rdc-logo')).toHaveJSProperty('naturalWidth', 240);
	await page.screenshot({ path: testInfo.outputPath('logo-sign-in-390.png') });

	const { plantId } = await createArea();
	const pump = await createPump(plantId);
	const signedIn = await page.request.post('/api/auth/login', {
		data: { email: pump.email, password: PASSWORD },
		headers: { origin: BASE_URL }
	});
	expect(signedIn.status()).toBe(200);

	await page.goto('/pump');
	await expect(page.locator('.pump-topbar .rdc-logo')).toHaveJSProperty('naturalWidth', 240);
	// Logo, Help, language and sign out all fit one phone-wide header.
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
	// Chrome on a computer: the browser menu installs it (Firefox and others: nothing).
	await expect(page.getByTestId('pump-install-menu')).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('pump-header-390.png') });
});

test('APP-02 a phone in a browser tab sees how to put the app on it; Later hides it for that tab', async ({
	browser
}, testInfo) => {
	const android = await pumpPhone(browser, ANDROID);
	await android.page.goto('/pump');
	const card = android.page.getByTestId('pump-install');
	await expect(card).toBeVisible();
	await expect(card.getByTestId('pump-install-menu')).toBeVisible();
	expect(
		await android.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
	).toBe(true);
	await android.page.screenshot({ path: testInfo.outputPath('install-android-390.png') });
	await card.getByTestId('pump-install-later').click();
	await expect(card).toHaveCount(0);
	await android.page.reload();
	await android.page.waitForLoadState('networkidle');
	await expect(android.page.getByTestId('pump-install')).toHaveCount(0);
	await android.context.close();

	const iphone = await pumpPhone(browser, IPHONE);
	await iphone.page.goto('/pump');
	await expect(iphone.page.getByTestId('pump-install-ios')).toBeVisible();
	await iphone.page.screenshot({ path: testInfo.outputPath('install-iphone-390.png') });
	await iphone.context.close();
});
