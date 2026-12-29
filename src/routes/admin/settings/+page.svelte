<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { formatDate, formatDateTime } from '$lib/date';
	let { data, form } = $props();
	// Ticked areas first, so the ones that get the email are seen without scrolling.
	const pickOrder = $derived(
		[...data.digestAreas].sort((a, b) => Number(b.digest_enabled) - Number(a.digest_enabled))
	);
	// "Mon, 2 Nov 2026" for a YYYY-MM-DD day.
	function humanDay(value: string) {
		return new Intl.DateTimeFormat('en-GB', {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		})
			.format(new Date(`${value}T00:00:00Z`))
			.replace(/^(\w+) /, '$1, ')
			.replace('Sept', 'Sep');
	}
	const nextDay = (value: string) =>
		new Date(Date.parse(`${value}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
	// CC by area: 5 areas before anything is typed (ticked first, then A to Z), the 4 best
	// matches while typing (names starting with the text first).
	let areaQuery = $state('');
	const shownAreas = $derived.by(() => {
		const q = areaQuery.trim().toLowerCase();
		if (!q) return pickOrder.slice(0, 5);
		const starts = pickOrder.filter((a) => a.name.toLowerCase().startsWith(q));
		const contains = pickOrder.filter(
			(a) => !a.name.toLowerCase().startsWith(q) && a.name.toLowerCase().includes(q)
		);
		return [...starts, ...contains].slice(0, 4);
	});
	// Location check: ticked areas first, like the attendance email areas.
	const locationOrder = $derived(
		[...data.digestAreas].sort((a, b) => Number(b.location_check) - Number(a.location_check))
	);
	const locationAreas = $derived(
		data.digestAreas.filter((area) => area.location_check).map((area) => area.name)
	);
	const gangOrder = $derived(
		[...data.digestAreas].sort((a, b) => Number(b.gangs) - Number(a.gangs))
	);
	const englishOrder = $derived(
		[...data.digestAreas].sort((a, b) => Number(a.english) - Number(b.english))
	);
	const englishAreas = $derived(
		data.digestAreas.filter((area) => !area.english).map((area) => area.name)
	);
	const gangAreas = $derived(
		data.digestAreas.filter((area) => area.gangs).map((area) => area.name)
	);
	const enabledAreas = $derived(
		data.digestAreas.filter((area) => area.digest_enabled).map((area) => area.name)
	);

	const sourceLabel = { admin: 'Set here', env: 'From server env', default: 'Default' } as const;
	const actionLabel: Record<string, string> = {
		update_settings: 'Changed settings',
		reset_settings: 'Reset settings',
		set_fraud_check: 'Switched fraud check',
		set_test_mode: 'Switched test mode',
		set_approval_email: 'Switched location approval emails',
		set_location_hold: 'Changed the location GPS wait',
		update_digest_cc: 'Changed attendance email copies',
		update_digest_areas: 'Changed attendance email areas',
		update_location_areas: 'Changed location check areas',
		update_gang_areas: 'Changed pump gang areas',
		set_same_day_fraud: 'Switched the same-day fraud check',
		update_area_cc: 'Changed an area CC',
		business_head_assign: 'Gave a plant to a business head',
		business_head_unassign: 'Took a plant from a business head',
		business_head_remove: 'Removed a business head',
		business_head_import: 'Uploaded the business heads list',
		delete_session: 'Deleted a session',
		clear_pump_attendance: 'Cleared pump data',
		clear_test_attendance: 'Cleared test records'
	};

	function hoursAndMinutes(minutes: number) {
		const h = Math.floor(minutes / 60);
		const m = minutes % 60;
		return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
	}
</script>

<svelte:head><title>Settings | Face Attendance</title></svelte:head>

<div class="page">
	<header class="page-header">
		<div class="page-header__copy">
			<p class="eyebrow">Administration</p>
			<h1>Attendance settings</h1>
			<p>
				Timing rules for pairing shift start and shift end photos. Changes apply to the next
				submission.
			</p>
		</div>
	</header>

	{#if form?.message && !form?.formKind}
		<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
	{/if}

	<section class="surface surface--padded section" aria-labelledby="timing-heading">
		<h2 id="timing-heading">Shift start and end timing</h2>
		<form method="POST" action="?/save" class="settings-form">
			<label class="field">
				<span>Minimum gap before shift end (minutes)</span>
				<input
					name="evening_min_gap_minutes"
					type="number"
					inputmode="numeric"
					min={data.limits.evening_min_gap_minutes.min}
					max={data.limits.evening_min_gap_minutes.max}
					step="1"
					required
					value={data.settings.evening_min_gap_minutes.value}
				/>
				<small>
					Now {hoursAndMinutes(data.settings.evening_min_gap_minutes.value)} ({sourceLabel[
						data.settings.evening_min_gap_minutes.source
					]}). Production rule: {hoursAndMinutes(data.defaults.evening_min_gap_minutes)}.
				</small>
			</label>
			<label class="field">
				<span>Auto-close open shift after (hours)</span>
				<input
					name="evening_pairing_window_hours"
					type="number"
					inputmode="numeric"
					min={data.limits.evening_pairing_window_hours.min}
					max={data.limits.evening_pairing_window_hours.max}
					step="1"
					required
					value={data.settings.evening_pairing_window_hours.value}
				/>
				<small>
					Now {data.settings.evening_pairing_window_hours.value} h ({sourceLabel[
						data.settings.evening_pairing_window_hours.source
					]}). After this, a shift with no end closes as start only and the next photo starts a new
					shift. The pump can also press End session once the gap has passed. Default: {data
						.defaults.evening_pairing_window_hours} h.
				</small>
			</label>
			<div class="settings-actions">
				<button type="submit" class="button button--primary">Save settings</button>
			</div>
		</form>
		<form method="POST" action="?/reset" class="reset-form">
			<button type="submit" class="button button--secondary">Reset to production defaults</button>
		</form>
		{#if data.settings.evening_min_gap_minutes.value < data.defaults.evening_min_gap_minutes}
			<p class="alert alert--error" role="status">
				The shift end gap is below the 9-hour production rule. Reset it before real attendance
				starts.
			</p>
		{/if}
	</section>

	<section
		class="surface surface--padded section"
		aria-labelledby="digest-heading"
		data-testid="digest-cc-section"
	>
		<h2 id="digest-heading">Daily attendance email</h2>
		<p class="supporting-text">
			Every morning at 9 am, one email per ticked area with the attendance of the day before: full
			shift, start only and end only for every Active and Idle pump (set at Pump status), an Active
			pump with no one counted in red (an Idle pump has no work, so it is not), and each missed day
			request with its reason and where it stands. It goes to the admins and the area's monitors,
			with a copy to everyone on the global CC, the area's own CC, and the business heads, business
			managers and plant managers of its plants, and no one else. It also counts, per plant manager,
			the shift starts sent away from the pump that still wait for their approval.
		</p>
		{#if data.digestFirstDay}
			<p class="supporting-text" data-testid="digest-first">
				First email: <strong>{humanDay(nextDay(data.digestFirstDay))}, 9 am</strong>, about
				{humanDay(data.digestFirstDay)}. No email is sent for an earlier day.
			</p>
		{/if}
		{#if form?.formKind === 'digest' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<form method="POST" action="?/digestAreas" class="digest-form" data-testid="digest-areas">
			<fieldset class="area-picks">
				<legend>Send for these areas</legend>
				<div class="area-list">
					{#each pickOrder as area (area.id)}
						<label class="area-pick"
							><input type="checkbox" name="area" value={area.id} checked={area.digest_enabled} />
							{area.name}</label
						>
					{/each}
				</div>
			</fieldset>
			<p class="supporting-text" data-testid="digest-areas-now">
				{#if enabledAreas.length}Goes out now for: <strong>{enabledAreas.join(', ')}</strong
					>.{:else}<strong>No area is ticked, so no attendance email goes out.</strong>{/if}
			</p>
			<div class="settings-actions">
				<button type="submit" class="button button--primary">Save areas</button>
			</div>
		</form>
		<div class="cc-block" data-testid="digest-cc">
			<h3 class="cc-title">Global CC, every area ({data.digestCc.length})</h3>
			{#if form?.formKind === 'digest-cc' && form?.message}
				<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
			{/if}
			{#if data.digestCc.length}
				<ul class="cc-list">
					{#each data.digestCc as email (email)}
						<li>
							<span class="cc-email">{email}</span>
							<form method="POST" action="?/removeDigestCc">
								<input type="hidden" name="email" value={email} />
								<button
									type="submit"
									class="button button--secondary cc-remove"
									aria-label="Remove {email}">Remove</button
								>
							</form>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="supporting-text"><strong>No one is copied.</strong></p>
			{/if}
			<form method="POST" action="?/addDigestCc" class="cc-add">
				<label class="field">
					<span>Add to CC (several at once: put a comma between them)</span>
					<input
						name="cc"
						type="text"
						inputmode="email"
						autocomplete="off"
						placeholder="name@rdc.in"
						data-testid="digest-cc-add"
					/>
				</label>
				<button type="submit" class="button button--primary">Add</button>
			</form>
		</div>
		<div class="cc-block recipients" data-testid="area-cc">
			<h3 class="cc-title">CC by area</h3>
			<p class="supporting-text">
				Copied on that area's email only, beside the global CC. The email goes to admins and the
				area's monitors; each card also shows who is copied from the area's plants: business heads (<a
					href={resolve('/admin/business-heads')}>Business heads</a
				>), business managers (<a href={resolve('/admin/business-managers')}>Business managers</a>)
				and plant managers (<a href={resolve('/admin/plant-managers')}>Plant managers</a>).
			</p>
			<label class="field">
				<span>Search for an area</span>
				<input
					type="search"
					bind:value={areaQuery}
					placeholder="Type an area name"
					autocomplete="off"
					data-testid="area-cc-search"
				/>
			</label>
			<p class="supporting-text muted" data-testid="area-cc-count">
				{#if areaQuery.trim()}
					{shownAreas.length
						? `Best ${shownAreas.length === 1 ? 'match' : `${shownAreas.length} matches`} for "${areaQuery.trim()}".`
						: `No area matches "${areaQuery.trim()}".`}
				{:else}
					Showing {shownAreas.length} of {pickOrder.length} areas, ticked ones first. Type to find another.
				{/if}
			</p>
			<ul class="area-recipients">
				{#each shownAreas as area (area.id)}
					<li class="area-card" data-testid="digest-area" data-area={area.name}>
						<p class="area-card__head">
							<strong>{area.name}</strong>
							{#if !area.digest_enabled}<span class="muted">Not ticked above: no email</span>{/if}
						</p>
						<div class="who" data-testid="digest-area-cc">
							<span class="who__label">CC for {area.name} ({area.cc.length}):</span>
							{#if area.cc.length}
								<ul class="cc-list">
									{#each area.cc as email (email)}
										<li>
											<span class="cc-email">{email}</span>
											<form method="POST" action="?/removeAreaCc" use:enhance>
												<input type="hidden" name="area" value={area.id} />
												<input type="hidden" name="email" value={email} />
												<button
													type="submit"
													class="button button--secondary cc-remove"
													aria-label="Remove {email} from {area.name}">Remove</button
												>
											</form>
										</li>
									{/each}
								</ul>
							{:else}<span class="muted">No one yet.</span>{/if}
						</div>
						{#if form?.formKind === 'area-cc' && form?.areaId === area.id && form?.message}
							<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
						{/if}
						<form method="POST" action="?/addAreaCc" class="cc-add" use:enhance>
							<input type="hidden" name="area" value={area.id} />
							<label class="field">
								<span>Add to CC for {area.name}</span>
								<input
									name="email"
									type="text"
									inputmode="email"
									autocomplete="off"
									placeholder="name@rdc.in"
									data-testid="area-cc-add"
								/>
							</label>
							<button type="submit" class="button button--primary">Add</button>
						</form>
						<p class="who" data-testid="digest-area-heads">
							<span class="who__label">CC, business heads:</span>
							{#if area.heads.length}
								{area.heads.map((m) => `${m.name} (${m.email})`).join(', ')}
							{:else}<span class="muted">none</span>{/if}
						</p>
						<p class="who" data-testid="digest-area-managers">
							<span class="who__label">CC, business managers:</span>
							{#if area.managers.length}
								{area.managers.map((m) => `${m.name} (${m.email})`).join(', ')}
							{:else}<span class="muted">none</span>{/if}
						</p>
						<p class="who" data-testid="digest-area-plant-managers">
							<span class="who__label">CC, plant managers:</span>
							{#if area.plant_managers.length}
								{area.plant_managers.map((m) => `${m.name} (${m.email})`).join(', ')}
							{:else}<span class="muted">none</span>{/if}
						</p>
					</li>
				{/each}
			</ul>
		</div>
	</section>

	<section
		class="surface surface--padded section"
		aria-labelledby="approval-email-heading"
		data-testid="approval-email-section"
	>
		<h2 id="approval-email-heading">Location check and approval email</h2>
		<p class="supporting-text">
			In a ticked area, a shift start photo sent more than 100 m from the pump (or when the pump GPS
			gives no position) is held. First the system watches the pump GPS for the minutes set below:
			if the pump shows up at the photo spot, the start is approved by itself. If not, the plant's
			plant managers and the area's monitors are asked on their Approvals page and by an email with
			Approve and Reject buttons. A phone that shared no location is asked at once. The approval
			works with or without the email.
		</p>
		{#if form?.formKind === 'location-areas' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<form
			method="POST"
			action="?/locationAreas"
			class="digest-form"
			data-testid="location-areas"
			use:enhance
		>
			<fieldset class="area-picks">
				<legend>Check the shift start location in these areas</legend>
				<div class="area-list">
					{#each locationOrder as area (area.id)}
						<label class="area-pick"
							><input type="checkbox" name="area" value={area.id} checked={area.location_check} />
							{area.name}</label
						>
					{/each}
				</div>
			</fieldset>
			<p class="supporting-text" data-testid="location-areas-now">
				{#if locationAreas.length}Location check is on for: <strong
						>{locationAreas.join(', ')}</strong
					>.{:else}<strong>No area checks the shift start location.</strong>{/if}
			</p>
			<button type="submit" class="button button--primary">Save areas</button>
		</form>
		{#if form?.formKind === 'location-hold' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<form
			method="POST"
			action="?/locationHold"
			class="hold-form"
			data-testid="location-hold"
			use:enhance
		>
			<label class="field"
				><span>Watch the pump GPS for (minutes) before asking</span><input
					name="minutes"
					type="number"
					inputmode="numeric"
					min="0"
					max={data.locationHoldMax}
					step="1"
					required
					value={data.locationHoldMinutes}
				/></label
			>
			<button type="submit" class="button button--secondary">Save wait</button>
		</form>
		{#if form?.formKind === 'approval-email' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<p class="supporting-text" data-testid="approval-email-state">
			Approval emails are <strong>{data.approvalEmailOn ? 'on' : 'off'}</strong>.
		</p>
		<form method="POST" action="?/approvalEmail" class="settings-actions">
			<input type="hidden" name="on" value={data.approvalEmailOn ? 'false' : 'true'} />
			<button type="submit" class="button button--secondary">
				{data.approvalEmailOn ? 'Turn approval emails off' : 'Turn approval emails on'}
			</button>
		</form>
	</section>

	<section
		class="surface surface--padded section"
		aria-labelledby="gangs-heading"
		data-testid="gangs-section"
	>
		<h2 id="gangs-heading">Pump gangs</h2>
		<p class="supporting-text">
			In a ticked area, gangs are recognised from faces: a shift goes to the gang most of its faces
			belong to, and a new gang is made from its first shift photo. A worker seen at another pump of
			the area is linked by face (a close call is asked as "Same person?"). Plant managers can mark
			"2 gangs today" on the pump status page. Only the shift start is checked for location; the
			shift end is never checked. An area left unticked works exactly as before.
		</p>
		{#if form?.formKind === 'gang-areas' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<form
			method="POST"
			action="?/gangAreas"
			class="digest-form"
			data-testid="gang-areas"
			use:enhance
		>
			<fieldset class="area-picks">
				<legend>Run pump gangs in these areas</legend>
				<div class="area-list">
					{#each gangOrder as area (area.id)}
						<label class="area-pick"
							><input type="checkbox" name="area" value={area.id} checked={area.gangs} />
							{area.name}</label
						>
					{/each}
				</div>
			</fieldset>
			<p class="supporting-text" data-testid="gang-areas-now">
				{#if gangAreas.length}Gangs are on for: <strong>{gangAreas.join(', ')}</strong
					>.{:else}<strong>No area runs gangs.</strong>{/if}
			</p>
			<button type="submit" class="button button--primary">Save areas</button>
		</form>

		<h3 class="cc-title fraud-title">Same-day fraud check</h3>
		<p class="supporting-text">
			When on, a face already counted at another pump of the same area that day is flagged as fraud
			and not counted. When off, that worker is counted once for the day.
		</p>
		{#if form?.formKind === 'same-day-fraud' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<p class="supporting-text" data-testid="same-day-fraud-state">
			The same-day fraud check is <strong>{data.sameDayFraudOn ? 'on' : 'off'}</strong>.
		</p>
		<form method="POST" action="?/sameDayFraud" class="settings-actions" use:enhance>
			<input type="hidden" name="on" value={data.sameDayFraudOn ? 'false' : 'true'} />
			<button type="submit" class="button button--secondary" data-testid="same-day-fraud-toggle">
				{data.sameDayFraudOn ? 'Turn the fraud check off' : 'Turn the fraud check on'}
			</button>
		</form>
	</section>

	<section
		class="surface surface--padded section"
		aria-labelledby="pump-language-heading"
		data-testid="pump-language-section"
	>
		<h2 id="pump-language-heading">Pump screen language</h2>
		<p class="supporting-text">
			Pump screens open in Hindi. In a ticked area they open in English instead. The operator can
			still switch with the EN / हिंदी button, and that phone keeps the choice.
		</p>
		{#if form?.formKind === 'pump-language' && form?.message}
			<p class:alert--error={!form.success} class="alert" role="status">{form.message}</p>
		{/if}
		<form
			method="POST"
			action="?/pumpLanguageAreas"
			class="digest-form"
			data-testid="pump-language-areas"
			use:enhance
		>
			<fieldset class="area-picks">
				<legend>Open pump screens in Hindi in these areas</legend>
				<div class="area-list">
					{#each englishOrder as area (area.id)}
						<label class="area-pick"
							><input type="checkbox" name="area" value={area.id} checked={!area.english} />
							{area.name}</label
						>
					{/each}
				</div>
			</fieldset>
			<p class="supporting-text" data-testid="pump-language-now">
				{#if englishAreas.length}Hindi for: <strong>{englishAreas.join(', ')}</strong>. Every other
					area opens in English.{:else}<strong>Every pump screen opens in English.</strong>{/if}
			</p>
			<button type="submit" class="button button--primary">Save areas</button>
		</form>
	</section>

	<section
		class="surface surface--padded section"
		aria-labelledby="test-mode-heading"
		data-testid="test-mode-section"
	>
		<h2 id="test-mode-heading">Test mode</h2>
		<p class="supporting-text">
			For testing with the same few people at several pumps. While test mode is on, the cross-pump
			fraud check is off (the same person can be counted at two pumps) and fraud alert and location
			approval emails are not sent, only logged. Password reset emails still go out. Every admin
			page shows a red banner until it is turned off. Turn it off before real attendance starts.
		</p>
		<form
			method="POST"
			action="?/testMode"
			class="test-mode-form"
			onsubmit={(event) => {
				if (
					!data.testMode.on &&
					!confirm(
						'Turn test mode on? The fraud check stops and alert emails are not sent until it is turned off.'
					)
				)
					event.preventDefault();
			}}
		>
			<p>
				Test mode:
				<strong data-testid="test-mode-state">{data.testMode.on ? 'On' : 'Off'}</strong>
				{#if data.testMode.on && data.testMode.since}
					<span class="test-mode-since"
						>since {formatDateTime(data.testMode.since)}{#if data.testMode.by}
							by {data.testMode.by}{/if}</span
					>
				{/if}
			</p>
			<input type="hidden" name="on" value={data.testMode.on ? 'false' : 'true'} />
			<button
				type="submit"
				class={data.testMode.on ? 'button button--primary' : 'button button--secondary'}
			>
				{data.testMode.on ? 'Turn test mode off' : 'Turn test mode on'}
			</button>
		</form>
	</section>

	<section class="surface surface--padded section" aria-labelledby="audit-heading">
		<h2 id="audit-heading">Admin audit log</h2>
		<p class="supporting-text">Latest 25 setting changes and deletions.</p>
		{#if data.auditLog.length}
			<div class="table-wrap">
				<table class="data-table">
					<thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Details</th></tr></thead>
					<tbody>
						{#each data.auditLog as entry (entry.id)}
							<tr>
								<td>{formatDate(entry.created_at)}</td>
								<td>{entry.admin_email ?? '—'}</td>
								<td>{actionLabel[entry.action] ?? entry.action}</td>
								<td><code>{JSON.stringify(entry.details)}</code></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<p class="supporting-text">Nothing recorded yet.</p>
		{/if}
	</section>
</div>

<style>
	.area-picks {
		margin: 0;
		padding: 0;
		border: 0;
	}
	/* Every area fits in a short scroll box; the ticked ones come first. */
	.area-list {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
		column-gap: var(--space-3);
		max-height: 15rem;
		overflow-y: auto;
		padding: var(--space-1) var(--space-2);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.area-picks legend {
		margin-bottom: var(--space-2);
		font-weight: 600;
	}
	.area-pick {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		min-height: 2.75rem;
		overflow-wrap: anywhere;
	}
	.cc-block {
		display: grid;
		gap: var(--space-3);
		max-width: 36rem;
	}
	.cc-title {
		margin: 0;
		font-size: 1rem;
	}
	.cc-list {
		display: grid;
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.cc-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-1) var(--space-1) var(--space-1) var(--space-3);
	}
	.cc-list li + li {
		border-top: 1px solid var(--brand-mist);
	}
	.cc-email {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.cc-remove {
		flex-shrink: 0;
	}
	.recipients {
		margin-top: var(--space-5);
	}
	/* One card per area, ticked first, in a bounded scroll box. */
	.area-recipients {
		display: grid;
		gap: var(--space-3);
		margin: 0;
		padding: 0;
		list-style: none;
		max-height: 36rem;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.area-card {
		display: grid;
		gap: var(--space-2);
		padding: var(--space-3);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
		min-width: 0;
	}
	.area-card__head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-1) var(--space-2);
		margin: 0;
	}
	.who {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		overflow-wrap: anywhere;
	}
	.who__label {
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.muted {
		color: var(--ink-muted);
	}
	.cc-add {
		display: flex;
		align-items: flex-end;
		gap: var(--space-2);
	}
	.cc-add .field {
		flex: 1;
		min-width: 0;
	}
	.area-pick input {
		flex-shrink: 0;
		width: 1.25rem;
		height: 1.25rem;
	}
	.settings-form,
	.digest-form {
		display: grid;
		gap: var(--space-4);
		max-width: 36rem;
	}
	.field {
		display: grid;
		gap: var(--space-1);
	}
	.field small {
		color: var(--ink-muted);
	}
	.test-mode-form {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}
	.test-mode-form p {
		margin: 0;
	}
	.test-mode-since {
		color: var(--ink-muted);
	}
	.reset-form {
		margin-top: var(--space-3);
	}
	code {
		font-size: var(--text-sm);
		word-break: break-word;
	}
	.hold-form {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: var(--space-3);
		margin: var(--space-4) 0;
	}
	.hold-form .field {
		max-width: 22rem;
	}
	.fraud-title {
		margin-top: var(--space-6);
	}
</style>
