<script lang="ts">
	import { resolve } from '$app/paths';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import StatusBadge from '$lib/components/StatusBadge.svelte';
	import { formatHumanDateTime } from '$lib/date';
	import { applyOnSelect } from '$lib/liveSearch';
	import { KIND_LABEL, KINDS, USERS_LIMIT } from '$lib/userKinds';

	let { data, form } = $props();

	const usersPath = resolve('/admin/users');
	const filtered = $derived(
		Boolean(data.filters.q || data.filters.kind || data.filters.area || data.filters.password)
	);
	// The actions keep the filters the admin is on.
	const search = $derived(
		new URLSearchParams(
			Object.entries({
				q: data.filters.q,
				role: data.filters.kind,
				area: data.filters.area,
				password: data.filters.password
			}).filter(([, v]) => v)
		).toString()
	);
	const action = (name: string) => (search ? `?${search}&/${name}` : `?/${name}`);

	const PASSWORD = {
		default: { tone: 'attention', label: 'Default password' },
		changed: { tone: 'success', label: 'Own password' },
		none: { tone: 'neutral', label: 'No password (Google only)' }
	} as const;
</script>

<svelte:head><title>Users | Face Attendance</title></svelte:head>
<div class="page">
	<header class="page-header">
		<div class="page-header__copy">
			<h1>Users</h1>
			<p>
				Every login. Passwords are never shown, not even here: a login on the default password can
				use it, anyone else can be reset to it. Sign in as opens the app exactly as they see it.
			</p>
		</div>
	</header>

	<form class="filter-bar users-filter" method="GET" role="search" onchange={applyOnSelect}>
		<SearchField
			value={data.filters.q}
			placeholder="Login, name, pump or plant"
			testId="user-search"
		/>
		<label class="field"
			><span>Role</span><select name="role" value={data.filters.kind} data-testid="user-role"
				><option value="">All roles</option>{#each KINDS as kind (kind)}<option value={kind}
						>{KIND_LABEL[kind]}</option
					>{/each}</select
			></label
		>
		<label class="field"
			><span>Area</span><select name="area" value={data.filters.area}
				><option value="">All areas</option>{#each data.areas as area (area.id)}<option
						value={area.id}>{area.name}</option
					>{/each}</select
			></label
		>
		<label class="field"
			><span>Password</span><select
				name="password"
				value={data.filters.password}
				data-testid="user-password-filter"
				><option value="">Any</option><option value="default">Still the default</option></select
			></label
		>
		{#if filtered}<div class="filter-actions">
				<a class="button button--ghost" href={usersPath}>Clear</a>
			</div>{/if}
	</form>

	{#if form?.credentials}
		<div class="credential-notice" role="status" data-testid="user-reset-done">
			<strong>Password reset. Give these to the person.</strong>
			<span
				>A pump keeps using it; everyone else signs in with it and chooses their own password
				straight away.</span
			>
			<code>{form.credentials.email}</code>
			<code>{form.credentials.password}</code>
		</div>
	{:else if form?.message}
		<p class="alert alert--error" role="alert" data-testid="user-problem">{form.message}</p>
	{/if}

	<p class="muted count" data-testid="user-count">
		{data.total}
		{data.total === 1 ? 'login' : 'logins'}{filtered ? ' match' : ''}, {data.onDefault} still on the default
		password.{#if data.total > data.users.length}
			Showing the first {USERS_LIMIT}: search or filter to find the rest.{/if}
	</p>

	{#if data.users.length}
		<ul class="users" data-testid="user-list">
			{#each data.users as user (`${user.role}:${user.id}`)}
				<li class="card" class:card--off={user.disabled} data-testid="user-card">
					<div class="who">
						<strong class="name">{user.name ?? user.login}</strong>
						{#if user.name}<span class="login" data-testid="user-login">{user.login}</span>{/if}
						<span class="kinds"
							>{#each user.kinds as kind (kind)}<span class="chip">{KIND_LABEL[kind]}</span
								>{/each}</span
						>
						{#if user.place}<span class="muted">{user.place}</span>{/if}
					</div>
					<dl class="facts">
						<div>
							<dt>Password</dt>
							<dd>
								<StatusBadge
									tone={PASSWORD[user.password].tone}
									label={PASSWORD[user.password].label}
								/>
							</dd>
						</div>
						<div>
							<dt>Last sign-in</dt>
							<dd>{user.last_login_at ? formatHumanDateTime(user.last_login_at) : 'Not yet'}</dd>
						</div>
						{#if user.disabled}<div>
								<dt>Status</dt>
								<dd><StatusBadge tone="critical" label="Disabled" /></dd>
							</div>{/if}
					</dl>
					<div class="row-actions">
						{#if user.role !== 'admin' && !user.disabled}
							<form method="POST" action={action('signInAs')}>
								<input type="hidden" name="role" value={user.role} />
								<input type="hidden" name="id" value={user.id} />
								<button class="button button--primary" type="submit" data-testid="user-sign-in-as"
									>Sign in as</button
								>
							</form>
						{/if}
						<form method="POST" action={action('resetPassword')}>
							<input type="hidden" name="role" value={user.role} />
							<input type="hidden" name="id" value={user.id} />
							<button
								class="button button--ghost"
								type="submit"
								data-testid="user-reset"
								onclick={(e) => {
									if (
										!confirm(
											`Reset the password of ${user.login}? Their current password stops working at once.`
										)
									)
										e.preventDefault();
								}}>Reset password</button
							>
						</form>
					</div>
				</li>
			{/each}
		</ul>
	{:else}
		<EmptyState title="No login matches" description="Check the spelling, or clear a filter." />
	{/if}
</div>

<style>
	.users-filter {
		grid-template-columns: minmax(0, 24rem) repeat(3, minmax(0, 12rem)) auto;
		align-items: end;
	}
	.count {
		margin: var(--space-4) 0 var(--space-3);
	}
	.muted {
		color: var(--ink-muted);
	}
	.credential-notice {
		display: grid;
		gap: var(--space-2);
		margin-top: var(--space-4);
		padding: var(--space-3);
		background: var(--surface-muted);
		border-left: 3px solid var(--brand-teal);
	}
	.credential-notice code {
		user-select: all;
		overflow-wrap: anywhere;
	}
	.users {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr));
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.card {
		display: grid;
		align-content: start;
		gap: var(--space-3);
		padding: var(--space-4);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.card--off {
		opacity: 0.7;
	}
	.who {
		display: grid;
		gap: var(--space-1);
		overflow-wrap: anywhere;
	}
	.name {
		font-size: var(--text-lg);
	}
	.login {
		font-family: var(--font-mono, monospace);
		user-select: all;
	}
	.kinds {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}
	.chip {
		padding: 0.1rem 0.5rem;
		font-size: var(--text-sm);
		background: var(--surface-muted);
		border-radius: 999px;
	}
	.facts {
		display: grid;
		gap: var(--space-2);
		margin: 0;
	}
	.facts div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.facts dt {
		color: var(--ink-muted);
	}
	.facts dd {
		margin: 0;
		text-align: right;
	}
	.row-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	@media (max-width: 60rem) {
		.users-filter {
			grid-template-columns: 1fr 1fr;
		}
	}
	@media (max-width: 30rem) {
		.users-filter {
			grid-template-columns: 1fr;
		}
	}
</style>
