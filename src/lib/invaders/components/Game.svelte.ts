import { Color, Scene, Texture } from 'three'

export class Game {
	state = $state<'off' | 'on'>('off')
	arcadeMachineScene = $state<Scene>()
	averageScreenColor = $state(new Color('black'))
	gameTexture = $state<Texture>()
	orbitControls = $state(false)
}

export const game = new Game()
