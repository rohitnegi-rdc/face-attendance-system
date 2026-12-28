<script lang="ts">
	import { assets, base } from '$app/paths';
	import '$lib/styles/global.css';
	import Toaster from '$lib/components/Toaster.svelte';
	import { beforeNavigate } from '$app/navigation';
	import { recordNavigation } from '$lib/backNav';

	let { children, data } = $props();

	const ROLE_LABEL: Record<string, string> = {
		admin: 'Admin',
		vendor: 'Vendor',
		'plant-manager': 'Plant manager',
		pump: 'Pump'
	};

	// Back links return to the previous page (BackLink.svelte): remember where each page came from,
	// with the leaving page's tab title as the label.
	beforeNavigate(({ from, to, type }) => {
		if (from && to) recordNavigation(from.url, to.url, document.title, type);
	});
</script>

<svelte:head>
	<!-- The RDC truck (static/icons, cut from assets/logo.png). -->
	<link rel="icon" type="image/png" sizes="32x32" href="{assets}/icons/favicon-32.png" />
	<link rel="icon" type="image/png" sizes="48x48" href="{assets}/icons/favicon-48.png" />
	<link rel="icon" type="image/png" sizes="96x96" href="{assets}/icons/favicon-96.png" />
	<title>Face Attendance</title>
	<meta
		name="description"
		content="Group photo attendance for pump operators, vendors, and administrators."
	/>
</svelte:head>

<a class="skip-link" href="#main-content">Skip to main content</a>
{#if data.acting && data.user}
	<!-- An admin testing as this login (Users page): shown on every page until they go back. -->
	<div class="acting" role="status" data-testid="acting-banner">
		<span
			>Testing as <strong>{data.user.email}</strong> ({ROLE_LABEL[data.user.role]}). Anything you do
			here is real.</span
		>
		<form method="POST" action="{base}/api/auth/back-to-admin">
			<button class="acting__back" type="submit" data-testid="back-to-admin">Back to admin</button>
		</form>
	</div>
{/if}
{@render children()}
{#if data.acting && data.user}<div class="acting-space" aria-hidden="true"></div>{/if}
<Toaster />

<style>
	/* Pinned to the bottom of the screen, like a phone's ongoing-call bar: the app's own headers are
	   fixed at the top, and Back to admin stays one tap away on every page. */
	.acting {
		position: fixed;
		inset: auto 0 0 0;
		z-index: var(--z-drawer);
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-2) var(--space-4);
		color: #3b2600;
		background: #ffd98a;
		border-top: 2px solid #d98e04;
		overflow-wrap: anywhere;
	}
	/* Room under the page so the bar never covers its last lines. */
	.acting-space {
		height: 7rem;
	}
	.acting form {
		margin: 0;
	}
	.acting__back {
		min-height: 2.75rem;
		padding: 0 var(--space-4);
		font: inherit;
		font-weight: 700;
		color: #fff;
		background: #3b2600;
		border: 0;
		border-radius: var(--radius-md);
		cursor: pointer;
	}
</style>
