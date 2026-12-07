# 经线方盒

全景天空盒定向校样器。把 2:1 等距柱状全景和三个姿态角反投影到六面；检查邻面边界方向和世界射线，输出六面十字 PNG。

## 启动

需要 Node.js 22 和带 ES Modules、Canvas 的现代浏览器。Linux 可直接执行以下命令。

```sh
npm run build
npm start
```

在浏览器打开 `http://127.0.0.1:8080`。用 `PORT` 修改端口。

用内置全景或打开 2:1 图片，设置偏航、俯仰、滚转和面边长。点击十字图查看所属方盒面及源采样方向。导出 PNG 和方向 JSON。

运行 `npm run check` 可执行内置样例的 10 个主流程检查。

## 可折灯箱排印（六面全景 → 工单排法 → 印图/折裁图/像素记录 → 独立复验）

`tools/lightbox/` 在同一套全景旋转与取样领域模块之上实现灯箱工单流水线，交付物在 `deliverables/`：

```sh
npm run lightbox          # 按 deliverables/work-order.json 出印图、折裁图、逐面像素记录
npm run lightbox:verify  # 只读四类产物独立复验（方向/端点/复原像素/最优排法），写验收报告
npm run lightbox:negative# 缺面/镜像/裁边反接/记录篡改负向测试（必须全部拒装）
npm run lightbox:explore # 排法普查（应复现全部 11 种 Cube Net）
```

工单字段、棱/端点约定与裁决代码见 `tools/lightbox/README.md`；本次工单的参数、选法与复验结论见 `deliverables/交付说明.md`。
