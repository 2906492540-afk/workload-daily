# 版本回退与重新上线说明

## 版本与标签

| 标签 | 内容 | 数据格式 | 备注 |
| --- | --- | --- | --- |
| `v1.2.0` | 旧版中文界面（人工 / 机具 / 按图纸编号选件，四段日报） | v2 | commit `42f5f54` |
| `v1.3.0` | 中文日报工作台 P0（任务型工程量、问题与报验、吨位进度、明日安排联动、配置化设置、人工机具自动带入；并保留 v1.2 兼容字段） | v3 | commit `b4d7f2f` |
| `v1.4.0` | 人工恢复 v1.2 分队 (主体/起重)·人种·加班结构；区域进度 UI 修复并移入「三、工程量」卡片末；日报工程量末尾输出区域统计 | v3 | commit `140bc3e` |
| `v1.5.0` | 3D 选件（PR-12-M2 模型包、漏检弹窗、撤销、已装台账、安装指引、今日模型选件写入日报）、全量 BOM 图纸选件、kg/t 单位显示修复 | v4 | commit `feca775` |
| `v1.6.0` | 安装指导卡（方向箭头、配套连接件列表/定位闪烁、定位按钮）；模型更新横幅、离线下载提示、工段管理、发布工具 | v4 | commit `b8a6548` |
| `v1.7.0` | 5 个工段 3D 选件包（PR-12-M1 ~ M5）；打开 / 切换工段自动从 bom.json 建立区域图纸清单（无需导入 PDF） | v4 | 当前 `main` 分支 |
| `v1.5.1` | 修复 3D 点选错位（三角形索引）；自动补漏清单勾选 + 3D 闪烁 | v4 | commit `9900fe5` |
| `v1.3.0` 及以后 | 新增「版本与回退」设置卡、`scripts/rollback.sh`、本说明 | — | 已推送到 GitHub Pages |

- 标签都打在 `main` 分支上；推送到 `main` 即触发 GitHub Pages 更新。
- 应用名 / 部署地址：`https://2906492540-afk.github.io/workload-daily/`。

## 一、数据兼容（回退不用手动改数据）

- **v1.3 / v1.4 / v1.5 每条日报记录保留旧版字段** `labor`（旧人工结构，v1.4 起为人工主数据）和 `machines`（旧机具结构）。直接回退到 `v1.2.0` 后，旧版可以照常打开、显示、继续填报这些记录，不需要转换。
- **v1.5（数据格式 v4）新增** 每条记录的 `parts`（模型选件明细）与 `ignored`（忽略清单）。回退到 v1.4.0 / v1.3.0 / v1.2.0 时这些字段会被旧版保留但不显示（旧版保存不会删除它们）。
- **第一次从 v3 升级到 v1.5 时**，原始数据会自动备份到浏览器 `localStorage` 的 `workload-db-pre-v4` 键（只备份一次，不覆盖）。
- **第一次从旧版升级到 v1.3 时**，原始数据会自动备份到浏览器 `localStorage` 的 `workload-db-pre-v3` 键（只备份一次，不覆盖）。需要时可在浏览器控制台执行
  `localStorage.getItem('workload-db-pre-v3')` 查看。
- **旧版里唯一的已知提示**：如果旧版的日报模板还是 v1.3 的五段式模板（含 `{issues}`），用旧版生成日报时会原样出现 `{issues}`。处理办法二选一：
  1. 在旧版「设置 → 日报文本模板」点「恢复默认模板」→「保存设置」；
  2. 回退前在 v1.3「设置 → 版本与回退 → 导出 v1.2 兼容备份」，回退后在旧版「设置 → 导入备份」（该备份已带 v1.2 模板，同时把设置和记录恢复为旧版可读格式）。
- **回退期间用旧版填报的新数据**仍是旧格式（`version: 2`）。重新上线 v1.3 后首次打开会自动迁移回 v3；旧版保存时不会删除记录里已有的 v3 专属字段（任务、问题、区域状态等会保留，但旧版界面不显示）。
- **App 内入口**：「设置 → 版本与回退」可以查看当前版本、`检查更新`（刷新 Service Worker 缓存并重载）和「导出 v1.2 兼容备份」。

## 二、回退到 v1.2.0（推荐：保留历史，不 force push）

在已克隆本仓库、且有 origin 推送权限的电脑上执行（Git Bash / macOS / Linux）：

```bash
git fetch origin --tags
git checkout main
git pull --ff-only origin main
git revert --no-edit v1.2.0..HEAD
git push origin main
```

或直接用脚本：

```bash
scripts/rollback.sh to-v1.2       # 等价于上面的 git revert；也可：scripts/rollback.sh to v1.2.0
```

- 原理：把 `v1.2.0` 之后的所有提交用 `git revert` 生成反向提交再推送，**不改写历史**，之后可一键重新上线。
- 等 GitHub Pages 部署完成（通常 1–2 分钟）后验证：打开站点，进入「设置」，版本号应显示回退后的旧版界面（无「版本与回退」卡）。
- 手机端：关闭桌面图标 App 再打开；或在页面里刷新两次；或在旧版里没有任何更新按钮时，等 Service Worker 自动更新（导航请求会先拿新版本，再重载一次生效）。如有疑问，可在浏览器/App 设置里清除该站点缓存后重新打开（**不要清除站点数据**，否则本地日报会被清掉！）。

## 三、重新上线 v1.7.0

> 注意：回退到 v1.2.0 后，工作区里的 `scripts/rollback.sh` 也会随之被撤销（它最早属于 v1.3.0）。重新上线前先从标签取回脚本（或在回退前把它复制到仓库外留存）：

```bash
git show v1.7.0:scripts/rollback.sh > /tmp/rollback.sh
bash /tmp/rollback.sh re-release
```

或手工（按「新 → 旧」顺序撤销回退提交）：

```bash
git log --format=%H --grep='^Revert "' v1.7.0..main   # 得到回退提交列表（最新在前）
git revert --no-edit <上面列出的提交...>
git push origin main
```

## 四、其他

- 查看状态：`scripts/rollback.sh status`
- 验证代码：`node --check js/app.js`；兼容测试（jsdom）：`node test_rollback.mjs` → 20 项全部通过（旧版本字段双写/主数据、首次自动备份、旧版读取 v3 数据并生成日报、旧版保存后再被新版迁移）。
- 回退到其他标签：`scripts/rollback.sh to <tag>`；重新上线其他版本：`RELEASE_TAG=v1.x.0 scripts/rollback.sh re-release`。
- 刷新缓存：修改 `js/app.js`、`css/style.css` 等资源后，必须同步改 `sw.js` 的 `VERSION`，否则已安装用户会继续用旧缓存。当前为 `v1.7.0`；回退到 v1.2.0 后旧版为 `v1.2.0`，重新上线时脚本默认回到 `v1.7.0`（也可用 `RELEASE_TAG=v1.5.1` 指定其他版本）。
- 回退到 v1.4.0（仅撤销 v1.5 的改动）：`scripts/rollback.sh to v1.4.0`；此时旧版看不到 3D 选件明细，但人工 / 机具 / 日报仍可正常使用。
