import * as T from "three";
import type { CityNetwork, CitySnapshot, Street } from "../city";
import type { Vehicle } from "../cars";
import type { Sign } from "../signs";
import type { MapMode } from "../roads";
import { indexStreets, nearestStreet } from "../roads";
import type { Layers, CarStyle } from "../trafficPaint";
import type { Target } from "../mapCamera";
import { VehiclePlayback } from "../vehiclePlayback";
import { RN29 } from "../mobility";
import { demoSource } from "./demoRecorder";
import { createBuildings } from "./buildings";
import { createFleet } from "./vehicles";
import { createTrees } from "./trees";
import { createLand } from "./land";
import { createStreets } from "./streets";
import { createRoadLevels, type Geography } from "./height";
import { navigation, type NavAction, type Viewpoint } from "./view";
import { pixel, drawLabels } from "./labels";
import { overview, distantCars } from "./overview";
import { gradeAt, type Incline } from "./incline";
import { roadsideCamera, hillSubject, subjectOf, type Subject, type FollowAngle } from "./roadside";
import { roadsideScene } from "./roadsideScene";

export type RenderOptions = {
  snap: CitySnapshot | null;
  mode: MapMode;
  layers: Layers;
  signs: Sign[];
  reduced: boolean;
  carStyle: CarStyle;
  target?: Target;
  roadStudy?: import("../roadStudy").RoadPreview;
  inset: number;
  selected?: string;
  showFps: boolean;
};
export type GeoPick = { id: string } | { road?: Street; elevation: number; incline?: Incline } | null;

function release(root: T.Object3D) {
  const materials = new Set<T.Material>();
  root.traverse((obj) => {
    if (obj instanceof T.Mesh || obj instanceof T.LineSegments || obj instanceof T.Points) {
      obj.geometry.dispose();
      for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) materials.add(m);
      if (obj instanceof T.InstancedMesh) obj.dispose();
    }
  });
  for (const m of materials) m.dispose();
  root.clear();
}

function lighting(scene: T.Scene) {
  const sun = new T.DirectionalLight(0xfff6e7, 1.78);
  sun.position.set(-0.5, 0.8, -0.5);
  scene.add(sun, new T.HemisphereLight(0xfffaf1, 0xc3ccd2, 1.58));
}

// Cache both color and depth. A moving car can disappear behind a building without redrawing the city every frame.
function staticLayer() {
  const target = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1), samples: 2 });
  const material = new T.ShaderMaterial({
    uniforms: { base: { value: target.texture }, depthImage: { value: target.depthTexture } },
    vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}",
    fragmentShader: `uniform sampler2D base;
      uniform sampler2D depthImage;
      varying vec2 vUv;
      void main() {
        float depth = texture2D(depthImage,vUv).x;
        gl_FragDepth = depth;
        gl_FragColor = texture2D(base,vUv);
        if (depth == 1.0 && vUv.y > 0.65) {
          gl_FragColor.rgb = mix(vec3(0.82,0.90,0.91),gl_FragColor.rgb,smoothstep(0.68,1.0,vUv.y));
        }
        #include <colorspace_fragment>
      }`,
    depthTest: true,
    depthFunc: T.AlwaysDepth,
    depthWrite: true,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const plane = new T.Scene();
  plane.add(quad);
  const lens = new T.Camera();
  return {
    target,
    plane,
    lens,
    dispose: () => {
      release(plane);
      target.dispose();
    },
  };
}

export function createWorld(
  container: HTMLDivElement,
  canvas: HTMLCanvasElement,
  labels: HTMLCanvasElement,
  meter: HTMLOutputElement,
  data: Geography,
  net: CityNetwork,
  initial: RenderOptions,
  report: (v: Viewpoint) => void,
  select: (p: GeoPick) => void,
  fail: (e: unknown) => void,
) {
  const g = labels.getContext("2d");
  if (!g) throw new Error("Map labels are unavailable.");
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.autoClear = false;
  const index = indexStreets(net.streets);
  const nav = navigation(container, data, initial.inset, index);
  const { map, camera } = nav;
  const scene = new T.Scene(),
    traffic = new T.Scene();
  lighting(scene);
  lighting(traffic);
  const mist = new T.FogExp2(0xdce6e4, 0.000135);
  scene.fog = mist;
  traffic.fog = mist;
  const cache = staticLayer(),
    fleet = createFleet(),
    playback = new VehiclePlayback();
  const field = data.field,
    levels = createRoadLevels(field, data.spans);
  const land = createLand(field);
  const rows = data.footprints.buildings;
  const buildings = createBuildings(rows, field, net),
    trees = createTrees(field, net, rows);
  let roads = createStreets(net, field, levels, initial.mode);
  const local = roadsideScene(net, data, levels, index, trees, release);
  let subject: Subject | undefined;
  let angle: FollowAngle = "Side";
  let follow = roadsideCamera(camera, field, levels.vehicle);
  let reported = 0;
  const region = overview(net, field),
    markers = distantCars();
  scene.add(land, buildings, roads, trees, region.lines, local.group);
  traffic.add(fleet.group, markers.dots);
  let current = initial;
  let drawn: RenderOptions | undefined;
  let view = nav.sync();
  let frame = 0,
    dirty = true,
    w = 0,
    h = 0,
    disposed = false;
  let visible: Vehicle[] = [];
  let since: number | undefined,
    draws = 0;
  let pin: Target | undefined;
  const mark = () => {
    dirty = true;
  };
  map.on("move", mark);
  function exitSide(recenter = true) {
    if (!subject) return;
    const { x, y } = subject;
    subject = undefined;
    dirty = true;
    if (recenter) nav.locate({ x, y, scale: 6 });
  }
  function fromSide(next: Subject) {
    if (!subject?.id || !next.id) angle = "Side";
    subject = next;
    reported = -Infinity;
    follow = roadsideCamera(camera, field, levels.vehicle);
    pin = undefined;
    dirty = true;
    if (next.id) select({ id: next.id });
  }
  function followCar(id: string) {
    const car = visible.find((v) => v[0] === id) ?? current.snap?.frame?.vehicles.find((v) => v[0] === id);
    if (car) fromSide(subjectOf(car));
  }
  map.on("movestart", (event) => {
    if (event.originalEvent) exitSide(false);
    pin = undefined;
  });
  function inspect(x: number, y: number, radius: number) {
    const road = nearestStreet(index, x, y, radius) ?? undefined;
    const incline = road && gradeAt(road, field, x, y);
    select({ road, incline, elevation: field.at(incline?.x ?? x, incline?.y ?? y) });
    return incline;
  }
  map.on("click", (e) => {
    const { x, y } = e.point;
    let closest = 14;
    let id: string | undefined;
    for (const v of visible) {
      const pos = pixel(camera, w, h, v[1], v[2], levels.vehicle(v[1], v[2], v[4]) + 1);
      if (!pos) continue;
      const d = Math.hypot(pos.x - x, pos.y - y);
      if (d < closest) {
        closest = d;
        id = v[0];
      }
    }
    if (id) {
      if (subject) followCar(id);
      else select({ id });
      return;
    }
    const raycaster = new T.Raycaster();
    raycaster.setFromCamera(new T.Vector2((x * 2) / w - 1, 1 - (y * 2) / h), camera);
    const hit = raycaster.intersectObject(land, true)[0];
    if (!hit) {
      exitSide();
      select(null);
      return;
    }
    const p = hit.point;
    const slope = inspect(p.x, -p.z, Math.min(40, Math.max(6, 10 / view.scale)));
    if (subject) {
      if (slope) fromSide({ x: slope.x, y: slope.y, heading: slope.up });
      else exitSide();
    }
  });
  const resize = () => {
    w = container.clientWidth;
    h = container.clientHeight;
    if (w === 0 || h === 0) return;
    nav.resize(current.inset);
    const ratio = Math.min(window.devicePixelRatio || 1, 1.6, Math.sqrt(2800000 / (w * h)));
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    cache.target.setSize(canvas.width, canvas.height);
    labels.width = canvas.width;
    labels.height = canvas.height;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    dirty = true;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  const changed = (p: Target) => {
    exitSide(false);
    const frame = current.snap?.frame;
    if (p.follow && p.follow.run === current.snap?.run_id && frame?.vehicles.some(v => v[0] === p.follow?.id)) {
      followCar(p.follow.id);
      angle = "Behind";
      return;
    }
    if (p.watch && frame?.terrain?.slope_deg) {
      const car = hillSubject(frame.vehicles, frame.terrain.slope_deg, field);
      if (car) {
        followCar(car[0]);
        return;
      }
    }
    const hill = p.hill && inspect(p.x, p.y, 12);
    if (hill) fromSide({ x: hill.x, y: hill.y, heading: hill.up });
    else nav.locate(p);
    if (!p.hill) select(null);
    pin = p;
    dirty = true;
  };
  if (initial.target) changed(initial.target);
  const demo = demoSource(canvas, labels, net.smart_junctions.find(j => j.id === RN29)?.heads ?? [], data.meta.attribution);
  const update = (next: RenderOptions) => {
    const old = current;
    current = next;
    if (next.snap?.run_id !== old.snap?.run_id && subject?.id) exitSide();
    if (old.target !== next.target && next.target) changed(next.target);
    if (old.inset !== next.inset) resize();
    if (old.layers.scenery !== next.layers.scenery) dirty = true;
    if (old.mode !== next.mode) {
      scene.remove(roads);
      release(roads);
      roads = createStreets(net, field, levels, next.mode);
      scene.add(roads);
      dirty = true;
    }
  };
  const render = (now: number) => {
    if (disposed) return;
    try {
      if (!current.showFps || document.hidden || drawn?.reduced !== current.reduced) {
        since = undefined;
        draws = 0;
        if (meter.textContent !== "– FPS") meter.textContent = "– FPS";
      } else {
        since ??= now;
        if (now - since >= 2000) {
          meter.textContent = ((1000 * draws) / (now - since)).toFixed(1) + " FPS";
          draws = 0;
          since = now;
        }
      }
      if (w && h && (dirty || current !== drawn || playback.moving || demo.needsFrame(now))) {
        const { snap, signs, layers, carStyle, selected, reduced } = current;
        playback.receive(snap, now, reduced);
        visible = playback.at(now);
        if (subject?.id) {
          const car = visible.find((v) => v[0] === subject!.id);
          if (car) {
            subject = subjectOf(car);
            dirty = true;
          } else {
            const { x, y, heading } = subject;
            const slope = inspect(x, y, 12);
            fromSide({ x, y, heading: slope?.up ?? heading });
          }
        }
        const previousSide = view.side;
        if (dirty) {
          if (subject && !previousSide) g.clearRect(0, 0, w, h);
          view = subject
            ? {
                ...follow(subject, now, w, h, current.inset, reduced, angle),
                angle,
                side: subject.id ? "vehicle" : "road",
              }
            : nav.sync();
          local.group.visible = renderer.localClippingEnabled = !!subject;
          if (subject) local.show(view, current.mode, layers.scenery);
          buildings.visible = trees.visible = !subject && layers.scenery;
          roads.visible = !subject;
          region.show(current.mode, view.scale, view.pitch);
          mist.density = subject
            ? 0.0065
            : Math.min(
                0.00012,
                0.38 / Math.max(1, camera.position.distanceTo(new T.Vector3(view.x, view.height, -view.y))),
              );
          // Moving roadside views render once directly, without a full screen depth copy.
          renderer.setRenderTarget(subject?.id ? null : cache.target);
          renderer.setClearColor(view.pitch < 45 ? 0xe1e8da : 0xc3dfed);
          renderer.clear();
          renderer.render(scene, camera);
          renderer.setRenderTarget(null);
        }
        if (!subject && (dirty || snap !== drawn?.snap || layers !== drawn?.layers || signs !== drawn?.signs ||
          current.roadStudy !== drawn?.roadStudy))
          drawLabels(g, camera, w, h, net, field, view, snap, layers, signs, pin, current.inset, current.roadStudy);
        if (subject) visible = visible.filter((v) => Math.abs(v[1] - view.x) < 170 && Math.abs(v[2] - view.y) < 170);
        markers.update(visible, field, view.scale, carStyle, selected);
        fleet.group.visible = view.scale > 0.28;
        const pose = fleet.group.visible
          ? fleet.update(visible, levels.vehicle, carStyle, view.scale, subject?.id ? undefined : selected, subject?.id)
          : undefined;
        // The newest simulator frame can already be past the crest while the displayed car is still climbing.
        if (dirty && (!subject?.id || previousSide !== view.side || now - reported >= 180)) {
          report(pose ? { ...view, pose } : view);
          reported = now;
        }
        if (!subject?.id) {
          renderer.clear();
          renderer.render(cache.plane, cache.lens);
        }
        renderer.render(traffic, camera);
        demo.draw(now, snap, w >= 870 ? current.inset / w : 0, subject?.id);
        if (since !== undefined) draws++;
        drawn = current;
        dirty = false;
      }
      frame = requestAnimationFrame(render);
    } catch (error) {
      fail(error);
    }
  };
  const lost = () => fail(new Error("3D graphics context lost."));
  canvas.addEventListener("webglcontextlost", lost);
  frame = requestAnimationFrame(render);
  return {
    update,
    navigate: (action: NavAction) => {
      exitSide();
      nav.navigate(action);
    },
    lookAlong: (x: number, y: number, bearing: number) => {
      exitSide(false);
      nav.lookAlong(x, y, bearing);
    },
    fromSide,
    followCar,
    exitSide,
    setAngle: (next: FollowAngle) => {
      angle = next;
      reported = 0;
      dirty = true;
    },
    locateCar: (id: string) => {
      exitSide(false);
      const car = visible.find((v) => v[0] === id) ?? current.snap?.frame?.vehicles.find((v) => v[0] === id);
      if (car) {
        nav.locate({ x: car[1], y: car[2], scale: Math.max(7, Math.min(10, view.scale)) });
        select({ id });
        dirty = true;
      }
    },
    dispose: () => {
      disposed = true;
      demo.dispose();
      cancelAnimationFrame(frame);
      if (drawn?.roadStudy) g.clearRect(0, 0, w, h);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      map.remove();
      cache.dispose();
      local.clear();
      fleet.dispose();
      release(traffic);
      release(scene);
      renderer.dispose();
    },
  };
}
