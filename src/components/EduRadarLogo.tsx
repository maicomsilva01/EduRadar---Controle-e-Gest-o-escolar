import React from 'react';

interface EduRadarLogoProps {
  size?: 'sm' | 'md' | 'lg';
  subtitle?: string;
  showWordmark?: boolean;
  className?: string;
}

export const EduRadarLogoMark: React.FC<{ className?: string }> = ({
  className = 'w-9 h-9',
}) => {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="Logo EduRadar"
    >
      <defs>
        <linearGradient id="eduradarBg" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0F172A" />
          <stop offset="100%" stopColor="#065F46" />
        </linearGradient>
        <linearGradient id="eduradarBeam" x1="20" y1="20" x2="34" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10B981" stopOpacity="0.05" />
          <stop offset="100%" stopColor="#34D399" stopOpacity="0.45" />
        </linearGradient>
      </defs>

      {/* Container frame */}
      <rect width="40" height="40" rx="10" fill="url(#eduradarBg)" />
      <rect
        x="0.75"
        y="0.75"
        width="38.5"
        height="38.5"
        rx="9.25"
        stroke="#10B981"
        strokeOpacity="0.3"
        strokeWidth="1.5"
      />

      {/* Concentric radar rings */}
      <circle cx="20" cy="20" r="13.5" stroke="#34D399" strokeOpacity="0.28" strokeWidth="1.2" />
      <circle cx="20" cy="20" r="8.5" stroke="#34D399" strokeOpacity="0.45" strokeWidth="1.2" />

      {/* Crosshair axes */}
      <path d="M20 5.5V34.5M5.5 20H34.5" stroke="#34D399" strokeOpacity="0.18" strokeWidth="1" />

      {/* Directional radar sweep wedge (northeast / progress) */}
      <path d="M20 20L20 6.5A13.5 13.5 0 0 1 31.8 13.5Z" fill="url(#eduradarBeam)" />
      <path d="M20 20L30.2 11.2" stroke="#6EE7B7" strokeWidth="1.6" strokeLinecap="round" />

      {/* Stylized open book / retention cradle at radar center */}
      <path
        d="M14.5 23.2C14.5 22.1 15.4 21.3 16.5 21.3C17.9 21.3 19.2 21.9 20 22.8C20.8 21.9 22.1 21.3 23.5 21.3C24.6 21.3 25.5 22.1 25.5 23.2V26.4C24.4 25.9 22.9 25.7 21.5 26C20.9 26.1 20.4 26.4 20 26.8C19.6 26.4 19.1 26.1 18.5 26C17.1 25.7 15.6 25.9 14.5 26.4V23.2Z"
        fill="#FFFFFF"
        fillOpacity="0.95"
      />

      {/* Early-detection beacon ping */}
      <circle cx="27.5" cy="13.5" r="2.6" fill="#34D399" />
      <circle cx="27.5" cy="13.5" r="1.2" fill="#FFFFFF" />
    </svg>
  );
};

export const EduRadarLogo: React.FC<EduRadarLogoProps> = ({
  size = 'md',
  subtitle = 'Gestão e controle educacional',
  showWordmark = true,
  className = '',
}) => {
  const markSize =
    size === 'lg' ? 'w-10 h-10' : size === 'sm' ? 'w-8 h-8' : 'w-9 h-9';
  const titleSize =
    size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-base' : 'text-lg';

  return (
    <div className={`flex items-center gap-3 shrink-0 ${className}`}>
      <EduRadarLogoMark className={`${markSize} shrink-0 shadow-xs`} />
      {showWordmark && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2.5 min-w-0">
          <span
            className={`${titleSize} font-extrabold tracking-tight text-slate-900 whitespace-nowrap leading-none`}
          >
            EduRadar
          </span>
          {subtitle && (
            <>
              <span
                className="hidden sm:inline-block h-4 w-px bg-slate-200 shrink-0"
                aria-hidden="true"
              />
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 whitespace-nowrap leading-tight">
                {subtitle}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
};
