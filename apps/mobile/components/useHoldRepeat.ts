import { useEffect, useRef } from 'react'
import { tap } from './ui'

/**
 * Press and hold to repeat a step, speeding up the longer you hold: 45 to 90 lb is one hold,
 * not nine taps. Spread the result onto a Press: a tap still steps once through onPress.
 */
export function useHoldRepeat(step: () => void) {
  const latest = useRef(step)
  latest.current = step
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => stop, [])

  return {
    delayLongPress: 320,
    onLongPress: () => {
      let n = 0
      const run = () => {
        latest.current()
        tap('light')
        n += 1

        timer.current = setTimeout(run, Math.max(55, 160 - n * 12))
      }
      run()
    },
    onPressOut: stop,
  }
}
