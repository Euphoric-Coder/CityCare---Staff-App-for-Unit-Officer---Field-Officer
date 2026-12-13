export interface SpatialThemeTokens {
  isDark: boolean;
  backdropScrim: string;
  surfaceTranslucent: string;
  surfaceOpaque: string;
  surfaceElevated: string;
  surfaceMuted: string;
  borderHairline: string;
  borderAccent: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentBright: string;
  accentCyan: string;
  accentSoftBg: string;
  accentCyanSoftBg: string;
  warning: string;
  warningSoftBg: string;
  danger: string;
  dangerSoftBg: string;
  blue: string;
  blueSoftBg: string;
  shadowColor: string;
}

export function getSpatialTheme(isDark: boolean): SpatialThemeTokens {
  if (isDark) {
    return {
      isDark: true,
      backdropScrim: 'rgba(2, 6, 23, 0.62)',
      surfaceTranslucent: 'rgba(13, 20, 36, 0.88)',
      surfaceOpaque: '#0B1120',
      surfaceElevated: 'rgba(20, 30, 52, 0.92)',
      surfaceMuted: 'rgba(30, 41, 59, 0.65)',
      borderHairline: 'rgba(255, 255, 255, 0.10)',
      borderAccent: 'rgba(52, 211, 153, 0.34)',
      textPrimary: '#F8FAFC',
      textSecondary: '#CBD5E1',
      textMuted: '#64748B',
      accent: '#10B981',
      accentBright: '#34D399',
      accentCyan: '#22D3EE',
      accentSoftBg: 'rgba(16, 185, 129, 0.14)',
      accentCyanSoftBg: 'rgba(34, 211, 238, 0.12)',
      warning: '#FBBF24',
      warningSoftBg: 'rgba(245, 158, 11, 0.16)',
      danger: '#F87171',
      dangerSoftBg: 'rgba(239, 68, 68, 0.16)',
      blue: '#60A5FA',
      blueSoftBg: 'rgba(59, 130, 246, 0.16)',
      shadowColor: '#000000',
    };
  }

  return {
    isDark: false,
    backdropScrim: 'rgba(15, 23, 42, 0.36)',
    surfaceTranslucent: 'rgba(255, 255, 255, 0.90)',
    surfaceOpaque: '#FFFFFF',
    surfaceElevated: 'rgba(248, 250, 252, 0.95)',
    surfaceMuted: 'rgba(241, 245, 249, 0.85)',
    borderHairline: 'rgba(15, 23, 42, 0.08)',
    borderAccent: 'rgba(5, 150, 105, 0.24)',
    textPrimary: '#0F172A',
    textSecondary: '#334155',
    textMuted: '#64748B',
    accent: '#059669',
    accentBright: '#10B981',
    accentCyan: '#0891B2',
    accentSoftBg: 'rgba(16, 185, 129, 0.10)',
    accentCyanSoftBg: 'rgba(8, 145, 178, 0.09)',
    warning: '#D97706',
    warningSoftBg: 'rgba(245, 158, 11, 0.12)',
    danger: '#DC2626',
    dangerSoftBg: 'rgba(239, 68, 68, 0.12)',
    blue: '#2563EB',
    blueSoftBg: 'rgba(59, 130, 246, 0.12)',
    shadowColor: '#0F172A',
  };
}
