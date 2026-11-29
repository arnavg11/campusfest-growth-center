import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { init } from './data/store'

init()
createRoot(document.getElementById('root')!).render(<App />)
