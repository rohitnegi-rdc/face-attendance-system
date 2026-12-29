// Unit tests for the operator link's browser side ($lib/operatorLink): how the phone is offered the
// app, and when the sign-in photo may be the shift's operator photo.
// Run: npm run test:unit, or alone: npx tsx --test tests/unit/operatorLink.test.ts (no database).
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
	PHOTO_FRESH_MS,
	dataUrlToFile,
	freshSignInPhoto,
	installKind
} from '../../src/lib/operatorLink';

const ANDROID =
	'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

describe('installKind', () => {
	test('an app already installed shows no install step', () => {
		assert.equal(installKind(ANDROID, true), 'installed');
		assert.equal(installKind(IPHONE, true), 'installed');
	});
	test('an iPhone gets the Share steps, Android the menu until Chrome offers its button', () => {
		assert.equal(installKind(IPHONE, false), 'ios');
		assert.equal(installKind(ANDROID, false), 'menu');
	});
	test('Chrome or Edge on a computer gets the menu steps; other computer browsers nothing', () => {
		const windows =
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)';
		assert.equal(installKind(`${windows} Chrome/131.0 Safari/537.36`, false), 'menu');
		assert.equal(installKind(`${windows} Chrome/131.0 Safari/537.36 Edg/131.0`, false), 'menu');
		assert.equal(
			installKind('Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0', false),
			'none'
		);
	});
});

describe('freshSignInPhoto', () => {
	const now = 1_800_000_000_000;
	const stored = (at: number, url = 'data:image/jpeg;base64,AAAA') => JSON.stringify({ at, url });

	test('a photo from just now is used', () => {
		assert.equal(freshSignInPhoto(stored(now - 60_000), now), 'data:image/jpeg;base64,AAAA');
	});
	test('an old photo never goes with a shift', () => {
		assert.equal(freshSignInPhoto(stored(now - PHOTO_FRESH_MS - 1), now), null);
		assert.equal(freshSignInPhoto(stored(now + 60_000), now), null);
	});
	test('anything else stored is ignored', () => {
		assert.equal(freshSignInPhoto(null, now), null);
		assert.equal(freshSignInPhoto('not json', now), null);
		assert.equal(freshSignInPhoto(stored(now, 'https://example.com/a.jpg'), now), null);
	});
});

describe('dataUrlToFile', () => {
	test('turns the stored photo back into a file', async () => {
		const file = dataUrlToFile(`data:image/jpeg;base64,${Buffer.from('jpeg!').toString('base64')}`);
		assert.ok(file);
		assert.equal(file.type, 'image/jpeg');
		assert.equal(Buffer.from(await file.arrayBuffer()).toString(), 'jpeg!');
	});
	test('a broken value gives nothing', () => {
		assert.equal(dataUrlToFile('data:text/plain;base64,AAAA'), null);
		assert.equal(dataUrlToFile('nonsense'), null);
	});
});
