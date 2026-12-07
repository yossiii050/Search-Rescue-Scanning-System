import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/app';
import { createFieldI18n } from './app/i18n';
import { registerServiceWorker } from './app/register-service-worker';
import './ui/styles/global.css';

const container = document.querySelector('#root');
if (!container) throw new Error('index.html has no #root element');

createRoot(container).render(
  <StrictMode>
    <App i18n={createFieldI18n()} />
  </StrictMode>,
);
void registerServiceWorker(__APP_VERSION__);
