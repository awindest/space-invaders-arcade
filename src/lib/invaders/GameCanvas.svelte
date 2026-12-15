<!-- src/lib/GameCanvas.svelte -->
<script lang="ts">
	import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three'
	import { game } from '#lib/invaders/components/Game.svelte.ts'

	import { setContext, onMount } from 'svelte'
	import type { CanvasContext } from '#lib/invaders/types.ts'
	// Game audio
	import { Howler } from 'howler'
	import { audioStore } from '#lib/stores/AudioStore.svelte.ts'

	import { gameState, resetGame, commitHighScore } from '#lib/stores/GameStore.svelte.ts'
	import { ParticleSystem } from './ParticleSystem'

	import PlayerSystem from './PlayerSystem.svelte'
	import InvaderSystem from './InvaderSystem.svelte'
	import HUDScreen from '#lib/invaders/components/HUDScreen.svelte'
	import Stars from '#lib/invaders/components/Stars.svelte'
	import InsertCoinScreen from '#lib/invaders/components/InsertCoinScreen.svelte'
	import MenuScreen from '#lib/invaders/components/MenuScreen.svelte'
	import {
		checkFireballCollisions,
		checkMissileCollisions,
		checkFireballVsUfo
	} from './CollisionSystem'
	import UFOSystem from '#lib/invaders/components/UFOSystem.svelte'
	import LevelScreen from '#lib/invaders/components/LevelScreen.svelte'
	import { cLevels } from '#lib/stores/config.svelte.ts'

	let canvas = $state<HTMLCanvasElement | null>(null)
	let ctx = $state<CanvasRenderingContext2D | null>(null)

	// let canvasWidth = $state(typeof window !== 'undefined' ? window.innerWidth : 800)
	// let canvasHeight = $state(typeof window !== 'undefined' ? window.innerHeight : 600)
	const canvasWidth = 1024
	const canvasHeight = 768

	let texture: CanvasTexture | undefined
	let probeCtx: CanvasRenderingContext2D | null = null
	const hsl = { h: 0, s: 0, l: 0 }
	let probeFrame = 0

	let endStartTime = 0
	let endElapsed = 0
	const END_LOCKOUT_MS = 1000 // so a held Space can't instantly restart

	// Systems are plain objects, not reactive
	let stars: Stars
	let insertCoinScreen: InsertCoinScreen
	let menuScreen: MenuScreen
	let hud: HUDScreen
	let levelScreen: LevelScreen

	let levelIntroStartTime = 0
	let levelIntroElapsed = 0

	let player: PlayerSystem
	let invaders: InvaderSystem
	let ufo: UFOSystem

	const particles = new ParticleSystem()

	setContext<CanvasContext>('canvas', {
		get canvas() {
			return canvas
		},
		get ctx() {
			return ctx
		},
		get width() {
			return canvasWidth
		},
		get height() {
			return canvasHeight
		},
		particles
	})
	// Declared BEFORE the $effects so init runs first.
	onMount(() => {
		audioStore.init()
		return () => audioStore.dispose()
	})
	// Mute and background music both track continuous state (whether the
	// player muted, which phase we're in) rather than one-off events, so
	// they're the one part of audio wired reactively — see
	// AudioStore.svelte.ts for why the SFX calls elsewhere aren't.
	// $effect(() => {
	// 	Howler.mute(gameState.muted) // guards against gameState.muted ever being set outside toggleMute()
	// })
	$effect(() => {
		if (game.state === 'off' || gameState.phase === 'win') audioStore.stop('background-music')
		else audioStore.play('background-music')
	})

	$effect(() => {
		if (gameState.phase === 'win') {
			audioStore.stop('background-music')
		} else {
			audioStore.play('background-music')
		}
	})

	let rafId: number
	let lastTime = 0
	let started = false
	let prevPhase = gameState.phase
	let menuStartTime = 0
	let menuElapsed = 0
	const MAX_DT_MS = 50 // a hidden tab pauses rAF; don't let the first frame back be seconds long

	function loop(timestamp: number) {
		try {
			if (!started) {
				lastTime = timestamp
				started = true
			}
			// Logic behind clamping dt - Switch tabs and come back, and dt can be several seconds.
			// Invaders jump, missiles skip past the player, and the bounce of the grid triggers.
			const dt = Math.min(timestamp - lastTime, MAX_DT_MS)
			lastTime = timestamp

			// Edge-detect entering the menu phase (can now be triggered from a
			// click on the Insert Coin button, not just an internal timer) so we
			// know when to start timing its score-reveal sequence.
			if (gameState.phase !== prevPhase) {
				if (gameState.phase === 'menu') {
					menuStartTime = timestamp
					menuElapsed = 0
				}
				if (gameState.phase === 'levelIntro') {
					levelIntroStartTime = timestamp
					levelIntroElapsed = 0
				}
				if (gameState.phase === 'gameover' || gameState.phase === 'win') {
					endStartTime = timestamp
					endElapsed = 0
					commitHighScore()
					audioStore.stop('spaceship-woo-woo')
					audioStore.play(gameState.phase === 'gameover' ? 'game-over' : 'bonus-score')
				}

				prevPhase = gameState.phase
			}

			if (gameState.phase === 'insertCoin') {
				stars.update(dt) // starfield keeps animating behind the screen
			} else if (gameState.phase === 'menu') {
				stars.update(dt)
				menuElapsed = timestamp - menuStartTime
			} else if (gameState.phase === 'levelIntro') {
				stars.update(dt)
				levelIntroElapsed = timestamp - levelIntroStartTime
				if (levelIntroElapsed >= levelScreen.DURATION_MS) {
					gameState.phase = 'playing'
				}
			} else if (gameState.phase === 'playing') {
				update(dt)
			} else if (gameState.phase === 'gameover' || gameState.phase === 'win') {
				stars.update(dt)
				endElapsed = timestamp - endStartTime
			}
			particles.update(dt)

			render(timestamp)
			if (texture) texture.needsUpdate = true
			sampleScreenColor()
		} finally {
			rafId = requestAnimationFrame(loop)
		}
	}

	function update(dt: number) {
		stars.update(dt)
		player.update(dt)
		invaders.update(dt)
		ufo.update(dt)

		// collision checking
		checkFireballCollisions(player, invaders)
		checkMissileCollisions(invaders, player)
		checkFireballVsUfo(player, ufo)

		if (gameState.phase !== 'playing') return // a hit this frame may have ended the game

		if (invaders.getBottomY() >= player.getTopY()) {
			gameState.lives = 0
			gameState.phase = 'gameover'
			return
		}

		if (invaders.getInvaderRects().length === 0) {
			// did we kill 'em all? Then next level.
			if (gameState.level >= cLevels.length) {
				gameState.phase = 'win'
			} else {
				gameState.level += 1
				invaders.reset(canvasWidth)
				ufo.reset(canvasWidth)
				player.clearShots() // no frozen fireballs during the intro
				audioStore.play('start') // reuse the existing "get ready" cue — swap for a dedicated level-up sfx if you add one
				gameState.phase = 'levelIntro'
			}
		}
	}

	function render(timestamp: number) {
		const c = ctx!
		c.fillStyle = '#000'
		c.fillRect(0, 0, canvasWidth, canvasHeight) // was clearRect
		if (game.state === 'off') return // powered down = black screen
		stars.draw() // always behind everything else, in every phase

		if (gameState.phase === 'insertCoin') {
			insertCoinScreen.draw()
			return
		}
		if (gameState.phase === 'menu') {
			menuScreen.draw(timestamp - menuStartTime)
			return
		}
		if (gameState.phase === 'levelIntro') {
			invaders.draw()
			player.draw()
			ufo.draw()
			hud.update()
			particles.draw(c)
			levelScreen.draw(levelIntroElapsed)
			return
		}
		if (gameState.phase === 'gameover' || gameState.phase === 'win') {
			invaders.draw()
			particles.draw(c)
			hud.update()
			player.draw()
			drawEndScreen(c, timestamp)
			return
		}
		if (gameState.phase === 'playing') {
			invaders.draw()
			player.draw()
			hud.update()
			particles.draw(c)
			ufo.draw()
		}
	}
	function sampleScreenColor() {
		if (++probeFrame % 6 !== 0 || !probeCtx || !canvas) return
		probeCtx.drawImage(canvas, 0, 0, 16, 12)
		const d = probeCtx.getImageData(0, 0, 16, 12).data
		let r = 0,
			g = 0,
			b = 0
		const n = d.length / 4
		for (let i = 0; i < d.length; i += 4) {
			r += d[i]
			g += d[i + 1]
			b += d[i + 2]
		}
		game.averageScreenColor.setRGB(r / n / 255, g / n / 255, b / n / 255)
		game.averageScreenColor.getHSL(hsl)
		game.averageScreenColor.setHSL(hsl.h, Math.max(0.4, hsl.s), hsl.l)
	}

	function drawEndScreen(c: CanvasRenderingContext2D, timestamp: number) {
		const won = gameState.phase === 'win'
		c.save()
		c.textAlign = 'center'
		c.textBaseline = 'middle'
		c.fillStyle = won ? '#03FF07' : '#ff0000'
		c.font = '36px beefd'
		c.fillText(won ? 'YOU WIN' : 'GAME OVER', canvasWidth / 2, canvasHeight / 2 - 40)
		c.fillStyle = '#ffffff'
		c.font = '18px beefd'
		c.fillText(
			`SCORE ${String(gameState.score).padStart(6, '0')}`,
			canvasWidth / 2,
			canvasHeight / 2 + 10
		)
		if (endElapsed >= END_LOCKOUT_MS && Math.floor(timestamp / 500) % 2 === 0) {
			c.fillStyle = '#ff0000'
			c.fillText('PRESS SPACE TO PLAY AGAIN', canvasWidth / 2, canvasHeight / 2 + 60)
		}
		c.restore()
	}

	function restart() {
		resetGame() // level = 1 must be set before invaders.reset()
		invaders.reset(canvasWidth)
		ufo.reset(canvasWidth)
		player.reset()
		player.place()
		particles.clear()

		player.armForPlaying()
		audioStore.play('start')
		gameState.phase = 'levelIntro'
	}

	function handleKeydown(e: KeyboardEvent) {
		if (
			e.code === 'Space' &&
			gameState.phase === 'menu' &&
			menuElapsed >= menuScreen.SHIP_REVEAL_MS
		) {
			e.preventDefault()
			audioStore.play('start')
			player.armForPlaying()
			player.place()
			// gameState.phase = 'playing'
			gameState.phase = 'levelIntro'
		}
		if (
			e.code === 'Space' &&
			(gameState.phase === 'gameover' || gameState.phase === 'win') &&
			endElapsed >= END_LOCKOUT_MS
		) {
			e.preventDefault()
			restart()
		}
	}

	onMount(() => {
		canvas!.width = canvasWidth
		canvas!.height = canvasHeight
		ctx = canvas!.getContext('2d')

		// canvas text only uses beefd if something has asked the browser to load it
		document.fonts.load('18px beefd')

		texture = new CanvasTexture(canvas!)
		texture.colorSpace = SRGBColorSpace
		texture.generateMipmaps = false
		texture.minFilter = LinearFilter
		game.gameTexture = texture // ← this is what the arcade screen shows

		const probe = document.createElement('canvas')
		probe.width = 16
		probe.height = 12
		probeCtx = probe.getContext('2d', { willReadFrequently: true })

		stars.reset(canvasWidth, canvasHeight)
		invaders.reset(canvasWidth)

		rafId = requestAnimationFrame(loop)
		return () => {
			cancelAnimationFrame(rafId)
			texture?.dispose()
			game.gameTexture = undefined
		}
	})
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="hidden">
	<canvas bind:this={canvas}>
		<Stars bind:this={stars} />
		<MenuScreen bind:this={menuScreen} />
		<InvaderSystem bind:this={invaders} />
		<PlayerSystem bind:this={player} />
		<UFOSystem bind:this={ufo} />
		<LevelScreen bind:this={levelScreen} />
		<HUDScreen bind:this={hud} />
	</canvas>
	<InsertCoinScreen bind:this={insertCoinScreen} />
</div>
