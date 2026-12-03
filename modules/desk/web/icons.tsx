// The desk's line icons, drawn like the engine's (24 grid, 1.7 stroke).
import type { ReactNode, SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: P & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const IconToday = (p: P) => (<Svg {...p}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8.5 3v4M15.5 3v4" /></Svg>);
export const IconBulb = (p: P) => (<Svg {...p}><path d="M9 18h6M10 21.5h4" /><path d="M12 2.5a6.5 6.5 0 00-3.8 11.8c.6.5.8 1.1.8 1.9V17h6v-.8c0-.8.3-1.4.8-1.9A6.5 6.5 0 0012 2.5z" /></Svg>);
export const IconSidebar = (p: P) => (<Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="3" /><path d="M9.5 4.5v15" /></Svg>);
export const IconSettings = (p: P) => (<Svg {...p}><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></Svg>);
export const IconHeadset = (p: P) => (<Svg {...p}><path d="M3.5 14v-2a8.5 8.5 0 0117 0v2" /><path d="M20.5 14v3a2 2 0 01-2 2H17v-6h3.5zM3.5 14v3a2 2 0 002 2H7v-6H3.5z" /></Svg>);
export const IconCode = (p: P) => (<Svg {...p}><path d="M16 18l6-6-6-6M8 6l-6 6 6 6" /></Svg>);
export const IconChart = (p: P) => (<Svg {...p}><path d="M4 20V11M10 20V5M16 20v-7M21 20H3" /></Svg>);
export const IconUsers = (p: P) => (<Svg {...p}><circle cx="9" cy="8" r="3.6" /><path d="M2.5 21a6.5 6.5 0 0113 0M16 4.3a3.6 3.6 0 010 7.2M21.5 21a6.5 6.5 0 00-4.5-6.2" /></Svg>);
export const IconInbox = (p: P) => (<Svg {...p}><path d="M21.5 12.5h-6l-2 3h-3l-2-3h-6" /><path d="M5.6 5h12.8l3.1 7.5V18a2 2 0 01-2 2H4.5a2 2 0 01-2-2v-5.5z" /></Svg>);
export const IconFolder = (p: P) => (<Svg {...p}><path d="M3.5 7a2 2 0 012-2h4l2 2.5h7a2 2 0 012 2V17a2 2 0 01-2 2h-13a2 2 0 01-2-2z" /></Svg>);
export const IconChevronDown = (p: P) => (<Svg {...p}><path d="M6 9l6 6 6-6" /></Svg>);
export const IconChevronLeft = (p: P) => (<Svg {...p}><path d="M15 6l-6 6 6 6" /></Svg>);
export const IconChevronRight = (p: P) => (<Svg {...p}><path d="M9 6l6 6-6 6" /></Svg>);
export const IconChevronUp = (p: P) => (<Svg {...p}><path d="M18 15l-6-6-6 6" /></Svg>);
export const IconChevronsLeft = (p: P) => (<Svg {...p}><path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" /></Svg>);
export const IconChevronsRight = (p: P) => (<Svg {...p}><path d="M13 17l5-5-5-5M6 17l5-5-5-5" /></Svg>);
export const IconThumb = (p: P) => (<Svg {...p}><path d="M7 10.5v10M14.5 5.5l-1 5h5.8a2 2 0 011.9 2.6l-2.1 6.5a2 2 0 01-1.9 1.4H7v-10.5l3.9-7.7a2 2 0 013.6 2.7z" /></Svg>);
export const IconEyeOff = (p: P) => (<Svg {...p}><path d="M3 3l18 18M10.6 6.1A9.6 9.6 0 0112 6c5.5 0 9 6 9 6a16.5 16.5 0 01-2.5 3.3M6.5 6.6C4.2 8.1 3 12 3 12s3.5 6 9 6a9 9 0 004.3-1.1" /><path d="M9.9 9.9a3 3 0 004.2 4.2" /></Svg>);
export const IconExpand = (p: P) => (<Svg {...p}><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></Svg>);
export const IconShrink = (p: P) => (<Svg {...p}><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></Svg>);
export const IconOut = (p: P) => (<Svg {...p}><path d="M15 3h6v6M10 14L21 3M18 13.5V19a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h5.5" /></Svg>);
export const IconCheck = (p: P) => (<Svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>);
export const IconCheckCircle = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M8 12.3l2.7 2.7L16 9.5" /></Svg>);
export const IconClock = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>);
export const IconQuote = (p: P) => (<Svg {...p}><path d="M21 15a2 2 0 01-2 2H7.5L3 21V5a2 2 0 012-2h14a2 2 0 012 2z" /></Svg>);
export const IconFile = (p: P) => (<Svg {...p}><path d="M14 2.5H6.5a2 2 0 00-2 2v15a2 2 0 002 2h11a2 2 0 002-2V8z" /><path d="M14 2.5V8h5.5M8.5 13h7M8.5 17h4.5" /></Svg>);
export const IconBranch = (p: P) => (<Svg {...p}><circle cx="6" cy="5.5" r="2.2" /><circle cx="6" cy="18.5" r="2.2" /><circle cx="18" cy="8" r="2.2" /><path d="M6 7.7v8.6M18 10.2c0 4-5.5 3.3-10.3 6.6" /></Svg>);
export const IconUserPlus = (p: P) => (<Svg {...p}><circle cx="9" cy="8" r="3.8" /><path d="M2.5 21a6.5 6.5 0 0113 0M19 8v6M16 11h6" /></Svg>);
export const IconRss = (p: P) => (<Svg {...p}><path d="M4 11a9 9 0 019 9M4 4a16 16 0 0116 16" /><circle cx="5" cy="19" r="1.2" /></Svg>);
export const IconPlus = (p: P) => (<Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>);
export const IconKanban = (p: P) => (<Svg {...p}><rect x="3" y="3.5" width="18" height="17" rx="2.5" /><path d="M8.5 7.5v7M12 7.5v4M15.5 7.5v9" /></Svg>);
export const IconX = (p: P) => (<Svg {...p} fill="currentColor" stroke="none"><path d="M4 4l7 9.3L4.4 20h1.5l5.8-5.7L16 20h4l-7.3-9.7L18.9 4h-1.5l-5.4 5.3L8 4z" /></Svg>);

/** AIUSE's mark: a cube, drawn in line. */
/**
 * AIUSE's mark (user, 2026-12-02, option C): the U of USE catching a card, the day's uses landing in it.
 * The same drawing as site/brand/logo.svg; the card takes --mark-card (yellow on the blue tiles), else the ink.
 */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 2 64 64" aria-hidden="true">
      <path d="M14 24V35A18 18 0 0 0 50 35V24" fill="none" stroke="currentColor" strokeWidth={8} strokeLinecap="round" />
      <rect x="24" y="13" width="16" height="19" rx="3" transform="rotate(-14 32 22.5)" style={{ fill: "var(--mark-card, currentColor)" }} />
    </svg>
  );
}
