import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './v5/styles/app.css'
import './v5/styles/highlight.css'
import App from './v5/App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
