# 可折灯箱排印与复验工具（tools/lightbox）

把 `domain/` 的 2:1 全景六面重投影能力延伸为“工单 → 最优一体网排法 → 纸面印图 → 折裁图 → 逐面像素记录 → 独立复验”的离线流水线。零第三方依赖，仅用 Node 22 内置模块。

## 命令

```sh
# 1) 按工单出全部交付物（默认读 deliverables/work-order.json）
npm run lightbox -- [work-order.json]

# 2) 独立复验（只读印图/折裁图/记录/工单 + 现有 domain 参照实现）
npm run lightbox:verify -- [work-order.json] [artifacts-dir]

# 3) 负向测试：缺面 / 镜像 / 裁边反接 / 记录篡改 必须全部拒装
npm run lightbox:negative

# 4) 排法普查（外接矩形分布、11 种 Cube Net 复现）
npm run lightbox:explore -- [work-order.json]
```

`verify.js` 退出码：`0` = ACCEPT；`2` = REJECT；`1` = 工具异常。

## 模块

| 文件 | 职责 |
| --- | --- |
| `cube-model.js` | 从 `domain/faces.js` 的面基向量与 `domain/projection.js` 的 `direction/locate` 推导 8 顶点、12 棱、每面四边→棱/端点；纸格坐标与四分之一旋转的角映射；跨共格边的定向传播（端点逐格点一致才允许，镜像对齐返回 null）。 |
| `layout-search.js` | 从正面锚格与上沿出发，DFS 枚举全部六面一体网（250 种带标签/朝向排法 @6×5 锚(2,2)），校验恰 5 条共格边且端点一致，构造 7 对裁边与端点对应，按工单白名单过滤并以外接矩形面积（格数）最小优选。 |
| `png-codec.js` | 零依赖 PNG 编码（RGBA/RGB，zlib）与解码（五种过滤器、8-bit）。 |
| `fold-cut-svg.js` | 生成 `fold-cut.svg`：内嵌 `print.png`，叠加纸格、5 条绿色折痕（折1–折5）、7 组彩色裁边虚线与 K 徽章、14 个端点码（n a/n b）、锚格与上沿箭头、配对表。 |
| `make-deliverables.js` | 主生成器：加载工单/全景 → `enumerateLayouts` → 用 `domain/rotation.js`+`render.js`+`sampling.js` 渲染六面规范瓦片 → 按 k 旋转做**像素置换**拼装 `print.png`（整张可用纸格）与 `print-bbox.png`（最小外接矩形紧裁剪）→ 写 `proof-faces/0..5-*.png`（原图顺序）、`pixel-proof.jsonl`（每像素一条全链记录）、`fold-cut.json`、`pixel-proof-summary.json`、`source-panorama.png`、`fold-cut.svg`。 |
| `verify.js` | 独立复验器（自带第二套几何推导，不 import 生成器/搜索的几何逻辑；仅用 `layout-search` 作最优性 oracle）。输出 `acceptance-report.json` 与 `验收报告.md`。 |
| `negative-test.js` | 在 `.tmp/lightbox-negative/` 复制交付物并施加四类篡改，断言复验器裁决与拒装代码；报告另存 `deliverables/negative-test-report.json`。 |
| `explore.js` | 普查与几何完整性自检（枚举自由多边形应恰为 11 种 Cube Net）。 |

## 工单 schema（lightbox-work-order/1）

```jsonc
{
  "schema": "lightbox-work-order/1",
  "id": "LX-...",
  "edgeLengthPx": 64,            // 每面印图像素边长（沿用 validation 的 16–256）
  "edgeLengthMm": 200,
  "paper": {"cols": 6, "rows": 5, "cellMm": 200}, // 可用纸格（col 向右、row 向下，0 起）
  "anchor": {"face": "pz", "col": 2, "row": 2},   // 正面锚格
  "frontTop": "up",               // up|right|down|left：正面规范 T 边（世界 +Y）朝向的纸边
  "allowedCutEdges": ["nx|ny", ...], // 只许裁开的箱棱（12 棱 id，按 FACE_ORDER 索引排序）
  "source": {"kind": "demo", "pose": {"yaw": 0, "pitch": 0, "roll": 0}},
  "selection": {"objective": "minimum-bounding-rectangle-area-cells",
               "tieBreak": ["areaCells","widthCells","heightCells","signature"]},
  "verify": {"pixelTolerance": 0, "requireExactPixels": true}
}
```

棱 id 规则：两个相邻面 id 按 `domain/faces.js` 的键序（`px,nx,py,ny,pz,nz`）排序后以 `|` 连接，共 12 条；相对面（px↔nx、py↔ny、pz↔nz）不是棱。

`source.kind`：`demo` 使用 `domain/demo.js` 的 512×256 内置全景；`file` 时读取 `source.path`（PNG，须满足 2:1 与 4–4096 宽校验）。姿态角沿用 `domain/rotation.js` 的旋转顺序。

## 方向与端点约定（与现有投影严格一致）

- 规范瓦片 `T_f` 像素 (x,y) 经 `grid.coordinate` 得 (u,v)，由 `projection.direction(f,u,v)=normalize(N_f+u·R_f+v·D_f)` 得世界射线；`faces.js` 中每个面的 `(right,down,axis)` 即其瓦片 x+/y+ 与外法向。
- 纸格内旋转 `k∈{0,1,2,3}` 为规范瓦片**顺时针** k 次 90° 的像素置换：`(x,y) → (S-1-y, x)`（k=1）等；全程整数像素搬运，无插值、无镜像。
- 跨共格边铰接时，邻面 k 由“同一线段的绝对格点必须归属同一方盒顶点”唯一确定；若只能靠反射对齐则该排法被拒。
- 裁边配对 K1..K7 对应 7 条非铰链棱；每对两个纸边各有两个端点，端点码 `Kna/Knb`（n=配对序号，a/b 按顶点 key 排序）在两侧各出现一次，同码折叠后重合为同一 8 顶点之一。

## 复验裁决代码

| 代码 | 触发 |
| --- | --- |
| `WORK_ORDER_INVALID` | 工单字段/白名单/源全景非法 |
| `ARTIFACT_MISSING` / `PRINT_DECODE` / `PRINT_DIMENSIONS` | 产物缺失或印图不可解码/尺寸错 |
| `ARTIFACT_TAMPER` | 文件哈希与 fold-cut/summary 声明不符；或 `source-panorama.png` 与工单源全景不一致 |
| `SOURCE_SNAPSHOT` | 源全景快照解码/核对异常 |
| `MISSING_FACE` | 面数≠6、重复/未知面、锚格或上沿不符、登记格空白、未登记格有像素、格越界 |
| `MIRROR_DETECTED` | 任一面存在精确镜像匹配（4 旋转×4 镜像枚举） |
| `ORIENTATION_PIXEL` | 图注旋转复位后像素与射线重渲染不一致 |
| `PIXEL_RECORD` | JSONL 任一行的射线/经纬/纹素/颜色/纸格/印图链不一致 |
| `CUT_REVERSED` | 折痕/裁边端点几何重算与图注不符、配对交叉、棱 partition 不完整、裁边越白名单 |
| `OPTIMALITY` | 交付签名不等于枚举最优 |
| `SVG_DIAGRAM` | SVG 结构/内嵌印图哈希/标注缺失 |
