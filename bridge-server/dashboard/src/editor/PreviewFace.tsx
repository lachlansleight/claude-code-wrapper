import { useEffect, useRef } from 'react'
import type { FrameController } from '../face-engine/frameController'

/**
 * The preset's face, drawn live by the session's engine, for the pages that
 * have no stage of their own. It rests at the middle of the mood plane
 * unless the page plays something on it.
 */
export function PreviewFace(props: { fc: FrameController }): JSX.Element {
  const { fc } = props
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (!canvas.current) return
    fc.setStaticMode(false)
    fc.setVerbTimelinePreview(null)
    fc.setBlendVerbPreview(null)
    fc.setBlendMode(true)
    fc.setBlendVA(0, 0.5)
    fc.start(canvas.current)
    return () => {
      fc.setBlendVerbPreview(null)
      fc.stop()
    }
  }, [fc])
  return (
    <div className="mx-auto w-full max-w-[240px] rounded-full border-4 border-face-border bg-black">
      <canvas ref={canvas} width={360} height={360} className="block aspect-square w-full rounded-full" />
    </div>
  )
}
