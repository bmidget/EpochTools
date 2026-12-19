import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  HemisphericLight,
  MeshBuilder,
  Scene,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';

export function createGameScene(engine: Engine, canvas: HTMLCanvasElement): Scene {
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0.11, 0.13, 0.17, 1);

  const camera = new ArcRotateCamera(
    'mainCamera',
    -Math.PI / 2,
    Math.PI / 3,
    12,
    new Vector3(0, 1, 0),
    scene,
  );
  camera.lowerRadiusLimit = 4;
  camera.upperRadiusLimit = 30;
  camera.attachControl(canvas, true);

  const hemiLight = new HemisphericLight('hemiLight', new Vector3(0, 1, 0), scene);
  hemiLight.intensity = 0.85;
  hemiLight.groundColor = new Color3(0.28, 0.25, 0.22);

  const sunLight = new DirectionalLight('sunLight', new Vector3(-0.6, -1, 0.4), scene);
  sunLight.position = new Vector3(6, 12, -6);
  sunLight.intensity = 0.9;

  const ground = MeshBuilder.CreateGround('ground', { width: 14, height: 10 }, scene);
  const groundMat = new StandardMaterial('groundMat', scene);
  groundMat.diffuseColor = new Color3(0.45, 0.54, 0.36);
  groundMat.specularColor = new Color3(0.05, 0.05, 0.05);
  ground.material = groundMat;

  const standee = MeshBuilder.CreateBox('standee', { width: 1.4, height: 2.2, depth: 0.18 }, scene);
  standee.position.y = 1.1;
  const standeeMat = new StandardMaterial('standeeMat', scene);
  standeeMat.diffuseColor = new Color3(0.86, 0.72, 0.48);
  standeeMat.specularColor = new Color3(0.08, 0.08, 0.08);
  standee.material = standeeMat;

  let elapsed = 0;
  scene.onBeforeRenderObservable.add(() => {
    elapsed += engine.getDeltaTime() / 1000;
    standee.rotation.y = Math.sin(elapsed * 0.8) * 0.25;
  });

  return scene;
}
