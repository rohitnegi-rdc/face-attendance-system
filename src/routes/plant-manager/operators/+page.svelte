<script lang="ts">
	import OperatorsPage from '$lib/components/OperatorsPage.svelte';

	let { data, form } = $props();
</script>

<svelte:head><title>Operators | Face Attendance</title></svelte:head>

<OperatorsPage {data} {form} base="plant-manager" />
