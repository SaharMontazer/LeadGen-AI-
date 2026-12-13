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
          ? 'bg-red-50 border-red-200 text-red-800'
          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {isError ? (
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
        ) : (
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
        )}
        <span className="break-words leading-snug">{notification.message}</span>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="p-1 rounded hover:bg-black/5 transition-colors shrink-0"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
