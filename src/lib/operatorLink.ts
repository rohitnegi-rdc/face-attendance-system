// The operator link's browser side (src/routes/operator), the parts that can be unit tested
// (tests/unit/operatorLink.test.ts).

// The waiting phone's request secret (operatorRequests.ts), kept until the request is decided.
export const REQUEST_STORAGE_KEY = 'operator-request';
// The sign-in photo, used as the shift's operator photo on the pump screen (src/routes/pump).
export const PHOTO_STORAGE_KEY = 'operator-signin-photo';
// The pump screen uses it only this soon after sign-in, so an old face never goes with a shift.
export const PHOTO_FRESH_MS = 10 * 60 * 1000;

// How this phone puts the app on its home screen. 'android': Chrome offered its install prompt (set
// when the browser fires beforeinstallprompt, on a phone or a computer). 'ios': Apple allows no
// button, the screen shows the Share steps. 'menu': an Android browser, or Chrome or Edge on a
// computer, that has not offered it: the browser menu does it. Other computer browsers cannot.
export type InstallKind = 'installed' | 'android' | 'ios' | 'menu' | 'none';

export function installKind(userAgent: string, standalone: boolean): InstallKind {
	if (standalone) return 'installed';
	if (/iPhone|iPad|iPod/i.test(userAgent)) return 'ios';
	if (/Android/i.test(userAgent)) return 'menu';
	if (/Chrome\/|Edg\//.test(userAgent)) return 'menu';
	return 'none';
}

// The stored sign-in photo, if it is still fresh enough for the shift's operator photo.
export function freshSignInPhoto(stored: string | null, now = Date.now()): string | null {
	if (!stored) return null;
	try {
		const { at, url } = JSON.parse(stored);
		if (typeof at !== 'number' || typeof url !== 'string' || !url.startsWith('data:image/'))
			return null;
		return now - at >= 0 && now - at <= PHOTO_FRESH_MS ? url : null;
	} catch {
		return null;
	}
}

// A phone camera photo can be several MB on a slow site network: send a smaller copy. Anything
// the browser cannot redraw goes as it is.
export async function preparePhoto(file: File, maxSide = 1600): Promise<File> {
	if (file.size <= 1_500_000 || typeof createImageBitmap !== 'function') return file;
	try {
		const bitmap = await createImageBitmap(file);
		const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bitmap.width * scale);
		canvas.height = Math.round(bitmap.height * scale);
		canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
		return blob ? new File([blob], 'operator.jpg', { type: 'image/jpeg' }) : file;
	} catch {
		return file;
	}
}

export function dataUrlToFile(url: string, name = 'operator.jpg'): File | null {
	const match = /^data:(image\/[a-z+.-]+);base64,(.+)$/i.exec(url);
	if (!match) return null;
	try {
		const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
		return new File([bytes], name, { type: match[1] });
	} catch {
		return null;
	}
}
