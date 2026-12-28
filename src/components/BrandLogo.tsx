import React from 'react';

interface BrandLogoProps {
  /** Compact height for sidebar, larger for auth/hero surfaces */
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CONFIG = {
  sm: { iconHeight: 28, iconWidth: 36, textClass: 'text-[17px]' },
  md: { iconHeight: 34, iconWidth: 44, textClass: 'text-[21px]' },
  lg: { iconHeight: 42, iconWidth: 54, textClass: 'text-[26px]' },
} as const;

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'sm', className = '' }) => {
  const cfg = SIZE_CONFIG[size];
  const gradId = `alg-lime-grad-${size}`;

  return (
    <span className={`inline-flex items-center gap-2.5 select-none whitespace-nowrap ${className}`}>
      <svg
        width={cfg.iconWidth}
        height={cfg.iconHeight}
        viewBox="0 0 64 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id={gradId} x1="4" y1="40" x2="58" y2="8" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6EE000" />
            <stop offset="55%" stopColor="#9EFF00" />
            <stop offset="100%" stopColor="#C2FF4A" />
          </linearGradient>
        </defs>

        {/* Left leg of stylized "A" arch */}
        <path
          d="M6.5 41.5L21.5 11.5C23.1 8.3 25.9 6.5 29.2 6.5H31.8L22.5 25.8C18.5 28.4 13.8 33.4 9.5 41.5H6.5Z"
          fill="#FFFFFF"
        />

        {/* Right leg of stylized "A" arch (split cleanly behind the arrow) */}
        <path
          d="M27.8 6.5H31.2C34.5 6.5 37.3 8.3 38.9 11.5L43.2 20.1C40.1 22 36.8 23.8 33.3 25.4L27.8 14.5L27.8 6.5Z"
          fill="#FFFFFF"
        />
        <path
          d="M40.3 29.6L46.4 41.5H37.8L33.4 32.8C35.8 31.8 38.1 30.8 40.3 29.6Z"
          fill="#FFFFFF"
        />

        {/* Solid white cap peak completion for crisp apex */}
        <path
          d="M22.4 11.2C24.2 7.8 27 6.2 30.1 6.2C33.2 6.2 36 7.8 37.8 11.2L30.1 20.2L22.4 11.2Z"
          fill="#FFFFFF"
        />

        {/* Electric lime inner growth triangle */}
        <path d="M18.6 41.5L27.2 31.2L34.2 41.5H18.6Z" fill={`url(#${gradId})`} />

        {/* Dynamic lime upward growth arrow sweeping across the A */}
        <path
          d="M2.5 40.8C12.8 30.5 26.8 24.4 44.5 18.8L41.4 11.8L59.5 10.6L52.8 27.6L48.6 22.8C31.2 26.8 16.5 32.6 2.5 40.8Z"
          fill={`url(#${gradId})`}
        />
      </svg>

      <span
        className={`${cfg.textClass} font-bold tracking-[-0.03em] leading-none font-display text-white`}
      >
        AutoLead<span className="text-[#9EFF00]">Gen</span>
      </span>
    </span>
  );
};
