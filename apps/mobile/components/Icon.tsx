import Svg, { Circle, Path, Rect } from 'react-native-svg'
import { color } from '../lib/theme'

export type IconName = 'today' | 'plan' | 'progress' | 'upload' | 'check' | 'chevron' | 'back' | 'close' | 'play' | 'swap' | 'timer' | 'spark' | 'plus' | 'minus' | 'info' | 'warn' | 'doc' | 'edit' | 'trash' | 'undo' | 'calendar' | 'loop' | 'up' | 'down' | 'user' | 'link' | 'camera' | 'search' | 'library' | 'eye'

export function Icon({ name, size = 22, tint = color.chalk, strokeWidth = 1.8 }: { name: IconName; size?: number; tint?: string; strokeWidth?: number }) {
  const p = { stroke: tint, strokeWidth, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === 'today' && (
        <>
          <Circle cx="12" cy="12" r="8.5" {...p} />
          <Path d="M12 7.5V12l3 2" {...p} />
        </>
      )}
      {name === 'plan' && (
        <>
          <Rect x="3.5" y="3.5" width="7" height="7" rx="2" {...p} />
          <Rect x="13.5" y="3.5" width="7" height="7" rx="2" {...p} />
          <Rect x="3.5" y="13.5" width="7" height="7" rx="2" {...p} />
          <Rect x="13.5" y="13.5" width="7" height="7" rx="2" {...p} />
        </>
      )}
      {name === 'user' && <><Circle cx={12} cy={8} r={4} {...p} /><Path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" {...p} /></>}
      {name === 'link' && <Path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1" {...p} />}
      {name === 'camera' && <><Path d="M4 8h3l2-3h6l2 3h3v11H4z" {...p} /><Circle cx={12} cy={13} r={3.5} {...p} /></>}
      {name === 'progress' && <Path d="M4 20V13M10 20V8M16 20v-5M22 20V4M2 20h20" {...p} />}
      {name === 'upload' && <Path d="M12 16V4m0 0L7 9m5-5 5 5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" {...p} />}
      {name === 'check' && <Path d="m5 12.5 4.5 4.5L19 7.5" {...p} />}
      {name === 'chevron' && <Path d="m9 5 7 7-7 7" {...p} />}
      {name === 'back' && <Path d="m15 5-7 7 7 7" {...p} />}
      {name === 'close' && <Path d="M6 6l12 12M18 6 6 18" {...p} />}
      {name === 'play' && <Path d="M7 4.5v15l12.5-7.5L7 4.5Z" {...p} fill={tint} />}
      {name === 'swap' && <Path d="M7 7h12l-3-3M17 17H5l3 3" {...p} />}
      {name === 'timer' && (
        <>
          <Circle cx="12" cy="13" r="7.5" {...p} />
          <Path d="M12 9.5V13l2.5 1.5M9.5 2.5h5" {...p} />
        </>
      )}
      {name === 'spark' && <Path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" {...p} />}
      {name === 'plus' && <Path d="M12 5v14M5 12h14" {...p} />}
      {name === 'minus' && <Path d="M5 12h14" {...p} />}
      {name === 'info' && (
        <>
          <Circle cx="12" cy="12" r="8.5" {...p} />
          <Path d="M12 11v5M12 8v.01" {...p} />
        </>
      )}
      {name === 'warn' && <Path d="M12 4 2.5 20h19L12 4Zm0 6v4m0 3v.01" {...p} />}
      {name === 'edit' && <Path d="M4 20h4L19 9l-4-4L4 16v4Zm9-13 4 4" {...p} />}
      {name === 'trash' && <Path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" {...p} />}
      {name === 'undo' && <Path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3" {...p} />}
      {name === 'calendar' && <Path d="M4 6h16v14H4V6Zm0 4h16M8 3v4M16 3v4" {...p} />}
      {name === 'loop' && <Path d="M17 2l3 3-3 3M20 5H8a4 4 0 0 0-4 4v1M7 22l-3-3 3-3M4 19h12a4 4 0 0 0 4-4v-1" {...p} />}
      {name === 'up' && <Path d="m6 15 6-6 6 6" {...p} />}
      {name === 'down' && <Path d="m6 9 6 6 6-6" {...p} />}
      {name === 'search' && <><Circle cx={11} cy={11} r={6.5} {...p} /><Path d="m20 20-4.2-4.2" {...p} /></>}
      {name === 'library' && <Path d="M12 6.5C9.6 5 6.6 4.6 4 5.3v13.4c2.6-.7 5.6-.3 8 1.2 2.4-1.5 5.4-1.9 8-1.2V5.3c-2.6-.7-5.6-.3-8 1.2Zm0 0v13.4" {...p} />}
      {name === 'eye' && <><Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" {...p} /><Circle cx={12} cy={12} r={3} {...p} /></>}
      {name === 'doc' && <Path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6M9 17h4" {...p} />}
    </Svg>
  )
}
