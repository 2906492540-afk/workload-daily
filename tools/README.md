# tools

## publish_model.py：发布模型包到站点

模型包由电脑端打包脚本生成（包含 `manifest.json`、`parts.json`、`links.json`、`model.glb`）。发布：

```bash
python tools/publish_model.py --src <模型包目录> --area PR-12-M2 --name "PR-12-M2 钢结构" --push
```

脚本会重算每个文件的大小与 sha256、复制到 `models/<工段>/`、更新 `models/index.json`，加 `--push` 时提交并推送到 `main`。
手机端打开应用后会自动请求 `models/index.json`（no-store）；如果本地缓存版本旧，3D 页面顶部会提示「发现新模型，点此更新」。
