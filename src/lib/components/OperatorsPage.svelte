<script lang="ts">
	// The Operators page, the same for admins and plant managers (src/lib/server/operators.ts): a
	// photo card per operator with their pump. People who seem to have moved come first. Adding asks
	// for a photo; a face already on the list comes back as a side by side question.
	import { tick } from 'svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Camera from '@lucide/svelte/icons/camera';
	import UserRound from '@lucide/svelte/icons/user-round';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import SearchPick from '$lib/components/SearchPick.svelte';
	import SearchField from '$lib/components/SearchField.svelte';
	import { applyOnSelect } from '$lib/liveSearch';
	import { formatHumanDateTime } from '$lib/date';
	import Copy from '@lucide/svelte/icons/copy';
	import Share2 from '@lucide/svelte/icons/share-2';
	import type { listOperators } from '$lib/server/operators';
	import type {
		joinPlants,
		linkAreas,
		listRequests,
		listStandins
	} from '$lib/server/operatorRequests';

	type Data = Awaited<ReturnType<typeof listOperators>> & {
		requests: Awaited<ReturnType<typeof listRequests>>;
		standins: Awaited<ReturnType<typeof listStandins>>;
		linkAreas: Awaited<ReturnType<typeof linkAreas>>;
		joinPlants: Awaited<ReturnType<typeof joinPlants>>;
		operatorLink: string;
	};
	type Match = {
		id: string;
		clear: boolean;
		removed: boolean;
		name: string | null;
		pumpCode: string;
		plantName: string;
		photo: string | null;
		newPhoto: string | null;
		toCode: string;
	};
	type Result = { formKind?: string; success?: boolean; message?: string; match?: Match } | null;
	let { data, form, base }: { data: Data; form: Result; base: 'admin' | 'plant-manager' } =
		$props();

	const pagePath = $derived(
		base === 'admin' ? resolve('/admin/operators') : resolve('/plant-manager/operators')
	);
	const filtered = $derived(Boolean(data.filters.q || data.filters.area || data.filters.plant));
	// Plant names only help when there is more than one.
	const manyPlants = $derived(new Set(data.pumps.map((p) => p.plant_id)).size > 1);

	// Pumps an operator can be sent to: every pump in the viewer's Areas, grouped by plant, their
	// own plants first (or the plant a request names).
	function pumpItems(firstPlant: string | null = null) {
		const rows = firstPlant
			? [
					...data.targetPumps.filter((p) => p.plant_id === firstPlant),
					...data.targetPumps.filter((p) => p.plant_id !== firstPlant)
				]
			: data.targetPumps;
		const areasShown = new Set(rows.map((p) => p.area_id)).size > 1;
		return rows.map((p) => ({
			id: p.id,
			label: p.pump_code,
			group: `${p.plant_name}${areasShown ? `, ${p.area_name}` : ''}${p.mine && base !== 'admin' ? ' (your plant)' : ''}`
		}));
	}
	// A new operator is added only at the viewer's own pumps.
	const ownPumps = $derived(new Set(data.pumps.map((p) => p.id)));
	const plantItems = (except: string | null) =>
		data.joinPlants
			.filter((p) => p.id !== except)
			.map((p) => ({ id: p.id, label: p.name, group: p.area }));

	let adding = $state(false);
	let movingIn = $state(false);
	let forwarding = $state<string | null>(null);
	let addPump = $state('');
	let preview = $state('');
	let busy = $state(false);
	let addPanel = $state<HTMLElement>();
	let editing = $state<{ id: string; what: 'pump' | 'name' | 'remove' | 'signout' } | null>(null);
	const match = $derived(adding && form?.formKind === 'match' ? form.match : undefined);

	async function openAdd(pumpId = '', moveIn = false) {
		adding = true;
		movingIn = moveIn;
		addPump = pumpId;
		editing = null;
		await tick();
		addPanel?.scrollIntoView({ block: 'start', behavior: 'smooth' });
	}
	function closeAdd() {
		adding = false;
		clearPreview();
	}
	function clearPreview() {
		if (preview) URL.revokeObjectURL(preview);
		preview = '';
	}
	function pickPhoto(event: Event) {
		clearPreview();
		const file = (event.currentTarget as HTMLInputElement).files?.[0];
		if (file) preview = URL.createObjectURL(file);
	}
	// The photo stays in the form while there is a question or a problem to answer.
	const sendAdd: SubmitFunction = () => {
		busy = true;
		return async ({ result, update }) => {
			await update({ reset: false });
			busy = false;
			if (result.type === 'success') {
				closeAdd();
				window.scrollTo({ top: 0, behavior: 'smooth' });
			}
		};
	};
	const sendEdit: SubmitFunction = () => {
		busy = true;
		return async ({ result, update }) => {
			await update({ reset: false });
			busy = false;
			if (result.type === 'success') editing = null;
		};
	};
	// The one operator link (/operator), to send on WhatsApp.
	let copied = $state(false);
	const linkOn = $derived(data.linkAreas.filter((a) => a.enabled));
	const shareText = $derived(
		`Pump attendance: open this link, take your photo and your pump opens. ${data.operatorLink}`
	);
	async function copyLink() {
		try {
			await navigator.clipboard.writeText(data.operatorLink);
			copied = true;
			setTimeout(() => (copied = false), 2500);
		} catch {
			copied = false;
		}
	}
	let rejecting = $state<string | null>(null);

	function edit(id: string, what: 'pump' | 'name' | 'remove' | 'signout') {
		editing = editing?.id === id && editing.what === what ? null : { id, what };
	}
</script>

<div class="page">
	<header class="page-header">
		<div class="page-header__copy">
			<h1>Operators</h1>
			<p>
				Who sends attendance for each pump. People already in the operator photos are added
				automatically. Pump IDs and passwords work as before.
			</p>
		</div>
		<div class="page-actions">
			<button
				class="button button--primary"
				type="button"
				onclick={() => openAdd()}
				data-testid="operator-add">Add operator</button
			>
			{#if base !== 'admin'}
				<button
					class="button button--secondary"
					type="button"
					onclick={() => openAdd('', true)}
					data-testid="operator-move-in">Operator from another plant? Move them here</button
				>
			{/if}
		</div>
	</header>

	{#if form?.message && !(adding && !form.success)}
		<p
			class="alert"
			class:alert--error={!form.success}
			class:alert--success={form.success}
			role="status"
			data-testid="operator-message"
		>
			{form.message}
		</p>
	{/if}

	<section class="link-bar" aria-label="Operator link" data-testid="operator-link-bar">
		<div>
			<strong>Operator link</strong>
			<code data-testid="operator-link-url">{data.operatorLink}</code>
			<span class="muted"
				>{linkOn.length
					? `Face sign-in is on in ${linkOn.map((a) => a.name).join(', ')}.`
					: base === 'admin'
						? 'Face sign-in is off in every area. Switch it on below.'
						: 'Face sign-in is not on yet in your area. The admin switches it on.'}</span
			>
		</div>
		<div class="row-actions">
			<button class="button button--secondary" type="button" onclick={copyLink}
				><Copy size={16} aria-hidden="true" />{copied ? 'Copied' : 'Copy link'}</button
			>
			<a
				class="button button--secondary"
				href="https://wa.me/?text={encodeURIComponent(shareText)}"
				target="_blank"
				rel="noopener noreferrer"><Share2 size={16} aria-hidden="true" />WhatsApp</a
			>
		</div>
	</section>

	{#if data.requests.length}
		<section class="asks" aria-labelledby="requests-heading" data-testid="operator-requests">
			<h2 id="requests-heading">New operators asking to join ({data.requests.length})</h2>
			<p class="supporting-text">
				They opened the operator link, their face is not registered, and they chose your plant.
				Choose their pump, or turn it down. Their phone opens the pump by itself.
			</p>
			<ul class="cards">
				{#each data.requests as ask (ask.id)}
					<li class="card card--ask" data-testid="operator-request">
						<div class="who">
							{#if ask.photo}<img src={ask.photo} alt="" />{:else}<span class="no-photo"
									><UserRound size={40} aria-hidden="true" /></span
								>{/if}
							<div>
								<strong>{ask.name ?? 'No name given'}</strong>
								<span class="muted">Sent {formatHumanDateTime(ask.created_at)}</span>
								{#if ask.plant_name}<span class="muted" data-testid="operator-request-plant"
										>Works at {ask.plant_name}</span
									>{/if}
								{#if ask.forwarded_from}<span class="muted" data-testid="operator-request-forwarded"
										>Sent on from {ask.forwarded_from}{ask.forwarded_by_name
											? ` by ${ask.forwarded_by_name}`
											: ''}</span
									>{/if}
							</div>
						</div>
						<form class="edit" method="POST" action="?/approveRequest" use:enhance={sendEdit}>
							<input type="hidden" name="request" value={ask.id} />
							<SearchPick
								items={pumpItems(ask.plant_id)}
								name="pump"
								legend="Pump"
								placeholder="Pump or plant"
								testId="operator-request-pump"
							/>
							<div class="row-actions">
								<button
									class="button button--primary"
									disabled={busy}
									data-testid="operator-request-approve">Register at this pump</button
								>
								<button
									class="button button--ghost"
									type="button"
									aria-expanded={rejecting === ask.id}
									onclick={() => {
										forwarding = null;
										rejecting = rejecting === ask.id ? null : ask.id;
									}}>Turn down</button
								>
								<button
									class="button button--ghost"
									type="button"
									aria-expanded={forwarding === ask.id}
									onclick={() => {
										rejecting = null;
										forwarding = forwarding === ask.id ? null : ask.id;
									}}
									data-testid="operator-request-not-ours">Not our plant</button
								>
							</div>
						</form>
						{#if forwarding === ask.id}
							<form class="edit" method="POST" action="?/forwardRequest" use:enhance={sendEdit}>
								<input type="hidden" name="request" value={ask.id} />
								<SearchPick
									items={plantItems(ask.plant_id)}
									name="plant"
									legend="The plant they work at"
									placeholder="Plant name"
									testId="operator-forward-plant"
								/>
								<button
									class="button button--primary"
									disabled={busy}
									data-testid="operator-request-forward">Send to this plant</button
								>
							</form>
						{/if}
						{#if rejecting === ask.id}
							<form class="edit" method="POST" action="?/rejectRequest" use:enhance={sendEdit}>
								<input type="hidden" name="request" value={ask.id} />
								<label class="field"
									><span>Reason (shown on their phone)</span><input
										name="reason"
										maxlength="200"
										autocomplete="off"
										placeholder="For example: not our operator"
									/></label
								>
								<button
									class="button button--danger"
									disabled={busy}
									data-testid="operator-request-reject">Turn down</button
								>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if data.standins.length}
		<section class="asks" aria-labelledby="standins-heading" data-testid="operator-standins">
			<h2 id="standins-heading">New person acting as operator ({data.standins.length})</h2>
			<p class="supporting-text">
				In the operator photo this week at a pump that has its operators. Attendance is counted as
				usual.
			</p>
			<ul class="cards">
				{#each data.standins as person (person.person_id)}
					<li class="card card--ask" data-testid="operator-standin">
						<div class="who">
							{#if person.photo}<img src={person.photo} alt="" />{:else}<span class="no-photo"
									><UserRound size={40} aria-hidden="true" /></span
								>{/if}
							<div>
								<strong class="pump">{person.pump_code}</strong>
								<span class:muted={!person.name}>{person.name ?? 'No name yet'}</span>
								<span class="muted"
									>{person.shifts}
									{person.shifts === 1 ? 'shift' : 'shifts'} in 30 days, last
									{formatHumanDateTime(person.last_at)}</span
								>
							</div>
						</div>
						<div class="row-actions">
							<form method="POST" action="?/registerStandin" use:enhance={sendEdit}>
								<input type="hidden" name="person" value={person.person_id} />
								<button
									class="button button--primary"
									disabled={busy}
									data-testid="operator-standin-register">Register as operator</button
								>
							</form>
							<form method="POST" action="?/ignoreStandin" use:enhance={sendEdit}>
								<input type="hidden" name="person" value={person.person_id} />
								<button class="button button--ghost" disabled={busy}>Ignore</button>
							</form>
						</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if adding}
		<section
			class="surface surface--padded add"
			aria-labelledby="add-operator-heading"
			bind:this={addPanel}
		>
			<h2 id="add-operator-heading">
				{movingIn ? 'Move an operator from another plant' : 'Add operator'}
			</h2>
			{#if movingIn}
				<p class="supporting-text" data-testid="operator-move-in-help">
					Take their photo and choose your pump. If they are registered at another plant, you see
					both photos side by side and move them here with one tap. Their phone then opens your
					pump.
				</p>
			{/if}
			<form
				method="POST"
				action="?/add"
				enctype="multipart/form-data"
				use:enhance={sendAdd}
				data-testid="operator-add-form"
			>
				<div class="add-fields" class:add-fields--asked={match}>
					<label class="photo-pick" class:photo-pick--filled={preview}>
						{#if preview}<img src={preview} alt="The operator" />{:else}<Camera
								size={36}
								aria-hidden="true"
							/><span>Take photo</span>{/if}
						<input
							type="file"
							name="photo"
							accept="image/*"
							aria-label="Photo of the operator"
							onchange={pickPhoto}
							data-testid="operator-photo"
						/>
					</label>
					<div class="add-side">
						{#if preview}<p class="supporting-text">Tap the photo to take it again.</p>{/if}
						<SearchPick
							items={pumpItems().filter((p) => ownPumps.has(p.id))}
							name="pump"
							legend="Pump"
							bind:value={addPump}
							placeholder="Pump or plant"
							testId="operator-add-pump"
						/>
						<label class="field"
							><span>Name</span><input
								name="name"
								maxlength="60"
								autocomplete="off"
								placeholder="Operator's name"
							/></label
						>
					</div>
				</div>

				{#if form?.message && !form.success && form.formKind === 'add'}
					<p class="alert alert--error" role="alert" data-testid="operator-problem">
						{form.message}
					</p>
				{/if}

				{#if match}
					<div class="match" role="alert" data-testid="operator-match">
						<h3>
							{match.clear
								? match.removed
									? 'This person was an operator before'
									: `Already an operator at ${match.pumpCode}`
								: 'Is this the same person?'}
						</h3>
						<div class="match-faces">
							<figure>
								{#if match.newPhoto}<img src={match.newPhoto} alt="Person being added" />{/if}
								<figcaption><strong>New photo</strong></figcaption>
							</figure>
							<figure>
								{#if match.photo}<img src={match.photo} alt="Already on the list" />{/if}
								<figcaption>
									<strong>{match.name ?? 'No name yet'}</strong>
									<span>{match.pumpCode}, {match.plantName}</span>
								</figcaption>
							</figure>
						</div>
						<input type="hidden" name="operator" value={match.id} />
						<div class="row-actions">
							<button
								class="button button--primary"
								name="answer"
								value="same"
								disabled={busy}
								data-testid="operator-same"
								>{match.clear ? '' : 'Same person. '}{match.removed ? 'Add back at' : 'Move to'}
								{match.toCode}</button
							>
							{#if !match.clear}
								<button
									class="button button--secondary"
									name="answer"
									value="different"
									disabled={busy}
									data-testid="operator-different">Different person. Add as new</button
								>
							{/if}
							<button class="button button--ghost" type="button" onclick={closeAdd}>Cancel</button>
						</div>
					</div>
				{:else}
					<div class="row-actions">
						<button
							class="button button--primary"
							disabled={busy || !preview}
							data-testid="operator-save">{busy ? 'Checking the photo…' : 'Save operator'}</button
						>
						<button class="button button--ghost" type="button" onclick={closeAdd}>Cancel</button>
					</div>
				{/if}
			</form>
		</section>
	{/if}

	<form class="filter-bar" method="GET" role="search" onchange={applyOnSelect}>
		<SearchField
			value={data.filters.q}
			placeholder={base === 'admin' ? 'Name, pump, plant or area' : 'Name or pump'}
			testId="operator-search"
		/>
		{#if data.areas.length > 1}
			<label class="field"
				><span>Area</span><select name="area" value={data.filters.area}
					><option value="">All areas</option>{#each data.areas as area (area.id)}<option
							value={area.id}>{area.name}</option
						>{/each}</select
				></label
			>
		{/if}
		{#if manyPlants}
			<label class="field"
				><span>Plant</span><select name="plant" value={data.filters.plant}
					><option value="">All plants</option>{#each data.plants as plant (plant.id)}<option
							value={plant.id}>{plant.name}</option
						>{/each}</select
				></label
			>
		{/if}
		{#if filtered}<div class="filter-actions">
				<a class="button button--ghost" href={pagePath}>Clear</a>
			</div>{/if}
	</form>

	{#if !data.operators.length}
		<div class="empty">
			<EmptyState
				title={filtered ? 'No operator matches' : 'No operators yet'}
				description={filtered
					? 'Try another name, pump or plant.'
					: 'They are added automatically after 3 shifts in the operator photo, or with Add operator.'}
			/>
		</div>
	{:else}
		<p class="supporting-text count" data-testid="operator-count">
			{data.operators.length}
			{data.operators.length === 1 ? 'operator' : 'operators'}. Check that each photo is beside the
			right pump.
		</p>
		<ul class="cards">
			{#each data.operators as operator (operator.id)}
				{@const open = editing?.id === operator.id ? editing.what : null}
				<li class="card" class:card--moved={operator.seen_pump_id} data-testid="operator-card">
					<div class="who">
						{#if operator.has_photo}<img
								src="{resolve(`/api/operators/${operator.id}/photo`)}?v={new Date(
									operator.photo_at
								).getTime()}"
								alt=""
								loading="lazy"
							/>{:else}<span class="no-photo"><UserRound size={40} aria-hidden="true" /></span>{/if}
						<div>
							<strong class="pump">{operator.pump_code}</strong>
							<span class:muted={!operator.name}>{operator.name ?? 'No name yet'}</span>
							{#if manyPlants || !operator.mine}<span class="muted">{operator.plant_name}</span
								>{/if}
							<span class="muted"
								>{operator.last_at
									? `Last photo ${formatHumanDateTime(operator.last_at)}`
									: 'No attendance photo yet'}</span
							>
							{#if operator.last_sign_in_at}<span class="muted" data-testid="operator-signed-in"
									>Signed in by face {formatHumanDateTime(operator.last_sign_in_at)}</span
								>{/if}
							{#if operator.move}<span class="muted"
									>Moved from {operator.move.from_code}{operator.move.by_name
										? ` by ${operator.move.by_name}`
										: ''}, {formatHumanDateTime(operator.move.moved_at)}</span
								>{/if}
						</div>
					</div>

					{#if operator.seen_pump_id}
						<div class="moved" data-testid="operator-moved">
							<p>Now sending photos from <strong>{operator.last_pump_code}</strong>.</p>
							{#if operator.seen_mine}
								<form method="POST" action="?/move" use:enhance={sendEdit}>
									<input type="hidden" name="operator" value={operator.id} />
									<input type="hidden" name="pump" value={operator.seen_pump_id} />
									<button class="button button--primary" disabled={busy}
										>Move to {operator.last_pump_code}</button
									>
								</form>
							{:else}<p>The plant manager of that pump can move them.</p>{/if}
						</div>
					{/if}

					{#if operator.mine}
						<div class="row-actions card-actions">
							<button
								class="button button--secondary"
								type="button"
								aria-expanded={open === 'pump'}
								onclick={() => edit(operator.id, 'pump')}
								data-testid="operator-change-pump">Change pump</button
							>
							<button
								class="button button--ghost"
								type="button"
								aria-expanded={open === 'name'}
								onclick={() => edit(operator.id, 'name')}
								data-testid="operator-name">{operator.name ? 'Edit name' : 'Add name'}</button
							>
							<button
								class="button button--ghost"
								type="button"
								aria-expanded={open === 'remove'}
								onclick={() => edit(operator.id, 'remove')}
								data-testid="operator-remove">Remove</button
							>
							{#if operator.last_sign_in_at}
								<button
									class="button button--ghost"
									type="button"
									aria-expanded={open === 'signout'}
									onclick={() => edit(operator.id, 'signout')}
									data-testid="operator-signout">Sign out phone</button
								>
							{/if}
						</div>
					{/if}
					{#if open === 'pump'}
						<form class="edit" method="POST" action="?/move" use:enhance={sendEdit}>
							<input type="hidden" name="operator" value={operator.id} />
							<SearchPick
								items={pumpItems()}
								name="pump"
								legend="New pump"
								value={operator.pump_id}
								placeholder="Pump or plant"
								testId="operator-new-pump"
							/>
							<button
								class="button button--primary"
								disabled={busy}
								data-testid="operator-move-save">Save</button
							>
						</form>
					{:else if open === 'name'}
						<form class="edit" method="POST" action="?/rename" use:enhance={sendEdit}>
							<input type="hidden" name="operator" value={operator.id} />
							<label class="field"
								><span>Name</span><input
									name="name"
									value={operator.name ?? ''}
									maxlength="60"
									autocomplete="off"
									required
								/></label
							>
							<button
								class="button button--primary"
								disabled={busy}
								data-testid="operator-name-save">Save</button
							>
						</form>
					{:else if open === 'signout'}
						<form class="edit" method="POST" action="?/signOutPhone" use:enhance={sendEdit}>
							<input type="hidden" name="operator" value={operator.id} />
							<p>
								Sign out {operator.name ?? 'this operator'} on their phone? For a lost or changed phone.
								Their face opens {operator.pump_code} again next time.
							</p>
							<button
								class="button button--danger"
								disabled={busy}
								data-testid="operator-signout-save">Sign out phone</button
							>
						</form>
					{:else if open === 'remove'}
						<form class="edit" method="POST" action="?/remove" use:enhance={sendEdit}>
							<input type="hidden" name="operator" value={operator.id} />
							<p>
								Remove {operator.name ?? 'this operator'} from {operator.pump_code}? Past attendance
								stays, and a new photo adds them back.
							</p>
							<button
								class="button button--danger"
								disabled={busy}
								data-testid="operator-remove-save">Remove operator</button
							>
						</form>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if data.withoutOperator.length}
		<section class="missing" aria-labelledby="no-operator-heading" data-testid="pumps-without">
			<h2 id="no-operator-heading">Pumps with no operator yet ({data.withoutOperator.length})</h2>
			<ul>
				{#each data.withoutOperator as pump (pump.id)}
					<li>
						<span
							><strong>{pump.pump_code}</strong>{#if manyPlants}
								<span class="muted">{pump.plant_name}</span>{/if}</span
						>
						<button
							class="button button--ghost"
							type="button"
							aria-label="Add operator for {pump.pump_code}"
							onclick={() => openAdd(pump.id)}>Add</button
						>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	{#if base === 'admin'}
		<section class="missing" aria-labelledby="link-areas-heading" data-testid="operator-link-areas">
			<h2 id="link-areas-heading">Face sign-in by area</h2>
			<p class="supporting-text">
				Where operators can open their pump with the operator link. Pump IDs, passwords and pump
				links keep working everywhere. Switching an area off signs its operators out of the link.
			</p>
			<form method="POST" action="?/setLinkAreas" use:enhance={sendEdit}>
				<ul class="area-ticks">
					{#each data.linkAreas as area (area.id)}
						<li>
							<label
								><input
									type="checkbox"
									name="area"
									value={area.id}
									checked={area.enabled}
									data-testid="operator-link-area"
								/>{area.name}</label
							>
						</li>
					{/each}
				</ul>
				<button class="button button--primary" disabled={busy} data-testid="operator-link-save"
					>Save areas</button
				>
			</form>
		</section>
	{/if}
</div>

<style>
	.add {
		margin-bottom: var(--space-5);
		scroll-margin-top: 5rem;
	}
	.add h2,
	.match h3 {
		margin: 0 0 var(--space-3);
	}
	.add form {
		display: grid;
		gap: var(--space-4);
	}
	.add-fields {
		display: grid;
		grid-template-columns: 11rem minmax(0, 22rem);
		gap: var(--space-4);
	}
	.add-side {
		display: grid;
		align-content: start;
		gap: var(--space-3);
	}
	.add-side p {
		margin: 0;
	}
	.photo-pick {
		position: relative;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: var(--space-2);
		aspect-ratio: 1;
		overflow: hidden;
		color: var(--ink-muted);
		background: var(--surface-subtle);
		border: 2px dashed var(--brand-mist);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.photo-pick--filled {
		border-style: solid;
	}
	.photo-pick:focus-within {
		outline: 3px solid currentColor;
		outline-offset: 2px;
	}
	.photo-pick img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.photo-pick input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	.match {
		padding: var(--space-4);
		background: var(--surface-subtle);
		border-left: 4px solid var(--status-attention, #c98a00);
		border-radius: var(--radius-md);
	}
	.match-faces {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 11rem));
		gap: var(--space-3);
		margin-bottom: var(--space-4);
	}
	.match figure {
		margin: 0;
	}
	.match img {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: var(--radius-md);
	}
	.match figcaption {
		display: grid;
		font-size: var(--text-sm);
	}
	.row-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 22rem), 1fr));
		align-items: start;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.card {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-3);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.card--ask {
		border-left: 4px solid var(--brand-teal);
	}
	.asks {
		margin-bottom: var(--space-5);
	}
	.asks h2 {
		margin: 0 0 var(--space-2);
		font-size: var(--text-xl);
	}
	.asks > p {
		margin: 0 0 var(--space-3);
	}
	.link-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		margin-bottom: var(--space-5);
		padding: var(--space-3) var(--space-4);
		background: var(--primary-tint);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.link-bar > div:first-child {
		display: grid;
		gap: 2px;
		min-width: 0;
	}
	.link-bar code {
		overflow-wrap: anywhere;
		font-size: var(--text-sm);
	}
	.link-bar .button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.area-ticks {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 12rem), 1fr));
		gap: var(--space-2);
		margin: 0 0 var(--space-3);
		padding: 0;
		list-style: none;
	}
	.area-ticks label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2.75rem;
		padding: 0 var(--space-3);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.card--moved {
		border-left: 4px solid var(--status-attention, #c98a00);
	}
	.who {
		display: grid;
		grid-template-columns: 6rem minmax(0, 1fr);
		gap: var(--space-3);
	}
	.no-photo {
		display: grid;
		place-content: center;
		width: 6rem;
		height: 6rem;
		color: var(--ink-muted);
		background: var(--surface-subtle);
		border-radius: var(--radius-md);
	}
	.count {
		margin: var(--space-4) 0 var(--space-3);
	}
	.empty {
		margin-top: var(--space-4);
	}
	.who img {
		width: 6rem;
		height: 6rem;
		object-fit: cover;
		background: var(--surface-subtle);
		border-radius: var(--radius-md);
	}
	.who > div {
		display: grid;
		align-content: start;
		gap: 2px;
		overflow-wrap: anywhere;
	}
	.pump {
		font-size: var(--text-xl);
	}
	.muted {
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}
	.moved {
		display: grid;
		gap: var(--space-2);
	}
	.moved p,
	.edit p {
		margin: 0;
	}
	.edit {
		display: grid;
		gap: var(--space-3);
		padding-top: var(--space-3);
		border-top: 1px solid var(--brand-mist);
	}
	.missing {
		margin-top: var(--space-6);
	}
	.missing h2 {
		margin: 0 0 var(--space-3);
		font-size: var(--text-xl);
	}
	.missing ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
		gap: var(--space-2);
		max-height: 26rem;
		margin: 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	.missing li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-3);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.missing li > span {
		display: grid;
		overflow-wrap: anywhere;
	}
	@media (max-width: 40rem) {
		.add-fields {
			grid-template-columns: minmax(0, 1fr);
		}
		.add-fields .photo-pick {
			width: min(100%, 14rem);
			justify-self: center;
		}
		.add-fields--asked {
			display: none;
		}
		.match-faces {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.card-actions {
			display: grid;
			grid-template-columns: 1.4fr 1.1fr 1fr;
		}
		.card-actions .button {
			padding-inline: var(--space-1);
		}
		.match .button {
			width: 100%;
		}
	}
</style>
