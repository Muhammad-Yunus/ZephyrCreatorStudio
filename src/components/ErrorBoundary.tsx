import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected rendering error' };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-[460px] w-full bg-white border border-[#E2E8F0] rounded-xl shadow-sm p-6 space-y-3">
            <h1 className="text-[15px] font-semibold text-[#0F172A]">Zephyr Creator Studio encountered an error</h1>
            <p className="text-[12px] font-mono text-rose-700 bg-rose-50 border border-rose-200 rounded p-2.5 break-all">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="h-[34px] px-4 rounded-md bg-[#0F172A] text-white text-[12px] font-medium hover:bg-[#1E293B]"
            >
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
