# dsh-phone-draw

在手机上用本地扩散模型出图，作为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 插件运行。

**不需要联网推理、不需要 root、不需要电脑。** 引擎随包附送，模型在面板里一键下载。

```
dsh-go → draw_image / img2img 工具 → sd-cli（手机 CPU）→ SD-Turbo → PNG
```

512×512 / 4 步约 45 秒（骁龙 8 Elite 实测）。

## 功能

- **`draw_image` 工具**：文生图，智能体直接调用，支持尺寸、步数、CFG、采样器、种子
- **`img2img` 工具**：图生图，传入本机图片路径 + 提示词 + `strength`（0.05–1，默认 0.75）按原图重绘/修改
- **dsh-go 原生功能菜单面板**：在 dsh-go 2.1.0+ 的「功能」菜单里显示「手机本地生图」，原生界面展示引擎/模型状态、当前模型、默认参数和提示词，带「刷新状态」「复制提示词」按钮
- **调整面板**（插件设置页）：
  - 图片尺寸 + 512/640/768/1024 预设
  - 主模型 / TAESD 解码器两个下拉
  - 默认提示词与反向提示词
  - 步数、CFG、采样器、CPU 线程
- **模型管理**：列出、删除（带使用中保护）、从 URL 导入（流式下载 + 进度条）
- **内置下载**：7 个预置模型直链，点一下就装
- **引擎自举**：首次加载自动把包内 `bin/sd-cli` 展开到 `$DSH_HOME`，无需 root

## 安装

### 从插件市场（推荐）

在 dsh-go 的插件市场里添加索引：

```
https://liy575596.github.io/dsh-phone-draw/market/index.json
```

然后搜索「手机本地生图」安装。

### 手动安装

```bash
# 从 GitHub 安装（需要 pnpm 在 PATH 里）
dsh plugin install git+https://github.com/liy575596/dsh-phone-draw.git
```

或者把本仓库目录放进 profile 的 `node_modules/`，并在 `package.json` 的 `dsh.profile.bundles` 里加上 `dsh-phone-draw`。

### 装完之后

1. 重启 dsh-go（引擎自动展开到 `$DSH_HOME/phone-draw/bin/sd-cli`）
2. 左侧菜单 → 插件 → **手机本地生图**
3. 滑到「内置下载」，点 **SD-Turbo**（5.21 GB）和 **TAESD**（9.8 MB）
4. 回会话说「画一只蓝鲸」

## 内置模型

| 名称 | 类型 | 大小 | 说明 |
|---|---|---|---|
| SD-Turbo | 主模型 | 5.21 GB | 4 步出图，手机首选 |
| SD 1.5 (emaonly) | 主模型 | 4.27 GB | 经典底模，20 步 |
| DreamShaper 8 | 主模型 | 2.13 GB | 写实与插画兼顾 |
| Counterfeit V2.5 | 主模型 | 2.13 GB | 二次元专精 |
| majicMIX realistic v6 | 主模型 | 2.13 GB | 写实人像 |
| TAESD (SD1.x) | 解码器 | 9.8 MB | VAE 31s → 3s，建议装 |
| TAESDXL (SDXL) | 解码器 | 9.8 MB | 跑 SDXL 时才需要 |

全部走 `hf-mirror.com` 直链。也可以自己贴任意 http/https 直链导入。

## 文件布局

```
$DSH_HOME/phone-draw/
├── bin/sd-cli          推理引擎（首次加载时从包内自举，46MB）
└── models/             模型权重
    ├── sd_turbo.safetensors
    └── taesd.safetensors
$DSH_HOME/phone-draw-settings.json    面板设置
```

早期用 root 装在 `/opt/phone-draw` 的布局仍兼容，作为回退。

## 为什么不需要 root

dsh 进程以 app 用户运行，`$DSH_HOME`（即 `/root/.dsh`）本来就属于它：
- 写文件不需要额外权限
- SELinux 标签由内核按进程 domain 自动打上（实测即使是裸 `app_data_file:s0` 也能执行）
- 自举时自己 `chmod 755`

唯一需要 root 的场景是从外部用 adb 往 rootfs 推文件——而插件自己动手就绕开了。

## 限制

- 只支持 **aarch64 + glibc** 的 dsh-go rootfs（Ubuntu 24.04）。其他架构需自行编译 `bin/sd-cli`
- 随包二进制按 **ARMv8.6-A（dotprod/i8mm/bf16/fp16）** 编译，骁龙 8 Elite 最优；更老的芯片能跑但用不上全部加速
- CPU 推理，1024×1024 明显变慢；SDXL 单张 5-10 分钟，不实用
- Q4_0 量化模型不要用：CPU 上要反复反量化，实测比 fp16 慢 4 倍

## 自己编译引擎

```bash
# 在手机的 dsh-go rootfs 里（需要 root，或用 Termux）
bash build-engine.sh
```

脚本会装好工具链、拉 stable-diffusion.cpp、用显式 ARMv8.6 指令集编译，并处理几个已知的坑：
`name_conversion.cpp` 缺 `<set>`、`-mcpu=native` 在 chroot 里探测失败、apt 卡死、dpkg 的 devpts 问题。

## 许可

MIT。推理引擎 [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) 为 MIT；
内置模型各有自己的许可（SD-Turbo 为 Stability AI Community License，TAESD 为 MIT，社区模型请自行确认）。
