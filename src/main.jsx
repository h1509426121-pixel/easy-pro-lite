import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import App from './App.jsx'
import { StoreProvider } from './state/StoreContext.jsx'
import './styles.css'
import { installSystemBars } from './hooks/systemBars.js'

installSystemBars()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </StrictMode>,
)
