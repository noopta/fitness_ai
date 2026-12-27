// The page the app opens in a WebView (exercise-demo.html): only the canvas.
// The app draws the controls, sends commands through window.axiomDemo.run and
// gets the events as messages.

import { readDemoHash, type DemoCommand, type DemoEvent } from '@axiom/exercise-demo';
import { openStage } from './stage';

declare global {
  interface Window {
    axiomDemo?: { run: (c: DemoCommand) => void };
    ReactNativeWebView?: { postMessage: (message: string) => void };
  }
}

const send = (e: DemoEvent) => window.ReactNativeWebView?.postMessage(JSON.stringify(e));

try {
  const what = readDemoHash(location.hash);
  if (!what) throw new Error('no exercise in the address');
  const stage = openStage(document.querySelector('canvas')!, send);
  window.axiomDemo = { run: (c) => stage.run(c) };
  void stage.show(what);
} catch (e) {
  console.error('exercise demo:', e);
  send({ type: 'error' });
}
