import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DxfViewer } from '../../../src/features/documents/viewer/components/DxfViewer';

const threeMocks = vi.hoisted(() => ({
  rendererConstructor: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
  failRenderer: false,
}));

vi.mock('three', () => {
  class Scene {
    children: unknown[] = [];
    add(object: unknown) {
      this.children.push(object);
    }
  }
  class OrthographicCamera {
    left = -1;
    right = 1;
    top = 1;
    bottom = -1;
    position = { x: 0, y: 0, z: 0 };
    updateProjectionMatrix() {}
  }
  class WebGLRenderer {
    domElement: HTMLCanvasElement;
    constructor(options: unknown) {
      threeMocks.rendererConstructor(options);
      if (threeMocks.failRenderer) throw new Error('WebGL desabilitado');
      this.domElement = document.createElement('canvas');
    }
    setPixelRatio() {}
    setSize() {}
    setClearColor() {}
    render() {
      threeMocks.render();
    }
    dispose() {
      threeMocks.dispose();
    }
  }
  class Color {
    r = 0.5;
    g = 0.6;
    b = 0.7;
    constructor(public hex: number) {}
    getHexString() {
      return '93c5fd';
    }
  }
  class BufferGeometry {
    setAttribute() {}
    dispose() {}
  }
  class BufferAttribute {
    constructor(
      public array: unknown,
      public itemSize: number
    ) {}
  }
  class LineBasicMaterial {
    dispose() {}
  }
  class LineSegments {
    constructor(
      public geometry: unknown,
      public material: unknown
    ) {}
  }
  class CanvasTexture {
    minFilter = 0;
    constructor(public canvas: unknown) {}
    dispose() {}
  }
  class SpriteMaterial {
    map: CanvasTexture | null;
    constructor(options: { map?: CanvasTexture }) {
      this.map = options.map ?? null;
    }
    dispose() {}
  }
  class Sprite {
    material: SpriteMaterial;
    position = { set() {} };
    scale = { set() {} };
    constructor(material: SpriteMaterial) {
      this.material = material;
    }
  }
  return {
    Scene,
    OrthographicCamera,
    WebGLRenderer,
    Color,
    BufferGeometry,
    BufferAttribute,
    LineBasicMaterial,
    LineSegments,
    CanvasTexture,
    SpriteMaterial,
    Sprite,
    LinearFilter: 1006,
  };
});

const MINIMAL_DXF = `0
SECTION
2
ENTITIES
0
LINE
8
CIVIL
10
0.0
20
0.0
11
10.0
21
5.0
0
LWPOLYLINE
8
CIVIL
90
3
70
1
10
0.0
20
10.0
10
4.0
20
10.0
10
4.0
20
13.0
0
CIRCLE
8
EQUIP
10
20.0
20
20.0
40
2.0
0
TEXT
8
ANOTACAO
10
1.0
20
2.0
40
2.5
1
TUBULACAO
0
ENDSEC
0
EOF
`;

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  threeMocks.failRenderer = false;
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DxfViewer — renderização WebGL e estados (Fase 3.6)', () => {
  it('baixa o DXF, monta a cena three.js e exibe controles de câmera', async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve(MINIMAL_DXF),
    });
    const context2d = {
      font: '',
      fillStyle: '',
      textBaseline: '',
      measureText: vi.fn(() => ({ width: 80 })),
      fillText: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context2d as unknown as CanvasRenderingContext2D
    );

    render(<DxfViewer fileUrl="https://cdn/planta.dxf" fileName="PLANTA.dxf" />);
    expect(screen.getByRole('status')).toHaveTextContent('Interpretando PLANTA.dxf...');

    expect(
      await screen.findByText(/DXF · 4 entidade\(s\) · 3 camada\(s\)/)
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://cdn/planta.dxf',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    await waitFor(() =>
      expect(threeMocks.rendererConstructor).toHaveBeenCalledWith({
        antialias: true,
        alpha: true,
      })
    );
    await waitFor(() => expect(threeMocks.render).toHaveBeenCalled());
    await waitFor(() =>
      expect(context2d.fillText).toHaveBeenCalledWith(
        'TUBULACAO',
        expect.any(Number),
        expect.any(Number)
      )
    );

    const canvas = screen.getByTestId('dxf-viewer').querySelector('canvas');
    expect(canvas).not.toBeNull();
    fireEvent.wheel(canvas!, { deltaY: 100 });
    fireEvent.wheel(canvas!, { deltaY: -100 });
    fireEvent.pointerDown(canvas!, { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(canvas!, { clientX: 30, clientY: 20, pointerId: 1 });
    fireEvent.pointerUp(canvas!, { pointerId: 1 });
    await user.click(screen.getByRole('button', { name: /Recentralizar/ }));
    expect(threeMocks.render.mock.calls.length).toBeGreaterThan(1);
  });

  it('exibe erro com link de download quando o DXF não é encontrado', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404, text: () => Promise.resolve('') });

    render(<DxfViewer fileUrl="https://cdn/ausente.dxf" fileName="AUSENTE.dxf" />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Falha ao baixar o DXF (HTTP 404).');
    expect(screen.getByRole('link', { name: 'Baixar DXF original' })).toHaveAttribute(
      'href',
      'https://cdn/ausente.dxf'
    );
    expect(screen.queryByText(/entidade\(s\)/)).not.toBeInTheDocument();
  });

  it('exibe erro de parse quando o conteúdo não é um DXF válido', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve('arquivo inválido'),
    });

    render(<DxfViewer fileUrl="https://cdn/invalido.dxf" fileName="INVALIDO.dxf" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Não foi possível interpretar o arquivo DXF.'
    );
  });

  it('exibe erro de rede retornado pelo fetch', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Falha de conexão'));

    render(<DxfViewer fileUrl="https://cdn/rede.dxf" fileName="REDE.dxf" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha de conexão');
  });

  it('informa quando WebGL está indisponível no dispositivo', async () => {
    threeMocks.failRenderer = true;
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: () => Promise.resolve(MINIMAL_DXF),
    });

    render(<DxfViewer fileUrl="https://cdn/planta.dxf" fileName="PLANTA.dxf" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'WebGL indisponível neste dispositivo para renderizar o DXF.'
    );
  });
});
