import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
// A2UI's MessageProcessor is a mutable external store; do not replay its effects.
createRoot(document.getElementById('root')!).render(<App />);
