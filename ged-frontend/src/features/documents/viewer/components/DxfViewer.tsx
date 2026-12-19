import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { AlertCircle, Layers, Loader2, RotateCcw } from 'lucide-react';
import { fitOrthographicBounds, parseDxfGeometry, type DxfGeometry } from '../lib/dxf';

interface DxfViewerProps {
  fileUrl: string;
  fileName: string;
}

const LAYER_PALETTE = [
  0x93c5fd, 0x86efac, 0xfde68a, 0xf9a8d4, 0xc4b5fd, 0x67e8f9, 0xfca5a5,
];

type LoadState =
  | { status: 'loading'; url: string }
  | { status: 'error'; url: string; message: string }
  | { status: 'ready'; url: string; geometry: DxfGeometry };

function buildTextSprite(text: string, height: number, color: THREE.Color): THREE.Sprite | null {
  const canvas = document.createElement('canvas');
  const padding = 8;
  const fontPx = 48;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.font = `${fontPx}px sans-serif`;
  const measured = context.measureText(text);
  canvas.width = Math.max(2, Math.ceil(measured.width + padding * 2));
  canvas.height = fontPx + padding * 2;
  const drawContext = canvas.getContext('2d');
  if (!drawContext) return null;
  drawContext.font = `${fontPx}px sans-serif`;
  drawContext.fillStyle = `#${color.getHexString()}`;
  drawContext.textBaseline = 'middle';
  drawContext.fillText(text, padding, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(material);
  const worldHeight = Math.max(height * 1.2, 0.5);
  sprite.scale.set((worldHeight * canvas.width) / canvas.height, worldHeight, 1);
  return sprite;
}

/**
 * Visualizador DXF com three.js.
 *
 * O parse DXF → segmentos/textos é feito por `parseDxfGeometry` (puro e
 * testável). Aqui apenas montamos a cena WebGL, câmera ortográfica com
 * pan/zoom e o overlay de informações.
 */
export function DxfViewer({ fileUrl, fileName }: DxfViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  const [state, setState] = useState<LoadState>({ status: 'loading', url: fileUrl });

  // 1) Baixa e faz o parse do DXF
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const load = async () => {
      try {
        const response = await fetch(fileUrl, { signal: controller.signal });
        if (!response.ok) {
          throw new Error(`Falha ao baixar o DXF (HTTP ${response.status}).`);
        }
        const text = await response.text();
        const geometry = parseDxfGeometry(text);
        if (cancelled) return;
        setState({ status: 'ready', url: fileUrl, geometry });
      } catch (error: unknown) {
        if (cancelled) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        const message = error instanceof Error ? error.message : 'Falha ao carregar o arquivo DXF.';
        setState({ status: 'error', url: fileUrl, message });
      }
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [fileUrl]);

  const activeState: LoadState =
    state.url === fileUrl ? state : { status: 'loading', url: fileUrl };

  // 2) Monta a cena WebGL e os controles de câmera
  useEffect(() => {
    if (state.url !== fileUrl || state.status !== 'ready') return;
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const geometry = state.geometry;
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
    camera.position.z = 10;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      queueMicrotask(() => {
        if (cancelled) return;
        setState({
          status: 'error',
          url: fileUrl,
          message: 'WebGL indisponível neste dispositivo para renderizar o DXF.',
        });
      });
      return () => {
        cancelled = true;
      };
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(0x0f172a, 1);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    container.appendChild(renderer.domElement);

    const disposables: Array<{ dispose: () => void }> = [];

    try {
      // Linhas com cor por camada
      const colorCache = new Map<string, THREE.Color>();
      const layerColor = (layer: string): THREE.Color => {
        const cached = colorCache.get(layer);
        if (cached) return cached;
        let hash = 0;
        for (let index = 0; index < layer.length; index += 1) {
          hash = (hash * 31 + layer.charCodeAt(index)) >>> 0;
        }
        const hex = LAYER_PALETTE[hash % LAYER_PALETTE.length] ?? LAYER_PALETTE[0] ?? 0x93c5fd;
        const color = new THREE.Color(hex);
        colorCache.set(layer, color);
        return color;
      };

      const positions = new Float32Array(geometry.segments.length * 6);
      const colors = new Float32Array(geometry.segments.length * 6);
      geometry.segments.forEach((segment, index) => {
        const base = index * 6;
        positions[base] = segment.x1;
        positions[base + 1] = segment.y1;
        positions[base + 2] = 0;
        positions[base + 3] = segment.x2;
        positions[base + 4] = segment.y2;
        positions[base + 5] = 0;
        const color = layerColor(segment.layer);
        colors[base] = color.r;
        colors[base + 1] = color.g;
        colors[base + 2] = color.b;
        colors[base + 3] = color.r;
        colors[base + 4] = color.g;
        colors[base + 5] = color.b;
      });

      if (geometry.segments.length > 0) {
        const lineGeometry = new THREE.BufferGeometry();
        lineGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        lineGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const lineMaterial = new THREE.LineBasicMaterial({ vertexColors: true });
        const lines = new THREE.LineSegments(lineGeometry, lineMaterial);
        scene.add(lines);
        disposables.push(lineGeometry, lineMaterial);
      }

      // Textos como sprites (limitados para manter o desempenho)
      const maxTexts = 500;
      for (const text of geometry.texts.slice(0, maxTexts)) {
        const sprite = buildTextSprite(text.text, text.height, layerColor(text.layer));
        if (!sprite) continue;
        sprite.position.set(text.x, text.y, 0);
        scene.add(sprite);
        if (sprite.material instanceof THREE.SpriteMaterial) {
          if (sprite.material.map) disposables.push(sprite.material.map);
          disposables.push(sprite.material);
        }
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Erro ao montar a cena do DXF.';
      queueMicrotask(() => {
        if (!cancelled) setState({ status: 'error', url: fileUrl, message });
      });
      renderer.domElement.remove();
      renderer.dispose();
      disposables.forEach((item) => item.dispose());
      return () => {
        cancelled = true;
      };
    }

    const applyFit = () => {
      const currentWidth = Math.max(1, container.clientWidth);
      const currentHeight = Math.max(1, container.clientHeight);
      const fit = fitOrthographicBounds(geometry.bounds, currentWidth / currentHeight);
      camera.left = fit.left;
      camera.right = fit.right;
      camera.top = fit.top;
      camera.bottom = fit.bottom;
      camera.updateProjectionMatrix();
    };

    const render = () => renderer.render(scene, camera);

    applyFit();
    render();
    resetViewRef.current = () => {
      applyFit();
      render();
    };

    // Zoom com roda do mouse (centrado na tela)
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY > 0 ? 1.12 : 1 / 1.12;
      const centerX = (camera.left + camera.right) / 2;
      const centerY = (camera.top + camera.bottom) / 2;
      const halfWidth = ((camera.right - camera.left) / 2) * factor;
      const halfHeight = ((camera.top - camera.bottom) / 2) * factor;
      const minSpan = Math.max(
        (geometry.bounds.maxX - geometry.bounds.minX) * 0.005,
        (geometry.bounds.maxY - geometry.bounds.minY) * 0.005,
        0.01
      );
      if (halfWidth * 2 < minSpan && factor < 1) return;
      camera.left = centerX - halfWidth;
      camera.right = centerX + halfWidth;
      camera.top = centerY + halfHeight;
      camera.bottom = centerY - halfHeight;
      camera.updateProjectionMatrix();
      render();
    };

    // Pan com arraste do mouse
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const handlePointerDown = (event: PointerEvent) => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      renderer.domElement.setPointerCapture?.(event.pointerId);
    };
    const handlePointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      const deltaX = event.clientX - lastX;
      const deltaY = event.clientY - lastY;
      lastX = event.clientX;
      lastY = event.clientY;
      const worldPerPixelX = (camera.right - camera.left) / Math.max(1, container.clientWidth);
      const worldPerPixelY = (camera.top - camera.bottom) / Math.max(1, container.clientHeight);
      camera.left -= deltaX * worldPerPixelX;
      camera.right -= deltaX * worldPerPixelX;
      camera.top += deltaY * worldPerPixelY;
      camera.bottom += deltaY * worldPerPixelY;
      camera.updateProjectionMatrix();
      render();
    };
    const handlePointerUp = (event: PointerEvent) => {
      dragging = false;
      renderer.domElement.releasePointerCapture?.(event.pointerId);
    };

    const canvas = renderer.domElement;
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerUp);

    // Redimensionamento
    const resizeObserver = new ResizeObserver(() => {
      const nextWidth = Math.max(1, container.clientWidth);
      const nextHeight = Math.max(1, container.clientHeight);
      renderer.setSize(nextWidth, nextHeight);
      const centerX = (camera.left + camera.right) / 2;
      const centerY = (camera.top + camera.bottom) / 2;
      const worldWidth = camera.right - camera.left;
      const worldHeight = camera.top - camera.bottom;
      const aspect = nextWidth / nextHeight;
      let nextWorldWidth = worldWidth;
      let nextWorldHeight = worldHeight;
      if (worldWidth / worldHeight > aspect) {
        nextWorldHeight = worldWidth / aspect;
      } else {
        nextWorldWidth = worldHeight * aspect;
      }
      camera.left = centerX - nextWorldWidth / 2;
      camera.right = centerX + nextWorldWidth / 2;
      camera.top = centerY + nextWorldHeight / 2;
      camera.bottom = centerY - nextWorldHeight / 2;
      camera.updateProjectionMatrix();
      render();
    });
    resizeObserver.observe(container);

    return () => {
      cancelled = true;
      resizeObserver.disconnect();
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerUp);
      resetViewRef.current = null;
      disposables.forEach((item) => item.dispose());
      renderer.dispose();
      canvas.remove();
    };
  }, [state, fileUrl]);

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-900" data-testid="dxf-viewer">
      <div ref={containerRef} className="absolute inset-0" />

      {activeState.status === 'loading' && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900/80 text-slate-300"
          role="status"
        >
          <Loader2 className="h-6 w-6 animate-spin" />
          Interpretando {fileName || 'arquivo DXF'}...
        </div>
      )}

      {activeState.status === 'error' && (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900/90 p-6 text-center text-sm text-rose-300"
        >
          <AlertCircle className="h-7 w-7" />
          <p>{activeState.message}</p>
          <a
            href={fileUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded border border-rose-400/40 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/10"
          >
            Baixar DXF original
          </a>
        </div>
      )}

      {activeState.status === 'ready' && (
        <>
          <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-sm">
            <Layers className="h-3.5 w-3.5 text-blue-400" />
            <span>
              DXF · {activeState.geometry.entityCount} entidade(s) ·{' '}
              {activeState.geometry.layers.length} camada(s)
            </span>
          </div>
          <button
            type="button"
            onClick={() => resetViewRef.current?.()}
            className="absolute right-3 top-3 flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
            title="Recentralizar desenho"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Recentralizar
          </button>
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1 text-[10px] text-slate-400">
            Arraste para mover · roda do mouse para zoom
          </div>
        </>
      )}
    </div>
  );
}

export default DxfViewer;
