<script lang="ts">
	// One choice from a long list on a phone: a search box over a short scrolling list of radio
	// rows, grouped (a plant's pumps, an Area's plants). The chosen row stays on top of the list so
	// it is never lost while searching. Submits as a normal form field (`name`).
	type Item = { id: string; label: string; sub?: string | null; group?: string | null };
	let {
		items,
		name,
		legend,
		value = $bindable(''),
		placeholder = 'Search',
		required = true,
		testId = 'pick'
	}: {
		items: Item[];
		name: string;
		legend: string;
		value?: string;
		placeholder?: string;
		required?: boolean;
		testId?: string;
	} = $props();

	let search = $state('');
	const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
	const shown = $derived.by(() => {
		const words = search.split(/\s+/).map(plain).filter(Boolean);
		const hits = items.filter((item) =>
			words.every((w) => plain(`${item.label} ${item.sub ?? ''} ${item.group ?? ''}`).includes(w))
		);
		const chosen = items.find((item) => item.id === value);
		return chosen && !hits.includes(chosen) ? [chosen, ...hits] : hits;
	});
	const groups = $derived.by(() => {
		const out: { key: string; group: string; items: Item[] }[] = [];
		for (const item of shown.slice(0, 60)) {
			const group = item.group ?? '';
			const last = out.at(-1);
			if (last && last.group === group) last.items.push(item);
			else out.push({ key: `${out.length}-${group}`, group, items: [item] });
		}
		return out;
	});
</script>

<fieldset class="pick" data-testid={testId}>
	<legend>{legend}</legend>
	{#if items.length > 6}
		<input
			class="pick__search"
			type="search"
			bind:value={search}
			{placeholder}
			aria-label={`${legend}: ${placeholder}`}
			autocomplete="off"
			data-testid={`${testId}-search`}
		/>
	{/if}
	<div class="pick__list">
		{#each groups as block (block.key)}
			{#if block.group}<p class="pick__group">{block.group}</p>{/if}
			{#each block.items as item (item.id)}
				<label class="pick__row" class:pick__row--chosen={item.id === value}>
					<input
						type="radio"
						{name}
						value={item.id}
						bind:group={value}
						{required}
						data-testid={`${testId}-option`}
					/>
					<span>
						<strong>{item.label}</strong>
						{#if item.sub}<small>{item.sub}</small>{/if}
					</span>
				</label>
			{/each}
		{:else}
			<p class="pick__none">Nothing found. Try another word.</p>
		{/each}
	</div>
</fieldset>

<style>
	.pick {
		display: grid;
		gap: var(--space-2);
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.pick legend {
		margin-bottom: var(--space-1);
		font-size: var(--text-sm);
		font-weight: 600;
	}
	.pick__search {
		min-height: 2.75rem;
		padding: 0 var(--space-3);
		border: 1px solid var(--brand-steel);
		border-radius: var(--radius-md);
		font-size: var(--text-base);
	}
	.pick__list {
		display: grid;
		gap: var(--space-1);
		max-height: 16rem;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-1);
		background: var(--surface-subtle);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
	}
	.pick__group {
		margin: var(--space-2) var(--space-1) 0;
		color: var(--ink-muted);
		font-size: var(--text-xs);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.pick__row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 2.75rem;
		padding: var(--space-1) var(--space-2);
		background: var(--brand-white);
		border: 1px solid var(--brand-mist);
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	.pick__row--chosen {
		background: var(--primary-tint);
		border-color: var(--brand-teal);
	}
	.pick__row input {
		flex: none;
		width: 1.25rem;
		height: 1.25rem;
		accent-color: var(--brand-teal);
	}
	.pick__row span {
		display: grid;
		min-width: 0;
	}
	.pick__row small {
		color: var(--ink-muted);
		font-size: var(--text-xs);
	}
	.pick__none {
		margin: var(--space-2);
		color: var(--ink-muted);
		font-size: var(--text-sm);
	}
</style>
