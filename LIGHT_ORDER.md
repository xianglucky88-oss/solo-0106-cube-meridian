# 灯域工单：球面灯域拆分与独立六面底图

在「经线方盒」的等距柱状投影能力之上，本目录实现工单驱动的**灯拆分 / 重摆 / 六面编码**流水线。
全部领域逻辑位于 `domain/light/`（无第三方依赖、同构 ESM），Node 工具位于 `tools/`，
自带合成工单与 13 个端到端场景：`npm run light`（或 `npm run check -- light`）。

## 工单（order JSON）

```jsonc
{
  "id": "order-001",
  "grid": { "width": 128, "height": 64 },      // 与两张 PNG 同尺寸且为 2:1
  "cube": { "size": 16, "orientation": { "yaw": 0, "pitch": 0, "roll": 0 } },
  // 各通道有限线性码（升序线性密度值）与逐通道码值误差（同码单位）
  "codes": {
    "r": [0, 0.03125, 0.0625, "...", 1.0],
    "g": [0, 0.04167, "...", 1.0],
    "b": [0, 0.025, "...", 1.0]
  },
  "tolerance": { "r": 0.02, "g": 0.025, "b": 0.015 },
  "ratioTolerance": 0.02,        // 分区本色比例的绝对误差容限
  "totalTolerance": { "r": 0.006, "g": 0.008, "b": 0.008 },
  "negativeEpsilon": 1e-9,
  "domains": [
    {
      "id": "lamp-east",
      "boundary": [[22.5, 28.125], [56.25, 28.125], [56.25, -8.4375], [22.5, -8.4375]],
      "placement": {
        "rotation": { "yaw": 35, "pitch": 0, "roll": 0 },
        "scale": { "center": { "lon": 39.375, "lat": 9.84375 }, "factor": 0.9 }
      }
    },
    { "id": "lamp-seam", "boundary": [[171.56, 14.06], [194.06, 14.06], [194.06, -14.06], [171.56, -14.06]] },
    { "id": "lamp-corner", "pieces": [ /* 环 A */, /* 环 B，与 A 共角 */ ] }
  ],
  "partitions": [
    { "id": "P", "boundary": [[-180, 90], [-90, 90], [-90, -90], [-180, -90]], "lightId": null }
  ],
  "inputs": { "panorama": "panorama.png", "reference": "reference.png" }
}
```

- 坐标为等经纬度：`lon ∈ [-180,180]`（展开环可写超出范围表达跨缝），`lat ∈ [-90,90]`；
  约定与 `domain/projection.js` 一致（`lon=atan2(x,z)`，前向 +Z 为 lon 0）。
- 图片描述支持：相对/绝对 PNG 路径、`.rgba` 原始 RGBA、内联 `{width,height,dataBase64}` 或 `{width,height,data:number[]}`。
- 通道也可用 `"channels": [{ "id":"r", "index":0, "codes":[...], "tolerance":0.02, "fullScale":1 }]` 给出。
- 灯域可用 `boundary`（单环）或 `pieces`（同一灯的多片环）；跨经缝副本与共角片一律按 `id` 合并为同一灯。
- `partitions` 必须互不重叠（共边/共角零面积允许）；分区与灯一样可带 `placement`（旋转 + 大圆角缩放）。

## 计量与几何约定

- 源像素 `(x,y)` 的等经纬足迹边界为
  `lon∈[(x/W−0.5)·360, ((x+1)/W−0.5)·360]`、
  `lat∈[(0.5−(y+1)/H)·180, (0.5−y/H)·180]`，
  精确立体角 `Ω_p = Δλ·(sinφ_hi − sinφ_lo)`（弧度）。
- 灯域边界与像素足迹的实交立体角用 Sutherland–Hodgman 裁剪 + Green 公式
  `∬_R cosφ dλ dφ = −∮ sinφ dλ` 精确求值；跨经缝按 `±360°` 周期副本累加。
- 线性差 `Δ_c(p) = linear(P_c(p)) − linear(R_c(p))`（sRGB 字节经 `domain/color.js` 解码到线性光）。
- 每灯报告（`report.json -> lights[]`）：
  - `occupiedOmega`：**实占立体角**（sr）与占全球比例；
  - `net[3]`：逐色净光量 `Q_{L,c} = Σ_p ω(D_L∩E_p)·Δ_c(p)`（线性码单位 × sr）；
  - `luminanceCenter`：以线性 Rec.709 亮度 `0.2126R+0.7152G+0.0722B` 与实占立体角加权的亮度中心（经纬度/向量），
    另给逐色中心 `channelCenters`；
  - `coveredPixels`、`pieceCount`、冲突明细。
- 大圆角缩放：对每个边界顶点求到中心的大圆角距 θ，新角距为 `factor·θ`（沿同一大圆弧 slerp），
  **缩放前后 θ 与 factor·θ 都必须 < 90°**，否则判约束无解。旋转复用 `domain/rotation.js` 的 yaw/pitch/roll 约定。

## 生产流水线（`domain/light/order.js:runWorkOrder`）

1. **实测与冲突闸门**：逐灯计量；灯内任一覆盖像素在任意图中 alpha=0 / 缺失掩码，
   或任一通道出现 `Δ_c < −negativeEpsilon`，记 `missing-measurement` / `negative-difference` 冲突。
   只要存在冲突，裁决 `conflict`：产物为**逐字节保留的原全景** `original-panorama.png`
   （文件输入直接复制）与 `conflict-report.json`，不产出底图/成品码。
2. **重摆规划**：变换灯域与分区，校验 90° 约束与分区互不重叠；违例 → `infeasible`。
3. **独立六面底图**：底图字段在灯域内取参考、域外取原图；边界切过的像素按域内/域外实占立体角混合。
   对六面每个格（gnomonic `u,v∈[-1,1]`）求格足迹与源像素的立体角加权均值 `μ_{face,i,j,c}`，
   量化到该通道有限码表中最近码；若最近码距离 > `tolerance[c]` → `base-code-tolerance`，判无解。
4. **重摆灯码分配**：放置域对每格的实际覆灯比例 `f_{L,C}` 由格内 gnomonic 求积
   （雅可比 `dΩ=du dv/(1+u²+v²)^(3/2)`）得到；每灯保持实测 `Q`，按域内均匀密度铺开，
   目标增量 `δ*_{C,c}=Σ_L (Q_{L,c}/Ω(放置域_L))·f_{L,C}`。
   分配器在有限码表上做有界贪心收敛，逐格强制：
   - 未覆灯格 `δ=0`（保持底码）；
   - `0 ≤ δ_c = 成品码−底码 ≤ min(M_c−底码, M_c·f_C)`，`M_c` 为通道上限（满幅）；
   - 成品码属于码表且 `≤ M_c`；
   - 码网格立体角加权总量 `Σ_C δ_c·Ω_C` 收敛到源实测 `Σ_L Q_{L,c}`。
   码量不足以在工单总误差内守恒 → `code-total-insufficient`，判无解。
5. **重开核对**（`domain/light/verify.js`，与落盘 JSON 同一入口）：重新计量源图，
   从 `base-codes.json` / `finished-codes.json` 重开码网格，按**格内均匀光量密度**
   （码值 × 精确格立体角 × 分区覆格比例）核对：
   - 逐色灯总量对实际线性差总量（容限 `totalTolerance`）；
   - 各分区占**本色（底图）总量**的比例：源字段立体角积分 vs 重开码网格（容限 `ratioTolerance`）；
   - 底码相对加权均值在码值误差内；成品增量界与通道上限；
   - 源零量通道（`Q_c≈0`）只验总量（该通道成品码恒等于底码），标记 `total-only`。
6. **签件与保留**：全部通过才 `signed`，写六面 PNG（线性码经 sRGB 编码的预览）、十字图、
   精确码 JSON 与 `report.json`，并在状态目录生成带 SHA-256 清单的签件包与 `last-signed.json`。
   任何 `infeasible`（码量不足、90° 约束、分区重叠、核对失败等）只写 `report.json`/`retained.json`，
   **不改动上一次签件包与 `last-signed.json`**。

## 命令

```sh
# 内置合成工单（128×64 全景 + 参考，3 个灯域含跨经缝/共角，4 个条带分区，16 面边长）
node tools/light-order.js --demo
npm run order -- --demo

# 处理自己的工单目录
node tools/light-order.js /path/to/order.json --out /path/to/out --state /path/to/state

# 只重开已有产物做独立核对（码 JSON + PNG 往返 + 总量/比例）
node tools/light-order.js verify /path/to/order.json /path/to/light-out

# 13 个合成场景的断言套件（几何解析值、冲突、零通道、码不足、约束无解、签件保留、磁盘重开）
npm run light
npm run check -- light
```

`--demo` 产物在 `light-demo/light-out/`：`base-faces/`、`finished-faces/`（六面 PNG）、
`base-cross.png`、`finished-cross.png`、`base-codes.json`、`finished-codes.json`（权威码网格）、
`report.json`（灯量/中心/分区/全部核对项）、`.state/signed/<order>-<hash>/`（签件包）。

## 作为库使用

```js
import {runWorkOrder} from './domain/light/order.js';
import {verifyFromGrids} from './domain/light/verify.js';
const result = runWorkOrder(order, {panorama, reference}); // 栅格 {width,height,data:Uint8ClampedArray RGBA}
// result.status: 'signed' | 'conflict' | 'infeasible'
```

`tools/light-png.js` 是零依赖 8-bit PNG 编解码器；`tools/light-io.js` 负责工单加载、
产物落盘、签件快照与上次签件保留。领域模块不引用 Node API，可在浏览器侧复用。
