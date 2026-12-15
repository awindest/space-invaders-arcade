<script lang="ts">
	import Logo from '#lib/invaders/components/Logo.svelte'
	let logo: Logo
	export function draw() {
		logo.draw()
	}
</script>

<Logo bind:this={logo} />
