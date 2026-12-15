<script lang="ts">
	import { interactivity } from '@threlte/extras'
	import ArcadeScene from '#lib/arcade/Scene.svelte'
	import CustomRendering from '#lib/Renderer.svelte'

	interactivity()
</script>

<CustomRendering />
<ArcadeScene />
