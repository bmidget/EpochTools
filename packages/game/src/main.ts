import { Engine } from '@babylonjs/core';
import { createGameScene } from './scene';

const canvas = document.getElementById('gameCanvas') as HTMLCanvasElement | null;
if (!canvas) {
  throw new Error('Missing #gameCanvas element');
}

const engine = new Engine(canvas, true, {
  preserveDrawingBuffer: false,
  stencil: true,
});

const scene = createGameScene(engine, canvas);

engine.runRenderLoop(() => {
  scene.render();
});

const onResize = () => engine.resize();
window.addEventListener('resize', onResize);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    window.removeEventListener('resize', onResize);
    scene.dispose();
    engine.dispose();
  });
}
