import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number;
  label?: string;
  fallback?: (reset: () => void, error: unknown) => ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: unknown;
  prevResetKey?: string | number;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: undefined,
    prevResetKey: this.props.resetKey,
  };

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  static getDerivedStateFromProps(
    props: ErrorBoundaryProps,
    state: ErrorBoundaryState,
  ): Partial<ErrorBoundaryState> | null {
    if (props.resetKey !== state.prevResetKey) {
      return {
        hasError: false,
        error: undefined,
        prevResetKey: props.resetKey,
      };
    }
    return null;
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info);
  }

  private reset = () => {
    this.setState({ hasError: false, error: undefined });
  };

  render() {
    const { hasError, error } = this.state;
    if (hasError) {
      if (this.props.fallback) {
        return this.props.fallback(this.reset, error);
      }

      return (
        <div className="error-boundary-fallback" role="alert">
          <p>
            {this.props.label
              ? `${this.props.label} 화면을 표시하는 중 오류가 발생했습니다.`
              : '화면을 표시하는 중 오류가 발생했습니다.'}
          </p>
          <button
            type="button"
            className="error-boundary-retry"
            onClick={this.reset}
          >
            다시 시도
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
