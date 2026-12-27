import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Self-hosted fonts (bundled by Vite): the CSP allows fonts from 'self' only, so no Google Fonts link.
import '@fontsource-variable/geist/wght.css'
import '@fontsource-variable/geist-mono/wght.css'
import '@fontsource/instrument-serif/latin-400-italic.css'
import '@fontsource/anton/latin-400.css'
import './styles.css'
import './showtime.css'
import './festival.css'
import './venue.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
