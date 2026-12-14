// Entry point. Physics (Rapier WASM) is loaded only inside the host Web Worker;
// the main thread renders, runs the pose editor and talks to the network.

import '@fontsource/chakra-petch/400.css';
import '@fontsource/chakra-petch/600.css';
import '@fontsource/chakra-petch/700.css';
import './ui/styles/base.css';
import './ui/styles/screens.css';
import './ui/styles/hud.css';
import { App } from './ui/App';

function fatal(err: unknown) {
  console.error(err);
  const ui = document.getElementById('ui');
  if (!ui) return;
  const msg = String((err as Error)?.message ?? err).replace(/[<>&]/g, '');
  ui.innerHTML = `<div class="fatal"><h1>Something broke</h1><p>${msg}</p><p>Try reloading. A modern desktop browser with WebGL 2 is required.</p></div>`;
}

async function main() {
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  const ui = document.getElementById('ui')!;
  const fx = document.getElementById('fx-layer')!;
  const app = new App(ui, canvas, fx);
  await app.boot();
}

main().catch(fatal);
