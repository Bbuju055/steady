import type { Exercise } from '../lib/api'
import { figureFor, useFigures } from '../lib/figures'
import { Figure3D, type FigureTurn } from './figure3d/Figure3D'

/** True when this exercise has a reviewed 3D demo. Without one we show cues only, never a guess. */
export function hasVisual(exercise: Pick<Exercise, 'slug'> | null | undefined) {
  return !!figureFor(exercise?.slug)
}

export function ExerciseVisual({ exercise, height, playing = true, onReady, turn }: { exercise: Pick<Exercise, 'slug'>; height: number; playing?: boolean; onReady?: () => void; turn?: FigureTurn }) {
  const specs = useFigures((s) => s.specs)
  const spec = figureFor(exercise.slug, specs)
  return spec ? <Figure3D spec={spec} height={height} playing={playing} onReady={onReady} turn={turn} /> : null
}
