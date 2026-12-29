<script lang="ts">
	// The operator link (src/lib/server/operatorSignIn.ts): take your photo and your pump opens. Hindi
	// first, pictures over text, one big button per step. A face the link does not know can ask
	// to be registered (operatorRequests.ts) and waits here until a plant manager answers.
	import { onDestroy, onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import Camera from '@lucide/svelte/icons/camera';
	import Check from '@lucide/svelte/icons/check';
	import Clock from '@lucide/svelte/icons/clock';
	import Download from '@lucide/svelte/icons/download';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import Share from '@lucide/svelte/icons/share';
	import SquarePlus from '@lucide/svelte/icons/square-plus';
	import Sun from '@lucide/svelte/icons/sun';
	import UserPlus from '@lucide/svelte/icons/user-plus';
	import UserRound from '@lucide/svelte/icons/user-round';
	import X from '@lucide/svelte/icons/x';
	import RdcLogo from '$lib/components/RdcLogo.svelte';
	import PumpInstall from '$lib/components/PumpInstall.svelte';
	import SelfieCamera from '$lib/components/SelfieCamera.svelte';
	import Search from '@lucide/svelte/icons/search';
	import { askForPosition } from '$lib/pumpLocation';
	import { loadPumpLang, pumpLang, setPumpHindi, t } from '$lib/pumpLang.svelte';
	import {
		PHOTO_STORAGE_KEY,
		REQUEST_STORAGE_KEY,
		installKind,
		preparePhoto,
		type InstallKind
	} from '$lib/operatorLink';

	let { data } = $props();

	type Step =
		| 'start'
		| 'checking'
		| 'again'
		| 'unknown'
		| 'register'
		| 'sending'
		| 'waiting'
		| 'rejected'
		| 'install'
		| 'not_on'
		| 'pump_off'
		| 'problem'
		| 'slow_down';

	let step = $state<Step>('start');
	let photo = $state<File | null>(null);
	let preview = $state('');
	let message = $state('');
	let tries = $state(0);
	let pumpCode = $state('');
	let name = $state('');
	let typedName = $state('');
	let rejectReason = $state<string | null>(null);
	// The plant the new operator works at, picked from a search list (operatorRequests.ts joinPlants).
	type JoinPlant = { id: string; name: string; area: string; km: number | null };
	let plants = $state<JoinPlant[]>([]);
	let plantsLoaded = $state(false);
	let plantQuery = $state('');
	let plantId = $state('');
	let sentTo = $state('');
	let position = $state<GeolocationPosition | null>(null);
	const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
	const shownPlants = $derived.by(() => {
		const words = plantQuery.toLowerCase().split(/\s+/).map(plain).filter(Boolean);
		return plants
			.filter((p) => words.every((w) => plain(`${p.name} ${p.area}`).includes(w)))
			.slice(0, 40);
	});
	const chosenPlant = $derived(plants.find((p) => p.id === plantId) ?? null);
	let install = $state<InstallKind>('none');
	let installed = $state(false);
	let fileInput = $state<HTMLInputElement>();
	let poll: ReturnType<typeof setInterval> | undefined;
	type InstallPrompt = Event & {
		prompt: () => Promise<void>;
		userChoice: Promise<{ outcome: string }>;
	};
	let installPrompt = $state<InstallPrompt | null>(null);

	function keepPrompt(event: Event) {
		event.preventDefault();
		installPrompt = event as InstallPrompt;
		install = 'android';
	}

	onMount(() => {
		loadPumpLang(false);
		install = installKind(
			navigator.userAgent,
			Boolean(window.matchMedia?.('(display-mode: standalone)').matches)
		);
		window.addEventListener('beforeinstallprompt', keepPrompt);
		window.addEventListener('appinstalled', () => (installed = true));
		// A request sent earlier from this phone: keep waiting for the answer.
		if (localStorage.getItem(REQUEST_STORAGE_KEY)) {
			step = 'waiting';
			startPolling();
		}
	});
	onDestroy(() => {
		stopPolling();
		if (preview) URL.revokeObjectURL(preview);
		if (typeof window !== 'undefined')
			window.removeEventListener('beforeinstallprompt', keepPrompt);
	});

	// The front camera opens inside the page (SelfieCamera). A phone where it cannot open uses the
	// phone's own camera picker from the next tap (a picker opened without a tap is blocked).
	let cameraOpen = $state(false);
	let cameraFailed = $state(false);
	function takePhoto() {
		if (!cameraFailed && typeof navigator.mediaDevices?.getUserMedia === 'function') {
			cameraOpen = true;
			return;
		}
		pickFile();
	}
	function pickFile() {
		if (fileInput) {
			fileInput.value = '';
			fileInput.click();
		}
	}
	function cameraDidNotOpen() {
		cameraOpen = false;
		cameraFailed = true;
		message = 'The camera did not open. Tap Take my photo again.';
	}

	async function photoTaken(event: Event) {
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (file) await usePhoto(file);
	}

	// The photo and a spinner show at once; shrinking a big photo can take a few seconds.
	async function usePhoto(file: File) {
		cameraOpen = false;
		message = '';
		if (preview) URL.revokeObjectURL(preview);
		preview = URL.createObjectURL(file);
		step = 'checking';
		photo = await preparePhoto(file);
		await signIn();
	}

	async function post(path: '/api/operator/sign-in' | '/api/operator/request', body: FormData) {
		try {
			const response = await fetch(resolve(path), { method: 'POST', body });
			const answer = await response.json().catch(() => null);
			if (!answer?.result) throw new Error(`answered ${response.status}`);
			return answer;
		} catch {
			return { result: 'problem', message: 'No network. Check the internet and try again.' };
		}
	}

	async function signIn() {
		if (!photo) return;
		step = 'checking';
		const body = new FormData();
		body.append('photo', photo, 'operator.jpg');
		const answer = await post('/api/operator/sign-in', body);
		if (answer.result === 'again') tries++;
		await show(answer);
	}

	// The same photo is the shift's operator photo, so the operator does not take it twice.
	async function keepPhotoForShift() {
		const file = photo;
		if (!file || file.size > 2_500_000) return;
		const url = await new Promise<string>((done) => {
			const reader = new FileReader();
			reader.onload = () => done(String(reader.result));
			reader.onerror = () => done('');
			reader.readAsDataURL(file);
		});
		try {
			if (url) sessionStorage.setItem(PHOTO_STORAGE_KEY, JSON.stringify({ at: Date.now(), url }));
		} catch {
			// Storage full or blocked: the pump screen asks for the operator photo as usual.
		}
	}

	async function show(answer: {
		result: string;
		message?: string;
		pumpCode?: string;
		name?: string | null;
		secret?: string;
		plant?: string;
		reason?: string | null;
	}) {
		if (answer.result === 'signed_in') {
			stopPolling();
			localStorage.removeItem(REQUEST_STORAGE_KEY);
			pumpCode = answer.pumpCode ?? '';
			name = answer.name ?? '';
			await keepPhotoForShift();
			// Opened from the installed app: straight on to attendance.
			if (install === 'installed') openAttendance();
			else step = 'install';
			return;
		}
		if (answer.result === 'known') {
			// Registered meanwhile: the same photo signs in.
			await signIn();
			return;
		}
		if (answer.result === 'sent' && answer.secret) {
			localStorage.setItem(REQUEST_STORAGE_KEY, answer.secret);
			sentTo = answer.plant ?? chosenPlant?.name ?? '';
			step = 'waiting';
			startPolling();
			return;
		}
		if (answer.result === 'rejected') {
			stopPolling();
			localStorage.removeItem(REQUEST_STORAGE_KEY);
			rejectReason = answer.reason ?? null;
			step = 'rejected';
			return;
		}
		if (answer.result === 'closed') {
			stopPolling();
			localStorage.removeItem(REQUEST_STORAGE_KEY);
			step = 'start';
			return;
		}
		if (answer.result === 'waiting') {
			// A plant manager may have sent it on to another plant.
			if (answer.plant) sentTo = answer.plant;
			return;
		}
		message = answer.message ?? '';
		step = (
			['again', 'unknown', 'not_on', 'pump_off', 'slow_down'].includes(answer.result)
				? answer.result
				: 'problem'
		) as Step;
	}

	async function loadPlants() {
		try {
			const response = await fetch(resolve('/api/operator/plants'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(
					position ? { lat: position.coords.latitude, lng: position.coords.longitude } : {}
				)
			});
			if (response.ok) plants = (await response.json()).plants ?? [];
		} catch {
			// No network: the list stays as it was; sending shows the network problem.
		}
		plantsLoaded = true;
	}

	// The list comes at once by name; once the phone gives its position the nearest plants go first.
	async function openRegister() {
		step = 'register';
		if (!plants.length) await loadPlants();
		if (position) return;
		position = await askForPosition(navigator.geolocation, async () => {
			try {
				return (await navigator.permissions.query({ name: 'geolocation' })).state;
			} catch {
				return null;
			}
		});
		if (position) await loadPlants();
	}

	async function sendRequest() {
		if (!photo || !plantId) return;
		step = 'sending';
		const body = new FormData();
		body.append('photo', photo, 'operator.jpg');
		body.append('plant', plantId);
		if (typedName.trim()) body.append('name', typedName.trim());
		if (position) {
			body.append('lat', String(position.coords.latitude));
			body.append('lng', String(position.coords.longitude));
		}
		await show(await post('/api/operator/request', body));
	}

	async function checkRequest() {
		const secret = localStorage.getItem(REQUEST_STORAGE_KEY);
		if (!secret) return stopPolling();
		try {
			const response = await fetch(resolve('/api/operator/request/status'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ secret })
			});
			if (response.ok) await show(await response.json());
		} catch {
			// No network for a moment: the next check tries again.
		}
	}
	function startPolling() {
		stopPolling();
		void checkRequest();
		poll = setInterval(checkRequest, 8000);
	}
	function stopPolling() {
		if (poll) clearInterval(poll);
		poll = undefined;
	}
	// Takes the request back on the server too, so the plant managers stop seeing it.
	async function withdraw() {
		stopPolling();
		const secret = localStorage.getItem(REQUEST_STORAGE_KEY);
		localStorage.removeItem(REQUEST_STORAGE_KEY);
		if (!secret) return;
		try {
			await fetch(resolve('/api/operator/request/withdraw'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ secret })
			});
		} catch {
			// No network: the request closes by itself after 7 days, or a new one replaces it.
		}
	}
	async function cancelRequest() {
		await withdraw();
		step = 'start';
	}
	// Wrong plant: back to the plant list with the same photo and name.
	async function changePlant() {
		await withdraw();
		plantId = '';
		plantQuery = '';
		if (photo) await openRegister();
		else step = 'start';
	}

	async function installApp() {
		if (!installPrompt) return;
		await installPrompt.prompt();
		const choice = await installPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
		installPrompt = null;
		if (choice.outcome === 'accepted') installed = true;
	}

	function openAttendance() {
		window.location.assign(resolve('/pump'));
	}
</script>

<svelte:head><title>{t('Pump operator')} | Face Attendance</title></svelte:head>

<div class="operator" lang={pumpLang.hindi ? 'hi' : 'en'} data-testid="operator-link">
	<header>
		<RdcLogo height={2.25} />
		<strong>{t('Face Attendance')}</strong>
		<button
			class="lang-toggle"
			type="button"
			role="switch"
			aria-checked={pumpLang.hindi}
			aria-label="हिंदी / Hindi"
			data-testid="lang-toggle"
			onclick={() => setPumpHindi(!pumpLang.hindi)}
		>
			<span class:active={!pumpLang.hindi} lang="en">EN</span>
			<span class:active={pumpLang.hindi} lang="hi">हिंदी</span>
		</button>
	</header>

	<input
		bind:this={fileInput}
		class="file"
		type="file"
		accept="image/*"
		capture="user"
		onchange={photoTaken}
		data-testid="operator-file"
		tabindex="-1"
		aria-hidden="true"
	/>

	{#if cameraOpen}
		<SelfieCamera
			onphoto={(file) => void usePhoto(file)}
			oncancel={() => (cameraOpen = false)}
			onfail={cameraDidNotOpen}
		/>
	{/if}

	<main>
		{#if step === 'start'}
			{#if data.otherLogin}
				<p class="note" data-testid="operator-other-login">
					{t('This phone is signed in to the office app. This page is for pump operators.')}
				</p>
			{:else if data.signedInPump}
				<div class="note">
					<p>{t('This phone is already signed in as {pump}.', { pump: data.signedInPump })}</p>
					<a class="big big--secondary" href={resolve('/pump')}>{t('Open attendance')}</a>
				</div>
			{/if}
			{#if message && cameraFailed}<p class="note" role="status">{t(message)}</p>{/if}
			<section class="step" aria-labelledby="start-title">
				<div class="picture"><UserRound size={72} aria-hidden="true" /></div>
				<h1 id="start-title">{t('Pump operator: take your photo')}</h1>
				<p>{t('Your pump opens by itself. No pump ID or password needed.')}</p>
				<ul class="tips" aria-label={t('For a clear photo')}>
					<li><Sun size={28} aria-hidden="true" /><span>{t('Good light')}</span></li>
					<li><UserRound size={28} aria-hidden="true" /><span>{t('Only your face')}</span></li>
					<li><X size={28} aria-hidden="true" /><span>{t('No helmet or mask')}</span></li>
				</ul>
				<button class="big" type="button" onclick={takePhoto} data-testid="operator-take-photo">
					<Camera size={32} aria-hidden="true" />{t('Take my photo')}
				</button>
			</section>
			<PumpInstall />
		{:else if step === 'checking' || step === 'sending'}
			<section class="step" aria-live="polite">
				{#if preview}<img class="face" src={preview} alt="" />{/if}
				<LoaderCircle class="spin" size={48} aria-hidden="true" />
				<h1>{step === 'checking' ? t('Checking your face') : t('Sending your request')}</h1>
			</section>
		{:else if step === 'again'}
			<section class="step" data-testid="operator-again">
				{#if preview}<img class="face" src={preview} alt="" />{/if}
				<h1>{t('Face not clear. Take one more photo.')}</h1>
				<ul class="tips tips--two">
					<li><Sun size={28} aria-hidden="true" /><span>{t('Good light')}</span></li>
					<li><UserRound size={28} aria-hidden="true" /><span>{t('Look at the camera')}</span></li>
				</ul>
				<button class="big" type="button" onclick={takePhoto} data-testid="operator-take-photo">
					<Camera size={32} aria-hidden="true" />{t('Take one more photo')}
				</button>
				{#if tries >= 2}
					<button
						class="big big--secondary"
						type="button"
						onclick={openRegister}
						data-testid="operator-register"
					>
						<UserPlus size={28} aria-hidden="true" />{t('I am a new operator')}
					</button>
				{/if}
			</section>
		{:else if step === 'unknown'}
			<section class="step" data-testid="operator-unknown">
				{#if preview}<img class="face" src={preview} alt="" />{/if}
				<h1>{t('Your face is not registered yet')}</h1>
				<p>{t('Send a request. Your plant manager chooses your pump.')}</p>
				<button class="big" type="button" onclick={openRegister} data-testid="operator-register">
					<UserPlus size={32} aria-hidden="true" />{t('Register as operator')}
				</button>
				<button class="big big--secondary" type="button" onclick={takePhoto}>
					<Camera size={28} aria-hidden="true" />{t('Take the photo again')}
				</button>
				<p class="small">{t('You can also sign in with the pump ID and password.')}</p>
				<a class="link" href={resolve('/login')}>{t('Pump ID and password')}</a>
			</section>
		{:else if step === 'register'}
			<section class="step" data-testid="operator-register-form">
				{#if preview}<img class="face" src={preview} alt="" />{/if}
				<h1>{t('Register as operator')}</h1>
				<label class="name">
					<span>{t('Your name (optional)')}</span>
					<input
						bind:value={typedName}
						maxlength="60"
						autocomplete="name"
						data-testid="operator-request-name"
					/>
				</label>
				<fieldset class="plants" data-testid="operator-plants">
					<legend>{t('Your plant')}</legend>
					<label class="plant-search">
						<Search size={22} aria-hidden="true" />
						<input
							type="search"
							bind:value={plantQuery}
							placeholder={t('Search plant name')}
							aria-label={t('Search plant name')}
							autocomplete="off"
							data-testid="operator-plant-search"
						/>
					</label>
					{#if !position}
						<p class="with-icon small">
							<MapPin size={20} aria-hidden="true" />
							<span>{t('Allow location to see the plants near you first.')}</span>
						</p>
					{/if}
					<ul class="plant-list" role="list">
						{#each shownPlants as plant (plant.id)}
							<li>
								<button
									type="button"
									class="plant"
									class:plant--chosen={plant.id === plantId}
									aria-pressed={plant.id === plantId}
									onclick={() => (plantId = plant.id)}
									data-testid="operator-plant"
								>
									<span class="plant__name">{plant.name}</span>
									<span class="plant__area"
										>{plant.area}{plant.km !== null ? ` · ${plant.km} km` : ''}</span
									>
									{#if plant.id === plantId}<Check size={26} aria-hidden="true" />{/if}
								</button>
							</li>
						{:else}
							<li class="small">
								{!plantsLoaded
									? t('Loading the plants')
									: plants.length
										? t('No plant found. Try another name.')
										: t('Face sign-in is not on yet in your area. Ask your plant manager.')}
							</li>
						{/each}
					</ul>
				</fieldset>
				{#if chosenPlant}
					<p class="with-icon" data-testid="operator-plant-chosen">
						<Check size={24} aria-hidden="true" /><span
							>{t('Request goes to the plant managers of {plant}.', {
								plant: chosenPlant.name
							})}</span
						>
					</p>
				{/if}
				<button
					class="big"
					type="button"
					onclick={sendRequest}
					disabled={!plantId}
					data-testid="operator-send-request"
				>
					<Check size={32} aria-hidden="true" />{t('Send request')}
				</button>
				<button class="big big--secondary" type="button" onclick={takePhoto}>
					<Camera size={28} aria-hidden="true" />{t('Take the photo again')}
				</button>
			</section>
		{:else if step === 'waiting'}
			<section class="step" data-testid="operator-waiting" aria-live="polite">
				<div class="picture picture--wait"><Clock size={72} aria-hidden="true" /></div>
				<h1>{t('Request sent. Waiting for your plant manager.')}</h1>
				<p>
					{sentTo ? t('Sent to the plant managers of {plant}.', { plant: sentTo }) + ' ' : ''}{t(
						'Keep this page open. Your pump opens by itself when they choose it.'
					)}
				</p>
				{#if sentTo}
					<button
						class="big big--secondary"
						type="button"
						onclick={changePlant}
						data-testid="operator-change-plant">{t('Wrong plant? Change it')}</button
					>
				{/if}
				<button class="link" type="button" onclick={cancelRequest} data-testid="operator-cancel"
					>{t('Cancel the request')}</button
				>
			</section>
		{:else if step === 'rejected'}
			<section class="step" data-testid="operator-rejected">
				<div class="picture picture--no"><X size={72} aria-hidden="true" /></div>
				<h1>{t('Your request was turned down')}</h1>
				{#if rejectReason}<p class="reason">“{rejectReason}”</p>{/if}
				<p>{t('Talk to your plant manager.')}</p>
				<button class="big big--secondary" type="button" onclick={() => (step = 'start')}>
					{t('Start again')}
				</button>
			</section>
		{:else if step === 'install'}
			<section class="step" data-testid="operator-install">
				{#if preview}<img class="face face--ok" src={preview} alt="" />{/if}
				<h1>{name ? t('Welcome, {name}', { name }) : t('Welcome')}</h1>
				<p class="pump-code" data-testid="operator-pump">{pumpCode}</p>
				{#if installed}
					<p class="with-icon">
						<Check size={24} aria-hidden="true" /><span
							>{t('The app is on your phone. Open it from the home screen every day.')}</span
						>
					</p>
				{:else if install === 'android'}
					<button class="big" type="button" onclick={installApp} data-testid="operator-install-app">
						<Download size={32} aria-hidden="true" />{t('Install app')}
					</button>
					<p class="small">{t('Then open attendance from the app icon every day.')}</p>
				{:else if install === 'ios'}
					<p>{t('Put the app on your phone:')}</p>
					<ol class="how" data-testid="operator-install-ios">
						<li><Share size={32} aria-hidden="true" /><span>{t('Tap Share')}</span></li>
						<li>
							<SquarePlus size={32} aria-hidden="true" /><span>{t('Tap Add to Home Screen')}</span>
						</li>
						<li><Check size={32} aria-hidden="true" /><span>{t('Tap Add')}</span></li>
					</ol>
				{:else if install === 'menu'}
					<p>{t('Put the app on your phone:')}</p>
					<ol class="how" data-testid="operator-install-menu">
						<li>
							<EllipsisVertical size={32} aria-hidden="true" /><span
								>{t('Open the browser menu')}</span
							>
						</li>
						<li><Download size={32} aria-hidden="true" /><span>{t('Tap Install app')}</span></li>
					</ol>
				{/if}
				<button
					class="big"
					class:big--secondary={install === 'android' && !installed}
					type="button"
					onclick={openAttendance}
					data-testid="operator-open-attendance">{t('Open attendance')}</button
				>
			</section>
		{:else}
			<section class="step" data-testid="operator-problem">
				{#if step === 'problem' && preview}<img class="face" src={preview} alt="" />{:else}<div
						class="picture picture--no"
					>
						<X size={72} aria-hidden="true" />
					</div>{/if}
				<h1>
					{step === 'not_on'
						? t('Face sign-in is not on yet for your area')
						: step === 'pump_off'
							? t("Your pump's login is switched off")
							: step === 'slow_down'
								? t('Too many tries. Wait 15 minutes.')
								: t('The photo could not be checked')}
				</h1>
				{#if step === 'problem' && message}<p>{t(message)}</p>{/if}
				{#if step === 'not_on' || step === 'pump_off'}
					<p>{t('Use the pump ID and password, or ask your plant manager.')}</p>
					<a class="big big--secondary" href={resolve('/login')}>{t('Pump ID and password')}</a>
				{:else}
					<button class="big" type="button" onclick={takePhoto} data-testid="operator-take-photo">
						<Camera size={32} aria-hidden="true" />{t('Take the photo again')}
					</button>
				{/if}
			</section>
		{/if}
	</main>
</div>

<style>
	.operator {
		min-height: 100dvh;
		background: var(--surface-subtle);
		color: var(--ink-default);
	}
	header {
		position: sticky;
		top: 0;
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-3) var(--space-4);
		background: var(--brand-white);
		border-bottom: 1px solid var(--brand-mist);
	}
	header strong {
		flex: 1;
		font-size: var(--text-lg);
	}
	.lang-toggle {
		display: inline-flex;
		padding: 2px;
		background: var(--surface-muted);
		border: 1px solid var(--brand-mist);
		border-radius: 999px;
		cursor: pointer;
	}
	.lang-toggle span {
		padding: 0.25rem 0.65rem;
		border-radius: 999px;
		font-weight: 600;
		font-size: var(--text-sm);
	}
	.lang-toggle .active {
		background: var(--brand-teal);
		color: var(--primary-on);
	}
	.file {
		position: absolute;
		width: 1px;
		height: 1px;
		opacity: 0;
		pointer-events: none;
	}
	main {
		max-width: 28rem;
		margin: 0 auto;
		padding: var(--space-5) var(--space-4) var(--space-6);
	}
	.step {
		display: grid;
		justify-items: center;
		gap: var(--space-4);
		text-align: center;
	}
	.step h1 {
		margin: 0;
		font-size: 1.6rem;
		line-height: 1.25;
		color: var(--ink-strong);
	}
	.step p {
		margin: 0;
		font-size: var(--text-lg);
	}
	.picture {
		display: grid;
		place-content: center;
		width: 8.5rem;
		height: 8.5rem;
		color: var(--brand-teal);
		background: var(--primary-tint);
		border-radius: 50%;
	}
	.picture--wait {
		color: #9a6b00;
		background: #fff4d6;
	}
	.picture--no {
		color: var(--alert);
		background: var(--alert-tint);
	}
	.face {
		width: 10rem;
		height: 10rem;
		object-fit: cover;
		border: 4px solid var(--brand-white);
		border-radius: 50%;
		box-shadow: var(--shadow-lg);
	}
	.face--ok {
		border-color: var(--brand-teal);
	}
	.tips {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: var(--space-2);
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.tips--two {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.tips li,
	.how li {
		display: grid;
		justify-items: center;
		gap: var(--space-1);
		padding: var(--space-3) var(--space-2);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-lg);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.how {
		display: grid;
		gap: var(--space-2);
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
		counter-reset: how;
	}
	.how li {
		grid-template-columns: 2.5rem auto minmax(0, 1fr);
		align-items: center;
		justify-items: start;
		gap: var(--space-3);
		padding-inline: var(--space-3);
		text-align: left;
		font-size: var(--text-base);
		counter-increment: how;
	}
	.how li::before {
		content: counter(how);
		display: grid;
		place-content: center;
		width: 2rem;
		height: 2rem;
		color: var(--primary-on);
		background: var(--brand-teal);
		border-radius: 50%;
	}
	.big {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: var(--space-3);
		width: 100%;
		min-height: 4rem;
		padding: var(--space-3) var(--space-4);
		color: var(--primary-on);
		background: var(--brand-teal);
		border: 2px solid var(--brand-teal);
		border-radius: var(--radius-lg);
		font-size: 1.25rem;
		font-weight: 700;
		text-decoration: none;
		cursor: pointer;
	}
	.big--secondary {
		color: var(--ink-strong);
		background: var(--brand-white);
		border-color: var(--brand-mist);
	}
	.link {
		padding: var(--space-2);
		color: var(--ink-muted);
		background: none;
		border: 0;
		font-size: var(--text-base);
		text-decoration: underline;
		cursor: pointer;
	}
	.step .small {
		font-size: var(--text-base);
		color: var(--ink-muted);
	}
	.note {
		display: grid;
		gap: var(--space-3);
		margin: 0 0 var(--space-5);
		padding: var(--space-3) var(--space-4);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-left: 4px solid var(--brand-teal);
		border-radius: var(--radius-md);
	}
	.note p {
		margin: 0;
	}
	.with-icon {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		text-align: left;
	}
	.name {
		display: grid;
		gap: var(--space-1);
		width: 100%;
		text-align: left;
		font-weight: 600;
	}
	.name input {
		min-height: 3.25rem;
		padding: 0 var(--space-3);
		border: 1px solid var(--brand-steel);
		border-radius: var(--radius-md);
		font-size: var(--text-lg);
	}
	.plants {
		display: grid;
		gap: var(--space-2);
		width: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		text-align: left;
	}
	.plants legend {
		margin-bottom: var(--space-1);
		font-weight: 700;
		font-size: var(--text-lg);
	}
	.plant-search {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 3.25rem;
		padding: 0 var(--space-3);
		background: var(--brand-white);
		border: 2px solid var(--brand-steel);
		border-radius: var(--radius-md);
	}
	.plant-search:focus-within {
		border-color: var(--brand-teal);
	}
	.plant-search input {
		flex: 1;
		min-width: 0;
		min-height: 3rem;
		border: 0;
		outline: none;
		background: transparent;
		font-size: var(--text-lg);
	}
	.plant-list {
		display: grid;
		gap: var(--space-2);
		max-height: 18rem;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
		overscroll-behavior: contain;
	}
	.plant {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: center;
		width: 100%;
		min-height: 3.5rem;
		padding: var(--space-2) var(--space-3);
		color: var(--ink-strong);
		text-align: left;
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.plant--chosen {
		background: var(--primary-tint);
		border: 2px solid var(--brand-teal);
	}
	.plant__name {
		font-weight: 700;
		font-size: var(--text-lg);
	}
	.plant__area {
		grid-column: 1;
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}
	.plant :global(svg) {
		grid-column: 2;
		grid-row: 1 / span 2;
		color: var(--brand-teal);
	}
	.big:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.step .pump-code {
		font-size: 2rem;
		font-weight: 800;
		letter-spacing: 0.04em;
		color: var(--ink-strong);
	}
	.reason {
		font-style: italic;
	}
	:global(.spin) {
		animation: spin 1s linear infinite;
		color: var(--brand-teal);
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		:global(.spin) {
			animation: none;
		}
	}
</style>
