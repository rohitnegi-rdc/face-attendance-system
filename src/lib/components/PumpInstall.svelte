<script lang="ts">
	// "Put the app on your phone" on the pump screen, shown only while this phone opens attendance in
	// a browser tab (not from the installed app). Android Chrome: its own install prompt behind one
	// button. iPhone: Apple allows no button, so the Share steps as pictures. Another Android
	// browser, or Chrome or Edge on a computer: the menu steps. Other computer browsers: nothing. "Later" hides it until the screen is opened
	// again in a new tab, like the missed day card (PumpRegularise.svelte).
	import { onDestroy, onMount } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import Download from '@lucide/svelte/icons/download';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import Share from '@lucide/svelte/icons/share';
	import SquarePlus from '@lucide/svelte/icons/square-plus';
	import { installKind, type InstallKind } from '$lib/operatorLink';
	import { t } from '$lib/pumpLang.svelte';

	const LATER_KEY = 'pump-install-later';

	type InstallPrompt = Event & {
		prompt: () => Promise<void>;
		userChoice: Promise<{ outcome: string }>;
	};

	let kind = $state<InstallKind>('none');
	let later = $state(false);
	let installPrompt = $state<InstallPrompt | null>(null);

	function keepPrompt(event: Event) {
		event.preventDefault();
		installPrompt = event as InstallPrompt;
		if (kind !== 'installed') kind = 'android';
	}
	function installed() {
		kind = 'installed';
	}

	onMount(() => {
		kind = installKind(
			navigator.userAgent,
			Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
				(navigator as Navigator & { standalone?: boolean }).standalone === true
		);
		try {
			later = sessionStorage.getItem(LATER_KEY) === '1';
		} catch {
			later = false;
		}
		window.addEventListener('beforeinstallprompt', keepPrompt);
		window.addEventListener('appinstalled', installed);
	});
	onDestroy(() => {
		if (typeof window === 'undefined') return;
		window.removeEventListener('beforeinstallprompt', keepPrompt);
		window.removeEventListener('appinstalled', installed);
	});

	async function install() {
		if (!installPrompt) return;
		await installPrompt.prompt();
		const choice = await installPrompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
		installPrompt = null;
		if (choice.outcome === 'accepted') kind = 'installed';
		else kind = installKind(navigator.userAgent, false);
	}

	function putOff() {
		later = true;
		try {
			sessionStorage.setItem(LATER_KEY, '1');
		} catch {
			// Private mode: hidden for this page only.
		}
	}
</script>

{#if !later && (kind === 'android' || kind === 'ios' || kind === 'menu')}
	<section class="card" aria-labelledby="install-title" data-testid="pump-install">
		<div class="head">
			<span class="icon"><Download size={28} aria-hidden="true" /></span>
			<div>
				<p id="install-title" class="title">{t('Put the app on your phone')}</p>
				<p class="small">{t('Then attendance opens with one tap from the home screen.')}</p>
			</div>
		</div>
		{#if kind === 'ios'}
			<ol class="how" data-testid="pump-install-ios">
				<li><Share size={26} aria-hidden="true" /><span>{t('Tap Share')}</span></li>
				<li>
					<SquarePlus size={26} aria-hidden="true" /><span>{t('Tap Add to Home Screen')}</span>
				</li>
				<li><Check size={26} aria-hidden="true" /><span>{t('Tap Add')}</span></li>
			</ol>
		{:else if kind === 'menu'}
			<ol class="how" data-testid="pump-install-menu">
				<li>
					<EllipsisVertical size={26} aria-hidden="true" /><span>{t('Open the browser menu')}</span>
				</li>
				<li><Download size={26} aria-hidden="true" /><span>{t('Tap Install app')}</span></li>
			</ol>
		{/if}
		<div class="row">
			{#if kind === 'android'}
				<button class="big" type="button" onclick={install} data-testid="pump-install-app">
					<Download size={24} aria-hidden="true" />{t('Install app')}
				</button>
			{/if}
			<button class="quiet" type="button" onclick={putOff} data-testid="pump-install-later">
				{t('Later')}
			</button>
		</div>
	</section>
{/if}

<style>
	.card {
		display: grid;
		gap: var(--space-3);
		margin: var(--space-4) var(--space-4) 0;
		padding: var(--space-4);
		background: var(--primary-tint);
		border: 2px solid var(--brand-teal);
		border-radius: var(--radius-lg);
	}
	.card p {
		margin: 0;
	}
	.head {
		display: flex;
		align-items: center;
		gap: var(--space-3);
	}
	.icon {
		display: grid;
		flex: none;
		place-items: center;
		width: 3rem;
		height: 3rem;
		color: var(--primary-on);
		background: var(--brand-teal);
		border-radius: 50%;
	}
	.title {
		font-size: 1.125rem;
		font-weight: 700;
		line-height: 1.3;
	}
	.small {
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}
	.how {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
		counter-reset: step;
	}
	.how li {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		font-weight: 600;
		background: var(--surface-raised);
		border-radius: var(--radius-md);
		counter-increment: step;
	}
	.how li::before {
		content: counter(step);
		display: grid;
		flex: none;
		place-items: center;
		width: 1.75rem;
		height: 1.75rem;
		color: var(--primary-on);
		font-weight: 700;
		background: var(--brand-teal);
		border-radius: 50%;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.big {
		display: inline-flex;
		flex: 1 1 10rem;
		align-items: center;
		justify-content: center;
		gap: var(--space-2);
		min-height: 3.5rem;
		padding: var(--space-2) var(--space-4);
		color: var(--primary-on);
		font-size: 1.125rem;
		font-weight: 700;
		background: var(--brand-teal);
		border: 0;
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.quiet {
		min-height: 3.5rem;
		padding: var(--space-2) var(--space-4);
		color: var(--ink-strong);
		background: var(--surface-raised);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
</style>
