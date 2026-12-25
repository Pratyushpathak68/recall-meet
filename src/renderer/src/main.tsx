import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Broken } from './Broken'
import { Pill } from './Pill'
import './style.css'

const isPill = location.hash === '#pill'
document.body.className = isPill ? 'pill-body' : ''
// Only the main window records.
if (!isPill) await Promise.all([import('./capture'), import('./compress')])
createRoot(document.getElementById('root')!).render(isPill ? <Pill /> : <Broken><App /></Broken>)
