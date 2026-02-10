import './style.css';
import { mountApp } from './app';

const appElement = document.querySelector<HTMLDivElement>('#app');

if (!appElement) {
  throw new Error('Fant ikke #app i DOM.');
}

mountApp(appElement);

