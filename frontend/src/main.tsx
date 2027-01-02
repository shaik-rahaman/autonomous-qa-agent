import '@/styles/globals.css';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { SignInGate } from './components/account/SignInGate';
import { useSession } from './hooks/useSession';
import { setAccessChangedHandler } from './utils/api-client';

setAccessChangedHandler(() => void useSession.getState().load());

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SignInGate>
      <App />
    </SignInGate>
  </React.StrictMode>,
);
