import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function base({ size = 16, ...rest }: IconProps): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    ...rest,
  };
}

export const LogoIcon = (p: IconProps) => (
  <svg {...base({ size: 16, ...p })} stroke="#FFFFFF" strokeWidth={2.2}>
    <rect x="3" y="4" width="5" height="16" rx="1.5" />
    <rect x="10" y="4" width="5" height="10" rx="1.5" />
    <circle cx="19" cy="7" r="2" />
    <path d="M19 9v6" />
  </svg>
);

export const LayersIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 3l9 5-9 5-9-5z" />
    <path d="M3 13l9 5 9-5" />
  </svg>
);

export const EyeIcon = (p: IconProps) => (
  <svg {...base({ size: 18, ...p })}>
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const EyeOffIcon = (p: IconProps) => (
  <svg {...base({ size: 18, ...p })}>
    <path d="M3 3l18 18" />
    <path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2" />
    <path d="M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </svg>
);

export const SplitIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M12 4v16" />
  </svg>
);

export const SplitRowsIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 12h18" />
  </svg>
);

export const StackIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3" y="4" width="18" height="6" rx="1.5" />
    <rect x="3" y="14" width="18" height="6" rx="1.5" />
  </svg>
);

export const LinkIcon = (p: IconProps) => (
  <svg {...base({ size: 11, strokeWidth: 2.2, ...p })}>
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  </svg>
);

/** Knoten verbinden: Punkt, von dem ein Pfeil ausgeht. */
export const ConnectIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="5.5" cy="18.5" r="2.5" />
    <path d="M8 16L18.5 5.5M11 5h8v8" />
  </svg>
);

/** Verbindung lösen: durchgestrichene Kette. */
export const UnlinkIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M10.5 7.2l1.5-1.6a4.6 4.6 0 0 1 6.5 6.5l-1.6 1.5" />
    <path d="M13.5 16.8L12 18.4a4.6 4.6 0 0 1-6.5-6.5l1.6-1.5" />
    <path d="M4 4l16 16" />
  </svg>
);

/** Vom Spiegel zum Original springen. */
export const OriginIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M7 17L17 7M8.5 7H17v8.5" />
  </svg>
);

/** Unterknoten als Text für Claude. */
export const SummaryIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 6h16M4 11h16M4 16h7" />
    <path d="M17.5 14.5v6M14.8 18l2.7 2.7 2.7-2.7" />
  </svg>
);

export const CopyIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="8.5" y="8.5" width="11" height="11.5" rx="2" />
    <path d="M15.5 8.5V6a2 2 0 0 0-2-2H6.5a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2" />
  </svg>
);

export const PasteIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M8.5 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1.5" />
    <rect x="8.5" y="3" width="7" height="4" rx="1.2" />
    <path d="M12 10.5v6.5" />
    <path d="M9.3 14.5L12 17.2l2.7-2.7" />
  </svg>
);

export const RefreshIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5" />
    <path d="M19.8 3.5v4.3h-4.3" />
  </svg>
);

export const ChevronDownIcon = (p: IconProps) => (
  <svg {...base({ size: 14, ...p })}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

/** «Normal»: Formatierung entfernen (T mit kleinem x). */
export const ClearFormatIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 5h12M10 5v14" />
    <path d="M15 14l5 5M20 14l-5 5" />
  </svg>
);

/** Aufzählung: drei Punkte mit Zeilen. */
export const BulletListIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M9 6h11M9 12h11M9 18h11" />
    <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth={3} />
  </svg>
);

/** Nummerierte Liste: «1» und «2» vor Zeilen. */
export const NumberedListIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M10 6h10M10 12h10M10 18h10" />
    <path d="M4 4.5L5.5 3.5V9" strokeWidth={1.75} />
    <path d="M3.75 15a1.6 1.6 0 0 1 3.2 .2c0 1.3-3.2 2.3-3.2 3.8h3.3" strokeWidth={1.75} />
  </svg>
);

export const ChevronLeftIcon = (p: IconProps) => (
  <svg {...base({ size: 14, ...p })}>
    <path d="M15 6l-6 6 6 6" />
  </svg>
);

export const ChevronRightIcon = (p: IconProps) => (
  <svg {...base({ size: 14, ...p })}>
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export const CloseIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const PlusIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const TrashIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 7h16" />
    <path d="M10 11v6M14 11v6" />
    <path d="M6 7l1 13h10l1-13" />
    <path d="M9 7V4h6v3" />
  </svg>
);

export const PencilIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M4 20h4L19 9l-4-4L4 16z" />
    <path d="M13.5 6.5l4 4" />
  </svg>
);

export const CalendarIcon = (p: IconProps) => (
  <svg {...base({ size: 12, ...p })}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </svg>
);

export const CheckSquareIcon = (p: IconProps) => (
  <svg {...base({ size: 12, ...p })}>
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <path d="M8 12l3 3 5-6" />
  </svg>
);

/** Textzeilen: der Task hat eine Beschreibung. */
export const NotesIcon = (p: IconProps) => (
  <svg {...base({ size: 12, ...p })}>
    <path d="M4 6h16M4 12h16M4 18h10" />
  </svg>
);

export const TargetIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="12" cy="12" r="8" />
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
  </svg>
);

/** Mehrere markieren: gestrichelter Rahmen mit Haken. */
export const MarkIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" strokeDasharray="3.4 3" />
    <path d="M8 12.2l2.8 2.8L16 9.5" />
  </svg>
);

export const ExpandIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
  </svg>
);

export const CheckIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

export const UsersIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.2A6.5 6.5 0 0 1 21.5 20" />
  </svg>
);

export const ShrinkIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M14 4v6h6M10 20v-6H4M14 10l7-7M3 21l7-7" />
  </svg>
);

export const LockIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

export const ArrowRightIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/** Nach oben (Knoten unter seinen Geschwistern verschieben). */
export const ArrowUpIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </svg>
);

export const ArrowDownIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </svg>
);

export const SearchIcon = (p: IconProps) => (
  <svg {...base(p)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);
