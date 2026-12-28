import React from 'react';
import { CheckCircle2, AlertCircle, X } from 'lucide-react';

export interface NotificationBanner {
  type: 'success' | 'error';
  message: string;
}

interface ToastBannerProps {
  notification: NotificationBanner | null;
  onDismiss: () => void;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({ notification, onDismiss }) => {
  if (!notification) return null;

  const isError = notification.type === 'error';

  return (
    <div
      role="status"
      className={`mb-5 flex items-center justify-between gap-4 px-4 py-3 rounded-lg border text-sm ${
        isError
          ? 'bg-red-500/10 border-red-500/30 text-red-200'
          : 'bg-[#9EFF00]/10 border-[#9EFF00]/30 text-[#d8ff8a]'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {isError ? (
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-[#9EFF00] shrink-0" />
        )}
        <span className="break-words leading-snug">{notification.message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="p-1 rounded hover:bg-white/10 transition-colors shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
