import { Component, type ReactNode } from 'react';

/** תקלה במסך אחד לא מפילה את כל האתר לדף לבן */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card">
        <h3>המסך הזה נתקל בתקלה</h3>
        <p>הנתונים שנשמרו לא נפגעו. אפשר לנסות שוב, ואם זה חוזר לשלוח את השורה הבאה למי שמטפל במערכת.</p>
        <p className="muted small" dir="ltr">{this.state.error.message}</p>
        <button className="primary" onClick={() => this.setState({ error: null })}>לנסות שוב</button>{' '}
        <button onClick={() => location.reload()}>טעינת האתר מחדש</button>
      </div>
    );
  }
}
