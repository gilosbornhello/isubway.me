import type { Camera, Material, Mesh, Plane, Scene, WebGLProgram, WebGLRenderer } from 'three'

// 着色器提前编。搭城市的同时把材质交给显卡，它在后台编；头一次要画的那一帧就不用停下来等。
// 浏览器没有后台编译（KHR_parallel_shader_compile）时，three 当作早就编好了，取的时候照旧当场等，画出来一样。

/** 类型库漏了 isReady */
type Program = WebGLProgram & { isReady(): boolean }
export interface ShaderWarm {
  /** 把场景里新出现的材质交出去，不等结果。planes 是画它时开着的剖面：开了剖面是另一份着色器 */
  offer(renderer: WebGLRenderer, scene: Scene, camera: Camera, planes?: readonly Plane[]): void
  /** 编好的取回来，最多用这么多毫秒。全好了返回 true */
  take(renderer: WebGLRenderer, budgetMs: number): boolean
}

export function createShaderWarm(): ShaderWarm {
  const plain = new WeakSet<Material>(), cut = new WeakSet<Material>(), taken = new WeakSet<WebGLProgram>()
  return {
    offer(renderer, scene, camera, planes = []) {
      const { clippingPlanes } = renderer, offered = planes.length > 0 ? cut : plain
      renderer.clippingPlanes = [...planes]
      scene.traverse((item) => {
        const { material } = item as Partial<Mesh>
        if (!material || Array.isArray(material) || offered.has(material)) return
        offered.add(material)
        renderer.compile(item, camera, scene)
      })
      renderer.clippingPlanes = clippingPlanes
    },
    take(renderer, budgetMs) {
      const startMs = performance.now()
      let isDone = true
      for (const program of (renderer.info.programs ?? []) as Program[]) {
        if (taken.has(program)) continue
        if (performance.now() - startMs > budgetMs || !program.isReady()) { isDone = false; continue }
        taken.add(program)
        program.getUniforms() // 变量的位置也在这里取，头一次画时不再问
      }
      return isDone
    },
  }
}
