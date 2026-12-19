import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import './styles/auth.css';
import './styles/dashboard.css';
import './styles/components.css';
import './styles/settings.css';
import App from './App';
import { initNativeConnector } from '@notenest/shared/services/capacitorConnector';

const savedTheme = localStorage.getItem('notenest-theme');
const initialTheme = savedTheme === 'dark' ? 'dark' : 'light';
document.documentElement.setAttribute('data-theme', initialTheme);
initNativeConnector({ theme: initialTheme });

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
