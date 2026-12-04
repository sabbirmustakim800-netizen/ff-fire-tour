import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './theme-tweaks.css'
import './fonts.css'
import App from './App.jsx'
import { installTapSound } from './utils/sfx'

installTapSound()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
