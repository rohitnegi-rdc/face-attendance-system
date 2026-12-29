<script lang="ts">
	// The front camera inside the page, for an operator's own photo (src/routes/operator). A phone's
	// camera picker (input capture="user") often opens the rear camera or asks Camera or Files
	// first; this opens the front camera at once. The preview is mirrored like a mirror; the photo
	// is not. No camera, or the camera refused: onfail, and the page falls back to the picker.
	import { onDestroy, onMount, tick } from 'svelte';
	import Camera from '@lucide/svelte/icons/camera';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import X from '@lucide/svelte/icons/x';
	import { t } from '$lib/pumpLang.svelte';

	let {
		onphoto,
		oncancel,
		onfail
	}: { onphoto: (file: File) => void; oncancel: () => void; onfail: () => void } = $props();

	let video = $state<HTMLVideoElement>();
	let ready = $state(false);
	let stream: MediaStream | null = null;

	onMount(async () => {
		if (!navigator.mediaDevices?.getUserMedia) return onfail();
		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 960 } },
				audio: false
			});
			await tick();
			if (!video) return;
			video.srcObject = stream;
			await video.play().catch(() => {});
			ready = Boolean(video.videoWidth);
			if (!ready) video.addEventListener('loadedmetadata', () => (ready = true), { once: true });
		} catch {
			stop();
			onfail();
		}
	});
	onDestroy(stop);

	function stop() {
		stream?.getTracks().forEach((track) => track.stop());
		stream = null;
	}

	async function shoot() {
		if (!video || !video.videoWidth) return;
		const canvas = document.createElement('canvas');
		canvas.width = video.videoWidth;
		canvas.height = video.videoHeight;
		canvas.getContext('2d')?.drawImage(video, 0, 0);
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
		stop();
		if (blob) onphoto(new File([blob], 'operator.jpg', { type: 'image/jpeg' }));
		else onfail();
	}

	function cancel() {
		stop();
		oncancel();
	}
</script>

<div
	class="selfie"
	role="dialog"
	aria-modal="true"
	aria-label={t('Take my photo')}
	data-testid="selfie-camera"
>
	<video bind:this={video} playsinline muted autoplay></video>
	<div class="guide" aria-hidden="true"></div>
	{#if !ready}
		<p class="opening">
			<LoaderCircle class="spin" size={40} aria-hidden="true" />{t('Opening the camera')}
		</p>
	{/if}
	<div class="controls">
		<button class="cancel" type="button" onclick={cancel} aria-label={t('Cancel')}>
			<X size={28} aria-hidden="true" />
		</button>
		<button
			class="shutter"
			type="button"
			onclick={shoot}
			disabled={!ready}
			aria-label={t('Take my photo')}
			data-testid="selfie-shutter"
		>
			<Camera size={36} aria-hidden="true" />
		</button>
		<span class="spacer"></span>
	</div>
</div>

<style>
	.selfie {
		position: fixed;
		inset: 0;
		z-index: 1000;
		display: grid;
		place-items: center;
		background: #000;
	}
	video {
		width: 100%;
		height: 100%;
		object-fit: cover;
		transform: scaleX(-1);
	}
	.guide {
		position: absolute;
		top: 42%;
		left: 50%;
		width: min(70vw, 18rem);
		aspect-ratio: 3 / 4;
		border: 4px solid rgb(255 255 255 / 0.85);
		border-radius: 50%;
		transform: translate(-50%, -50%);
		pointer-events: none;
	}
	.opening {
		position: absolute;
		display: grid;
		justify-items: center;
		gap: var(--space-2);
		color: #fff;
		font-size: var(--text-lg);
		font-weight: 600;
	}
	.controls {
		position: absolute;
		right: 0;
		bottom: max(var(--space-6), env(safe-area-inset-bottom));
		left: 0;
		display: flex;
		align-items: center;
		justify-content: space-around;
	}
	.shutter {
		display: grid;
		place-items: center;
		width: 5rem;
		height: 5rem;
		color: var(--ink-strong);
		background: #fff;
		border: 6px solid var(--brand-teal);
		border-radius: 50%;
		cursor: pointer;
	}
	.shutter:disabled {
		opacity: 0.5;
	}
	.cancel {
		display: grid;
		place-items: center;
		width: 3.5rem;
		height: 3.5rem;
		color: #fff;
		background: rgb(255 255 255 / 0.15);
		border: 0;
		border-radius: 50%;
		cursor: pointer;
	}
	.spacer {
		width: 3.5rem;
	}
</style>
