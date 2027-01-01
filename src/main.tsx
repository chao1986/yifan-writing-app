import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './ErrorBoundary';
import { AppUpdateProvider } from './components/AppUpdates';

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <AppUpdateProvider>
        <App />
      </AppUpdateProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
