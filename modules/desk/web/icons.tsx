// The desk's line icons, drawn like the engine's (24 grid, 1.7 stroke), for departments and card types.
import type { ReactNode, SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 22, children, ...rest }: P & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {children}
    </svg>
  );
}

export const IconHeadset = (p: P) => (<Svg {...p}><path d="M4 14v-2a8 8 0 0116 0v2" /><rect x="3.5" y="13" width="4" height="6" rx="1.5" /><rect x="16.5" y="13" width="4" height="6" rx="1.5" /><path d="M18.5 19c0 1.4-1.6 2-4 2h-1.5" /></Svg>);
export const IconCode = (p: P) => (<Svg {...p}><path d="M8 7.5L3.5 12 8 16.5M16 7.5l4.5 4.5-4.5 4.5M13.5 5l-3 14" /></Svg>);
export const IconDatabase = (p: P) => (<Svg {...p}><ellipse cx="12" cy="6" rx="7" ry="2.8" /><path d="M5 6v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6" /><path d="M5 12v6c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-6" /></Svg>);
export const IconUsers = (p: P) => (<Svg {...p}><path d="M16 20v-1.5a3.5 3.5 0 00-3.5-3.5h-5A3.5 3.5 0 004 18.5V20" /><circle cx="10" cy="8" r="3.5" /><path d="M20 20v-1.5a3.5 3.5 0 00-2.5-3.35M15.5 4.65a3.5 3.5 0 010 6.7" /></Svg>);
export const IconBars = (p: P) => (<Svg {...p}><path d="M5 20v-5M10 20V10M15 20v-8M20 20V5" /></Svg>);
export const IconBriefcase = (p: P) => (<Svg {...p}><rect x="3.5" y="7.5" width="17" height="12" rx="2" /><path d="M9 7.5V6a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 6v1.5M3.5 12.5h17" /></Svg>);
export const IconLayers = (p: P) => (<Svg {...p}><path d="M12 4l8.5 4.5L12 13 3.5 8.5z" /><path d="M3.5 12.5L12 17l8.5-4.5" /><path d="M3.5 16.5L12 21l8.5-4.5" /></Svg>);
export const IconTag = (p: P) => (<Svg {...p}><path d="M3.5 12.5V4.5h8l9 9-8 8z" /><circle cx="8" cy="9" r="1.3" /></Svg>);
export const IconWrench = (p: P) => (<Svg {...p}><path d="M14.5 6.5a4 4 0 005 5L13 18a2.1 2.1 0 01-3-3z" /><path d="M14.5 6.5L17 4" /></Svg>);
export const IconBuilding = (p: P) => (<Svg {...p}><rect x="5" y="3.5" width="14" height="17" rx="1.5" /><path d="M9 7.5h2M13 7.5h2M9 11.5h2M13 11.5h2M10.5 20.5v-4h3v4" /></Svg>);
export const IconCart = (p: P) => (<Svg {...p}><path d="M3.5 4.5h2l2 10.5h10l2-7.5H7" /><circle cx="9" cy="19" r="1.3" /><circle cx="16.5" cy="19" r="1.3" /></Svg>);
export const IconMegaphone = (p: P) => (<Svg {...p}><path d="M4 10v4h3l7 4V6l-7 4z" /><path d="M17.5 9.5a3.5 3.5 0 010 5" /></Svg>);
export const IconChecklist = (p: P) => (<Svg {...p}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M8.5 12l2 2 4-4.5" /></Svg>);
export const IconTable = (p: P) => (<Svg {...p}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10" /></Svg>);
export const IconChat = (p: P) => (<Svg {...p}><path d="M4.5 5.5h15v10H10l-5.5 4z" /><path d="M9 10.5h.01M12 10.5h.01M15 10.5h.01" /></Svg>);
export const IconSpark = (p: P) => (<Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" /></Svg>);
export const IconDoc = (p: P) => (<Svg {...p}><rect x="5" y="3.5" width="14" height="17" rx="2" /><path d="M8.5 8h7M8.5 12h7M8.5 16h4" /></Svg>);
export const IconToday = (p: P) => (<Svg {...p}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8.5 3v4M15.5 3v4" /></Svg>);
export const IconPen = (p: P) => (<Svg {...p}><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></Svg>);
export const IconArrowUpRight = (p: P) => (<Svg {...p}><path d="M7 17L17 7M8 7h9v9" /></Svg>);
export const IconChevronRight = (p: P) => (<Svg {...p}><path d="M9 6l6 6-6 6" /></Svg>);
export const IconCheck = (p: P) => (<Svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>);

const DEPARTMENT_ICONS: Record<string, (p: P) => ReactNode> = {
  exec: IconBuilding, sales: IconBars, marketing: IconMegaphone, presales: IconUsers, delivery: IconChecklist, ops: IconWrench,
  service: IconHeadset, rnd: IconCode, product: IconLayers, finance: IconDatabase, hr: IconUsers, admin: IconBriefcase, purchasing: IconCart,
};

export function DepartmentIcon({ id, ...p }: P & { id: string }) {
  const Icon = DEPARTMENT_ICONS[id] ?? IconTag;
  return <Icon {...p} />;
}

const CATEGORY_ICONS: Record<string, (p: P) => ReactNode> = {
  "ai-models": IconSpark, "ai-products": IconTable, tip: IconChecklist, opinion: IconChat, paper: IconDoc,
};

export function CategoryIcon({ category, ...p }: P & { category: string | null }) {
  const Icon = (category && CATEGORY_ICONS[category]) || IconDoc;
  return <Icon {...p} />;
}
