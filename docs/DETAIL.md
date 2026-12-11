# 手机本地生图（dsh-phone-draw）

在手机 CPU 上用 [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) 跑扩散模型，把出图能力直接给 dsh-go 里的智能体。不联网、不调外部生图 app、不走云。

## 这个插件做什么

注册一个模型可见工具 `draw_image`：

| 参数 | 说明 |
|---|---|
| `prompt` | 画面描述，英文标签式最好 |
| `negative` | 反向提示词 |
| `width` / `height` | 默认 512×512，自动取整到 8 的倍数 |
| `steps` | 默认 8（SD-Turbo / LCM 够用） |
| `cfg` | 默认 1 |
| `sampler` | `lcm` / `euler_a` / `euler` / `dpm++2m` / `dpm2` / `heun` |
| `seed` | 固定可复现 |
| `threads` | CPU 线程，默认 4 |
| `outDir` | 输出目录，默认临时目录下的 `phone-draw/` |

返回 PNG 的绝对路径、尺寸、耗时和种子。智能体拿到路径后在回复里用 `![描述](路径)` 显示。

## 前置条件

1. 手机内置 Ubuntu rootfs 里编译好 `sd-cli`（`/opt/phone-draw/bin/sd-cli`）
2. 模型权重放在 `/opt/phone-draw/models/`（默认找 `sd15.safetensors`，可用 `PHONE_DRAW_MODEL` 或工具参数覆盖）

两者都由仓库根目录的 `deploy.sh` 通过 adb 一次性装好。

## 为什么是 CPU

dsh-go 的 Linux 环境跑在 PRoot 里，拿不到 Adreno GPU 和 Hexagon NPU 的驱动上下文 —— 那两个需要 Android 原生进程和 /dev 节点直通。所以这里走 CPU 后端（ggml + NEON/i8mm）。8 核旗舰芯片跑 512×512 / SD-Turbo 4 步是几十秒的量级。

如果以后要在 root 环境下接 GPU，sd.cpp 支持 `-DSD_OPENCL=ON`（Adreno），但那要求推理进程跑在 Android 宿主侧而不是 PRoot 里，属于另一套部署方式。

## 已知限制

- 每次生成都是新进程，模型要重新读进内存（约 2.5GB / 十几秒）。常驻 server 模式能省掉这部分，但会长期占用内存。
- 单张 1024×1024 在手机上明显变慢，建议 512×512 起步。
- 提示词用英文标签式效果稳定，长中文句子质量会掉。
- 不是所有 safetensors 都能直接加载，SD1.5 / SD2.1 / SD-Turbo / SDXL 是安全的选择。

## 排错

| 现象 | 原因 |
|---|---|
| `找不到 sd-cli` | 没跑 `deploy.sh`，或 rootfs 被 dsh-go 重置过 |
| `找不到模型权重` | 模型没下完，或路径与 `PHONE_DRAW_MODEL` 不一致 |
| 退出码非 0，stderr 有 shape 错误 | 给了非法尺寸，工具会自己取整到 8 的倍数，仍报错就检查模型是否匹配 |
| 出图全黑 / 全白 | 模型与采样参数不匹配：SD-Turbo 需要 `cfg=1`、`sampler=euler_a` 或 `dpm++2m`、步数 1-4 |
