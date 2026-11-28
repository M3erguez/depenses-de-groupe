import { render } from 'preact';
import { App } from './ui/App';
import { initFirebase } from './data/firebase';
import { initPwa } from './pwa';
import './style.css';

render(<App />, document.getElementById('app')!);
initPwa();
void initFirebase();
