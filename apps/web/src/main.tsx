import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './operator-shell.css';
import './operator-flow.css';
import './dashboard-spatial-runtime.css';
import './workspace.css';
import './operator-home.css';
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
