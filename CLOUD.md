# 云壳体积光扩展

在经线方盒的六面射线上叠加世界坐标的球壳体积云。全景仍是可换的远底，云壳与底图姿态无关；
另产出只含浮点数据的“浮点件”，脱离原场景文件后仍可逐纹素查询云光、透射并合成插景、重做标定。

## 规则与落点

| 工单规则 | 实现 | 检查（`npm run check:cloud`，20 项） |
| --- | --- | --- |
| 场记逐壳给球心、内外半径、消光、线性发光色；眼点可变 | `cloud-validation.js`、`cloud-scene.js` 的 `shell`/`traceScene` | `arbitraryEye`、`worldFixed` |
| 只有实穿云料累积光和消光；空腔、切点没有长度 | `cloud-ray.js` 的 `sphereSpan`/`shellSpan`（相切 `disc≤0` 返回空） | `tangent`、`insideCavity` |
| 重叠壳同时发光并消光 | `cloudSegments` 事件扫描合并同程活跃壳 | `overlap` |
| 发光按消光乘该层发光色，近段透射衰减后方光 | `integrate`：τ=Σσ·L，权重 T·(σᵢ/Σσ)·(1−e⁻τ) | `emission`（独立公式对拍） |
| 任意非负米深查询；最远云段之后不变 | `integrate(segments,t)`，负深抛错 | `horizon` |
| 改底图姿态云壳保持世界坐标；任意方向查云光 | 云查询不接收姿态；`renderCloudFaces(scene,eye,size,background)` 背景单独注入 | `worldFixed`、`swappableBase` |
| 十字图与六面公共射线一致 | 六面与浮点件共用 `rayDirection`，`locate` 回查同面同坐标 | `sharedRays` |
| 交件含可换底六面 | `renderCloudFaces` + 原有 `cross` | `swappableBase`（演示：`out/cross-{dark,bright}.ppm`） |
| 脱离场景查任意非负米深云光与透射 | `cloud-bake.js` 的 `bake`/`queryBaked`（格式 `cloud-bake/1`） | `bakeParity` |
| 同纹素≤2 条线性插景、按米深与覆盖率；同深按来件顺序 | `cloud-inserts.js` 的 `prepareInserts`/`composite` | `insertOrder` |
| 无效或零覆盖略过、满覆盖切断其后、插景前云光不遮 | `normalizeInsert` 过滤；事件扫描中 coverage=1 置 `cut` | `insertRules` |
| 深度码 = 码×比例+偏移，整图同一对，不得为负 | `cloud-calibration.js` 的 `calibrate` 先过非负再对实测 | `calibrationNone`（含负深位置） |
| 逐通道用未取整线性合成值核闭区间 | `measureFit` 闭区间含端点比对 | `calibrationUnique/Multiple/None` |
| 唯一自动交整图；多解留候选与分歧纹素；无解给排除证据 | 返回 `status: unique/multiple/none`，多解带 `differing`，无解带 `exclusion` | 三个 `calibration*` |
| 现场与浮点件重开同结论；已知米深插景直接可用 | 两侧都以分段数组喂同一 `composite`；`applyKnown` | `calibrationParity`、`knownParity` |
| 回读与插景线性逐通道误差 ≤ 0.001 | 同一 `integrate` 路径，检查中实测误差为 0 | `tolerance` |

## 模块

- `domain/cloud-validation.js`：壳、眼点、深度的有限性与几何校验。
- `domain/cloud-ray.js`：射线-球区间、壳区间、重叠分段、体积积分与六面射线方向。
- `domain/cloud-scene.js`：世界坐标场景查询与可换底六面渲染（线性 over，输出仍走 sRGB 编码字节）。
- `domain/cloud-bake.js`：浮点件烤平、纹素索引、脱离场景回读、方向探针。
- `domain/cloud-inserts.js`：插景规范化与云料/插景统一事件扫描合成（全程未取整线性值）。
- `domain/cloud-calibration.js`：候选 (比例,偏移) 组合、非负约束、闭区间相容、三分支结论与自动交件。
- `tools/cloud-workflow.js`：20 项规则检查；`tools/cloud-demo.js`：端到端演示，产物在 `out/`。

## 命令

```sh
npm run check:cloud   # 云壳 18 项
npm run check         # 原方盒 10 项
npm run demo:cloud    # 生成 out/ 下十字 PPM、浮点件 JSON、标定报告
```

浮点件是纯 JSON（`eye`、六面 `texels[].dir` 与 `segments[]`，段内只留消光与线性发光色），
任何只拿到该文件的进程都能复现全部查询与合成，不依赖原场景壳表。
