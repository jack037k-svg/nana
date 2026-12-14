import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ensureLocaleLoaded } from './i18n';
import { getCurrentLocale } from './stores/settings';
import { App } from './App';
import './index.css';

ensureLocaleLoaded(getCurrentLocale())
  .catch(() => {
    // Fallback to English dictionary if dynamic chunk fails to load
  })
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  });
