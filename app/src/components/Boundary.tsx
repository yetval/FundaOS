import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  /** What to show instead. `retry` draws the children again. */
  instead: (error: Error, retry: () => void) => ReactNode;
}

/** Keeps a mistake in one card or screen from taking the rest of the app with it. */
export default class Boundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(thrown: unknown) {
    return { error: thrown instanceof Error ? thrown : new Error(String(thrown)) };
  }

  render() {
    const { error } = this.state;
    return error ? this.props.instead(error, () => this.setState({ error: null })) : this.props.children;
  }
}
