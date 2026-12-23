import React from "react";

export const ProviderGlyph: React.FC<{
  readonly providerId: string;
  readonly driverKind?: string;
  readonly label?: string;
  readonly size?: number;
}> = ({ providerId, driverKind, label, size = 16 }) => {
  const key = `${driverKind ?? ""} ${providerId} ${label ?? ""}`.toLowerCase();
  const gradId = `vi-agy-grad-${React.useId().replace(/:/g, "")}`;
  if (key.includes("antigravity") || key.includes("gemini") || key.includes("google")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="shrink-0" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#3b82f6" />
            <stop offset="50%" stopColor="#8b5cf6" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        <path
          d="M5 19.5C7.6 12.2 9.9 4.5 12 4.5C14.1 4.5 16.4 12.2 19 19.5C16.2 16.6 14 14.8 12 14.8C10 14.8 7.8 16.6 5 19.5Z"
          fill={`url(#${gradId})`}
        />
      </svg>
    );
  }
  if (key.includes("claude") || key.includes("anthropic")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="shrink-0" aria-hidden="true">
        <path
          d="M12 2.5V21.5M2.5 12H21.5M5.3 5.3L18.7 18.7M18.7 5.3L5.3 18.7M8.4 3.4L15.6 20.6M20.6 8.4L3.4 15.6"
          stroke="#e57d55"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (key.includes("codex") || key.includes("openai") || key.includes("astra") || key.includes("gpt")) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className="shrink-0" aria-hidden="true">
        <circle cx="12" cy="12" r="8.2" stroke="currentColor" strokeWidth="1.6" strokeOpacity="0.85" />
        <path
          d="M12 3.8C14.8 5.4 16.4 8.5 16 12C15.6 15.5 13 18.4 9.5 19.4M12 20.2C9.2 18.6 7.6 15.5 8 12C8.4 8.5 11 5.6 14.5 4.6M4.8 8.2C7.8 7.6 11.4 8.4 14.3 10.6C17.2 12.8 18.6 15.8 18.2 18.2M19.2 15.8C16.2 16.4 12.6 15.6 9.7 13.4C6.8 11.2 5.4 8.2 5.8 5.8"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeOpacity="0.75"
        />
      </svg>
    );
  }
  const letters = (label || providerId).slice(0, 2).toUpperCase();
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.62)) }}
      className="rounded bg-[var(--bg-elevated)] border border-[var(--border)] font-mono font-bold inline-flex items-center justify-center shrink-0 text-[var(--text-secondary)]"
    >
      {letters}
    </span>
  );
};
