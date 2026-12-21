import React from "react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
  inline?: boolean;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary${this.props.fallbackTitle ? `: ${this.props.fallbackTitle}` : ""}]`, error, info);
  }

  private handleReset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const title = this.props.fallbackTitle ?? "Something went wrong";
    const message = error.message || "An unexpected error occurred.";
    const panel = (
      <div
        role="alert"
        className="w-full max-w-md rounded-xl border border-[var(--red)]/40 bg-[var(--bg-panel)] p-5 text-[var(--text-primary)] shadow-2xl space-y-4 font-sans"
      >
        <div className="space-y-1.5">
          <h2 className="text-base font-semibold text-[var(--text-strong)]">{title}</h2>
          <p className="font-mono text-xs text-[var(--red)] bg-[var(--red-soft)] border border-[var(--red)]/25 rounded-md px-3 py-2 break-words whitespace-pre-wrap">
            {message}
          </p>
        </div>
        <div className="flex items-center gap-2 justify-end">
          <button
            type="button"
            onClick={this.handleReset}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-[var(--accent)] text-[var(--bg-status)] hover:opacity-90 cursor-pointer"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1.5 rounded-md text-xs font-medium border border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            Reload app
          </button>
        </div>
      </div>
    );

    if (this.props.inline) {
      return (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4">
          {panel}
        </div>
      );
    }

    return (
      <div className="min-h-screen w-full bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center p-6">
        {panel}
      </div>
    );
  }
}
