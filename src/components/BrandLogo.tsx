import { useId } from "react";
import { useTranslation } from "react-i18next";

export interface BrandLogoProps {
  /** "full" renders the icon mark + wordmark; "compact" renders the icon mark only. */
  variant?: "full" | "compact";
  /** Visual size preset with fixed dimensions to prevent layout shift. */
  size?: "sm" | "md" | "lg";
  /** Surface theme for optimal contrast across dark, light, or system-adaptive surfaces. */
  theme?: "dark" | "light" | "auto";
  /** Render the icon mark in monochrome adaptive ink instead of full brand color. */
  monochrome?: boolean;
  className?: string;
}

const ICON_SIZE_CLASSES: Record<NonNullable<BrandLogoProps["size"]>, string> = {
  sm: "h-7 w-7",
  md: "h-8 w-8",
  lg: "h-10 w-10",
};

const WORDMARK_SIZE_CLASSES: Record<
  NonNullable<BrandLogoProps["size"]>,
  string
> = {
  sm: "text-base",
  md: "text-lg",
  lg: "text-2xl",
};

const WORDMARK_PRIMARY_CLASSES: Record<
  NonNullable<BrandLogoProps["theme"]>,
  string
> = {
  dark: "text-white",
  light: "text-slate-900",
  auto: "text-slate-900 dark:text-white",
};

const WORDMARK_ACCENT_CLASSES: Record<
  NonNullable<BrandLogoProps["theme"]>,
  string
> = {
  dark: "bg-gradient-to-r from-indigo-300 via-violet-300 to-pink-300 bg-clip-text text-transparent",
  light:
    "bg-gradient-to-r from-indigo-600 via-violet-600 to-pink-600 bg-clip-text text-transparent",
  auto: "bg-gradient-to-r from-indigo-600 via-violet-600 to-pink-600 bg-clip-text text-transparent dark:from-indigo-300 dark:via-violet-300 dark:to-pink-300",
};

const MONO_INK_CLASSES: Record<NonNullable<BrandLogoProps["theme"]>, string> = {
  dark: "text-slate-100",
  light: "text-slate-900",
  auto: "text-slate-900 dark:text-slate-100",
};

export function BrandLogo({
  variant = "full",
  size = "md",
  theme = "dark",
  monochrome = false,
  className = "",
}: BrandLogoProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/:/g, "");
  const title = t("app.title");

  const bgId = `js-bg-${uid}`;
  const glowId = `js-glow-${uid}`;
  const rimId = `js-rim-${uid}`;
  const micId = `js-mic-${uid}`;
  const waveLeftId = `js-wl-${uid}`;
  const waveRightId = `js-wr-${uid}`;

  const isCompact = variant === "compact";
  const hasTwoToneWordmark = title === "JoySing";

  const iconMark = monochrome ? (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      className={`${ICON_SIZE_CLASSES[size]} shrink-0 ${MONO_INK_CLASSES[theme]}`}
      role={isCompact ? "img" : undefined}
      aria-label={isCompact ? title : undefined}
      aria-hidden={isCompact ? undefined : true}
    >
      <rect
        x="64"
        y="212"
        width="26"
        height="82"
        rx="13"
        fill="currentColor"
        opacity="0.55"
      />
      <rect
        x="112"
        y="170"
        width="26"
        height="164"
        rx="13"
        fill="currentColor"
        opacity="0.82"
      />
      <rect
        x="374"
        y="170"
        width="26"
        height="164"
        rx="13"
        fill="currentColor"
        opacity="0.82"
      />
      <rect
        x="422"
        y="212"
        width="26"
        height="82"
        rx="13"
        fill="currentColor"
        opacity="0.55"
      />
      <rect
        x="204"
        y="96"
        width="104"
        height="178"
        rx="52"
        fill="currentColor"
      />
      <path
        d="M174 244C174 291.496 210.713 330 256 330C301.287 330 338 291.496 338 244"
        stroke="currentColor"
        strokeWidth="26"
        strokeLinecap="round"
      />
      <path
        d="M256 332V394"
        stroke="currentColor"
        strokeWidth="26"
        strokeLinecap="round"
      />
      <path
        d="M204 398H308"
        stroke="currentColor"
        strokeWidth="26"
        strokeLinecap="round"
      />
    </svg>
  ) : (
    <svg
      viewBox="0 0 512 512"
      fill="none"
      className={`${ICON_SIZE_CLASSES[size]} shrink-0 drop-shadow-[0_2px_8px_rgba(99,102,241,0.3)]`}
      role={isCompact ? "img" : undefined}
      aria-label={isCompact ? title : undefined}
      aria-hidden={isCompact ? undefined : true}
    >
      <defs>
        <linearGradient
          id={bgId}
          x1="56"
          y1="32"
          x2="456"
          y2="480"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#312E81" />
          <stop offset="48%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <radialGradient
          id={glowId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(156 124) rotate(48) scale(340 310)"
        >
          <stop offset="0%" stopColor="#818CF8" stopOpacity="0.45" />
          <stop offset="55%" stopColor="#6366F1" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#1E1B4B" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={rimId}
          x1="64"
          y1="36"
          x2="448"
          y2="476"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
          <stop offset="45%" stopColor="#C7D2FE" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0.28" />
        </linearGradient>
        <linearGradient
          id={micId}
          x1="256"
          y1="112"
          x2="256"
          y2="396"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#E0E7FF" />
        </linearGradient>
        <linearGradient
          id={waveLeftId}
          x1="88"
          y1="172"
          x2="150"
          y2="328"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
        <linearGradient
          id={waveRightId}
          x1="362"
          y1="172"
          x2="424"
          y2="328"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#F0ABFC" />
          <stop offset="100%" stopColor="#F472B6" />
        </linearGradient>
      </defs>

      <rect x="24" y="24" width="464" height="464" rx="112" fill={`url(#${bgId})`} />
      <rect x="24" y="24" width="464" height="464" rx="112" fill={`url(#${glowId})`} />
      <rect
        x="28"
        y="28"
        width="456"
        height="456"
        rx="108"
        stroke={`url(#${rimId})`}
        strokeWidth="4"
      />

      <rect
        x="88"
        y="216"
        width="22"
        height="72"
        rx="11"
        fill={`url(#${waveLeftId})`}
        opacity="0.88"
      />
      <rect
        x="128"
        y="180"
        width="22"
        height="144"
        rx="11"
        fill={`url(#${waveLeftId})`}
      />
      <rect
        x="362"
        y="180"
        width="22"
        height="144"
        rx="11"
        fill={`url(#${waveRightId})`}
      />
      <rect
        x="402"
        y="216"
        width="22"
        height="72"
        rx="11"
        fill={`url(#${waveRightId})`}
        opacity="0.88"
      />

      <rect
        x="210"
        y="112"
        width="92"
        height="158"
        rx="46"
        fill={`url(#${micId})`}
      />
      <rect
        x="235"
        y="154"
        width="42"
        height="11"
        rx="5.5"
        fill="#4338CA"
        opacity="0.42"
      />
      <rect
        x="235"
        y="181"
        width="42"
        height="11"
        rx="5.5"
        fill="#4338CA"
        opacity="0.42"
      />
      <rect
        x="235"
        y="208"
        width="42"
        height="11"
        rx="5.5"
        fill="#4338CA"
        opacity="0.42"
      />

      <path
        d="M182 242C182 284.526 215.131 319 256 319C296.869 319 330 284.526 330 242"
        stroke={`url(#${micId})`}
        strokeWidth="22"
        strokeLinecap="round"
      />
      <path
        d="M256 322V376"
        stroke={`url(#${micId})`}
        strokeWidth="22"
        strokeLinecap="round"
      />
      <path
        d="M212 380H300"
        stroke={`url(#${micId})`}
        strokeWidth="22"
        strokeLinecap="round"
      />
    </svg>
  );

  if (isCompact) {
    return (
      <span className={`inline-flex shrink-0 items-center ${className}`}>
        {iconMark}
      </span>
    );
  }

  return (
    <span className={`inline-flex shrink-0 items-center gap-2.5 ${className}`}>
      {iconMark}
      <span
        className={`font-extrabold leading-none tracking-tight ${WORDMARK_SIZE_CLASSES[size]} ${WORDMARK_PRIMARY_CLASSES[theme]}`}
      >
        {hasTwoToneWordmark ? (
          <>
            {title.slice(0, 3)}
            <span className={WORDMARK_ACCENT_CLASSES[theme]}>
              {title.slice(3)}
            </span>
          </>
        ) : (
          title
        )}
      </span>
    </span>
  );
}
