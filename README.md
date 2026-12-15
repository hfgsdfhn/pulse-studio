# Pulse Studio

> 一个 Kimi 风格的 SWD 固件观测台：烧录固件后自动同步 ELF 符号，实时绘制变量曲线，并像调试器一样直接读写目标内存。**单片机端不需要写任何调试代码。**

![监视台](docs/screenshots/monitor.png)

---

## 需求对照

| 你的要求 | 实现 |
| --- | --- |
| 使用 Serial Wire 通信 | 通过 **SWD** 连接 CMSIS-DAP / DAPLink / J-Link / ST-Link，底层使用 pyOCD；不占用目标 UART |
| 连接烧录器 → 烧录 → 自动同步固件 | 导入 `.elf/.axf` 后点击烧录；烧录成功自动激活同一份 ELF 的 DWARF 符号，变量列表立即刷新。`.hex/.bin` 也可烧录，另导入同版本 ELF 即完成符号同步 |
| 选择变量绘制曲线 | 变量库支持搜索、分组、批量添加；最多 12 条曲线，独立量程 / 共享坐标可切换，可导出 CSV |
| 选择变量更新频率 | 1 / 2 / 5 / 10 / 20 / 50 / 100 / 200 Hz 可选；采样线程独立计时，界面显示实际采样率 |
| UI 好看，模仿 Kimi | 深色侧栏 + 暖白画布、大圆角卡片、柔和阴影、胶囊控件、克制的紫罗兰强调色；完整空状态、弹窗、Toast 和动效 |
| 单片机不需要调试代码，最好能改改变量 | 调试器直接读目标 RAM；变量地址与类型全部来自 ELF/DWARF。可写变量支持暂停内核 → 写内存 → 读回校验 → 恢复运行 |

> “Serial Wire”按 **Serial Wire Debug（SWD）** 实现，不是串口协议。  
> 这也正是“不改固件代码即可读写变量”的前提：调试器是内存访问通道，ELF 是地图。

---

## 界面预览

| 烧录与自动同步 | 变量库 |
| --- | --- |
| ![烧录](docs/screenshots/flash.png) | ![变量库](docs/screenshots/variables.png) |

| 调试器式写入 | 空状态 / 首次连接 |
| --- | --- |
| ![写入](docs/screenshots/write.png) | ![欢迎页](docs/screenshots/idle.png) |

---

## 快速开始（Windows 10/11）

### 环境

- Python **3.11+**（已在 3.12 验证）
- Node.js **20+** + npm
- Microsoft Edge 或 Google Chrome（用于无地址栏桌面窗口；缺失时回退默认浏览器）
- 一个 SWD 调试器（没有硬件也可以使用内置演示模式）

### 安装

```powershell
cd pulse-studio
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

`setup.ps1` 会把 Python 依赖安装到项目内的 `.deps/`，并构建前端。  
如果你更习惯虚拟环境，也可以：

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd frontend
npm install
npm run build
cd ..
python desktop.py
```

### 启动

```powershell
# 最简单：双击 run.bat
# 命令行：
powershell -ExecutionPolicy Bypass -File .\run.ps1

# 需要看 Python 日志时：
powershell -ExecutionPolicy Bypass -File .\run.ps1 -Console
```

### 分发给别人（安装包）

`dist\installer\PulseStudio-Setup-1.0.0.exe` 是单文件安装包，适合直接发给他人：

- 无需安装 Python、Node.js 或浏览器扩展
- 按当前用户安装到 `%LOCALAPPDATA%\Programs\PulseStudio`，**不需要管理员权限**
- 自动创建开始菜单快捷方式，可选桌面快捷方式
- 附带卸载程序
- 用户数据（上传的固件、日志、浏览器配置）默认保存在安装目录的 `data\` 下
  （通常为 `%LOCALAPPDATA%\Programs\PulseStudio\data`）
- 需要 Windows 10/11 x64；有 Chrome 时使用无地址栏窗口，否则会回退到默认浏览器

> 安装包未做代码签名，Windows SmartScreen 可能提示“未知发布者”；选择“更多信息 → 仍要运行”即可。

默认打开一个**无地址栏的桌面窗口**：Windows 上使用 Edge/Chrome 的 app 模式 + 独立配置目录，关闭窗口即退出服务；非 Windows 或加 `--pywebview` 时使用 pywebview。

首次启动会立即显示启动页，同时后台加载服务（冷启动可能需要几秒）。服务就绪后自动进入主界面：

![启动页](docs/screenshots/splash.png)

```powershell
python desktop.py --browser     # 默认浏览器标签页
python desktop.py --pywebview   # 强制 pywebview 原生窗口
python desktop.py --no-window   # 只启动本地 API，便于开发/测试
```

首次打开会看到欢迎页。**没有硬件**时点击“先看看演示”，即可体验完整流程：曲线、变量搜索、写入、模拟烧录。

---

## 使用流程

### 1. 连接调试器

1. 插入 CMSIS-DAP / DAPLink / J-Link / ST-Link。
2. 点击右上角“连接设备”。
3. 选择调试器；目标芯片可保持“自动识别”，也可以手动指定 pyOCD target 名（支持在“目标芯片”里按型号搜索，例如输入 `f407`）。
4. 选择 SWD 频率（默认 4 MHz），点击“连接并开始”。

> 目标列表来自 pyOCD 内置芯片定义，另已补充 STM32F405 / F407 / F415 / F417 系列（`stm32f407vg`、`stm32f407zg` 等）。pyOCD 未内置的其他型号需要对应的 CMSIS Device Family Pack。
>
> 如果 Keil / STM32CubeProgrammer / OpenOCD 正在占用调试器，先关闭它们。

### 2. 烧录并自动同步

1. 打开“烧录同步”。
2. 拖入 `.elf` / `.axf`（或 `.out`、`.hex`、`.bin`）。
3. 软件立即解析 DWARF，显示可观测变量数、全局符号数、架构和入口地址。
4. 点击“开始烧录”。未连接时会尝试自动连接唯一调试器。
5. 烧录完成后目标自动复位运行，变量库自动切换为新固件的符号。

已经烧录过、只想同步变量时：导入 ELF 后点击 **“仅同步变量”**，不会再次烧录。

`.hex` / `.bin` 不包含调试符号，可以烧录，但曲线需要额外导入同一次构建的 ELF/AXF。

### 3. 绘制变量

- 在右侧“观测变量”点 `+`，或到“变量库”搜索变量。
- 点击变量左侧圆点即可加入/移除曲线。
- 图表右上角选择 **频率** 和 **时间窗口**。
- “独立量程”让每条曲线使用自己的 Y 轴范围，适合不同单位的信号；切到“共享坐标”可比较绝对大小。
- 悬停查看精确时间与数值；可导出 CSV。
- 结构体、数组会自动展开为成员：`motor.speed_rpm`、`adc_raw[3]` 等。

### 4. 修改变量

1. 点击观测变量右侧铅笔，或变量库行尾的编辑按钮。
2. 输入新值（支持 `12.5`、`0x400`、`0b1100`、`true/false`；枚举可选名称）。
3. 默认“写入时暂停内核”，避免读写竞争；写入后自动读回校验。
4. 成功后会看到类似调试器的写入提示，曲线继续运行。

> 写入的是目标 RAM。Flash 中的 `const` 变量、只读区域或受保护内存会返回明确错误。

---

## 固件构建要求

变量来自 ELF 中的 **DWARF** 调试信息，因此构建时必须保留调试符号：

| 工具链 | 设置 |
| --- | --- |
| GCC / STM32CubeIDE | `-g3 -gdwarf-4`，不要 strip；保留 `.elf` |
| Keil MDK | Options for Target → Output → 勾选 **Debug Information**；使用 `.axf` |
| IAR | C/C++ Compiler → Output → **Generate debug information**；使用 `.out` |
| 通用 | 先关闭“优化掉未使用变量”的行为；需要观测的变量建议 `volatile` |

不需要添加 `printf`、RTT、串口协议或任何调试钩子。

解析器支持：

- 基础类型：`int8/16/32/64`、`uint*`、`float`、`double`、`bool`、枚举
- 指针（按地址显示）
- 结构体 / 联合体成员
- 一维/多维数组（每变量最多展开 64 个元素）
- `typedef`、`const`、`volatile`
- DWARF4 / DWARF5 的静态地址变量（含 Keil/armclang 的 `DW_OP_addr + DW_OP_plus_uconst` 地址表达式）

不支持：编译器优化到寄存器/栈上的局部变量、位置列表（loclist）动态变量、位域。它们不会出现在变量库中，或只能读取符号表地址。

---

## 工作原理

```text
┌────────────┐    WebSocket / REST    ┌──────────────────────────┐
│ React UI   │ ◄────────────────────► │ FastAPI                  │
│ uPlot      │                        │  ├─ pyOCD (SWD)          │
└────────────┘                        │  ├─ ELF/DWARF parser     │
                                      │  ├─ sampler thread       │
                                      │  └─ firmware store       │
                                      └───────────┬──────────────┘
                                                  │ SWD
                                          ┌───────▼────────┐
                                          │ MCU 目标       │
                                          │ 普通全局变量   │
                                          └────────────────┘
```

- **符号**：`pyelftools` 读取 `.symtab` + `.debug_info`，解析变量的地址、类型、结构体偏移和枚举值。
- **采样**：独立线程按最高订阅频率读取内存；Windows 上绕开 asyncio ~15.6 ms 的定时器下限。采样按客户端请求频率分发，批量消息保留真实时间戳。
- **写入**：`target.halt()` → `write_memory_block8()` → 读回校验 → `resume()`；保留目标原运行状态。
- **烧录**：pyOCD `FileProgrammer`，支持整片擦除 / 智能扇区擦除；成功后自动 `reset_and_halt()` + `resume()`。

更详细的设计见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 项目结构

```text
pulse-studio/
├─ backend/
│  ├─ pulse/
│  │  ├─ app.py           FastAPI 路由 / 静态前端
│  │  ├─ service.py       会话、烧录、符号与变量编排
│  │  ├─ probe.py         pyOCD 封装、内存读写、烧录
│  │  ├─ elf_symbols.py   ELF/DWARF 变量解析
│  │  ├─ codec.py         类型编解码与变量展开
│  │  ├─ sampling.py      独立采样线程 + WebSocket 分发
│  │  ├─ demo.py          无硬件演示模型
│  │  └─ firmware.py      固件上传 / 解析缓存
│  └─ tests/              后端单元测试
├─ frontend/              React + TypeScript + Vite + uPlot
├─ examples/              ARM ELF 示例固件与链接脚本
├─ docs/                  架构与截图
├─ desktop.py             桌面入口（Edge/Chrome app 窗口优先）
├─ splash.html            启动页（轮询服务就绪后跳转）
├─ packaging/              PyInstaller / Inno Setup 打包脚本
├─ assets/                 应用图标
├─ setup.ps1 / run.ps1
└─ requirements.txt
```

---

## 测试

后端单元测试：

```powershell
powershell -ExecutionPolicy Bypass -File .\test.ps1
# 或
$env:PYTHONPATH="$PWD\.deps;$PWD\backend"
python -m pytest backend/tests -q
```

当前覆盖：

- 浮点 / 有符号整数 / 无符号整数 / bool / enum 编解码
- 结构体与数组展开、数组上限
- 真实 ARM ELF 的符号、地址、枚举、结构体成员解析
- 字节值与示例固件初始化值一致

UI 冒烟测试（需要先启动后端）：

```powershell
python desktop.py --no-window
# 另开终端
cd frontend
node scripts/smoke.mjs
```

测试会验证：演示模式曲线 → 50 Hz 更新 → 暂停/继续 → 添加变量 → 写入并读回 2000 → 模拟烧录 100% → 导入真实 ELF（23 个变量）→ 手动同步。

截图脚本：

```powershell
cd frontend
node scripts/capture_ui.mjs ..\artifacts
```

---

## 常见问题

**连接时报 `already open` / 调试器被占用**

- 这是调试器被另一个程序持有，不是无线链路本身的问题。常见占用者：Keil 的 Debug 会话、OpenOCD、STM32CubeProgrammer、pyOCD 命令行。
- 在 Keil 中点击 **Stop / 退出调试**（不一定要关闭整个 Keil），或关闭占用程序。
- 也可以拔插无线调试器的 USB 接收端，然后断开并重新连接。
- 同一个 CMSIS-DAP 不能被 Keil 和 Pulse Studio 同时打开。

**无线 CMSIS-DAP / 无线 Link 连接失败**

- 先确认电脑端 USB 接收器已被识别；Pulse Studio 的连接窗口应能看到类似 `Horco CMSIS-DAP` 的设备。
- **自动识别能连、手动选型号失败**是已修复的问题：无线探针的 CMSIS-DAP v2 临时查询会超时（Errno 10060），并使 USB 接口停留在半开状态。
- 当前版本会跳过 CMSIS-DAP 的板级自动查询，并在指定具体芯片时使用 `connect_mode=pre-reset`，避免 H7 目标对 nRESET 的断言。
- 目标芯片手动选择具体型号，例如 STM32H723 选 `stm32h723xx`。
- SWD 频率先从 1 MHz 试；无线链路丢包时不要使用 8 MHz。
- 关闭 Keil 的调试会话后再连接（无线调试器通常只允许一个主机占用）。
- 确认无线接收端和调试端已配对、供电正常；必要时重新上电/拔插接收器。
- 如果仍失败，把连接窗口的完整错误和 `.data\desktop.err.log` 最后 20 行发我。

**没有发现调试器**

- 换 USB 数据线，确认不是仅充电线。
- CMSIS-DAP v2 在 Windows 上通常需要 WinUSB 驱动；J-Link 需要 SEGGER 驱动；ST-Link 需要 ST 驱动。
- 关闭 Keil、STM32CubeProgrammer、OpenOCD 等占用调试器的软件。
- 点击连接弹窗里的“重新扫描”。

**连接成功但标红 `unknown` / 读取失败**

- 目标可能处于低功耗、读保护（RDP）或安全启动状态。
- 手动指定 target 名；检查 SWD 频率是否过高（降到 1–2 MHz）。
- 某些芯片运行时不允许 AHB 访问，需先暂停内核。

**变量值异常大 / 像随机数，且不变化**

- 常见原因：目标被 pyOCD 识别成 **通用 CoreSightTarget / cortex_m**。这种目标没有 Flash 算法，烧录不会真正写入，变量地址对应的 RAM 可能是未初始化内容或旧固件残留。
- 判断方法：连接后顶部显示“目标未识别”；读 `SystemCoreClock` 为 `0`、`uwTickFreq` 为 `0`、`uwTick` 多次读取不变。
- 处理：断开连接 → 重新连接 → **不要用“自动识别”**，在“目标芯片”里手动选择具体型号（STM32H723 选 `stm32h723xx`）→ 重新烧录。
- 如果手动选择 target 后仍然报 `Invalid coresight component` / `Memory transfer fault`，检查 SWD 接线、共地、目标供电、复位脚，并把 SWD 频率降到 1–2 MHz；关闭 Keil / STM32CubeProgrammer / OpenOCD 等占用调试器的软件。
- 超大浮点值现在会自动用科学计数法显示；它们本身是合法的 32 位 float，只是内容没有意义。

**变量列表为空**

- 使用的不是带 DWARF 的 ELF/AXF，或构建时 strip 掉了调试信息。
- 变量被优化掉。尝试 `volatile`、`-O0` 或 `-Og`，关闭 LTO/gc-sections 对调试信息的影响。
- 数组超过 64 个元素时只展开前 64 个；整体可观测变量上限为 8000。

**烧录失败**

- 检查目标供电、复位引脚、读保护、选项字节。
- 芯片 Flash 算法不在 pyOCD 内置 target 中时，需要额外的 CMSIS Pack。
- 尝试“整片擦除”。

**双击 run.bat 没反应**

- 正常情况会在 1–2 秒内出现深色启动页；冷启动时服务就绪可能要 5–15 秒。
- 如果连启动页都没有，关闭残留的 `pythonw.exe` / Pulse Studio 窗口后重试。
- 打开控制台看具体错误：
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\run.ps1 -Console
  ```
- 详细错误也会写入 `.data\desktop.log`、`.data\desktop.err.log`。
- 确认已安装 Microsoft Edge 或 Google Chrome；没有时使用 `python desktop.py --browser`。
- 如果使用 `--pywebview`，需要 WebView2 Runtime 与可用的 .NET 环境。

---

## 已知边界

- 需要在 Windows 上测试；后端主体跨平台，但 Windows 后台定时器与 WebView2 做了专门处理。
- 没有真实 SWD 硬件时，烧录/读写路径只能通过演示模式和单元测试验证；请用实际板卡做最终联调。
- 不支持位域、C++ 复杂模板、位置列表变量；数组展开有上限。
- 烧录 `.bin` 时按目标启动 Flash 地址写入；如需自定义基地址，请使用 ELF/HEX。
- 变量更新频率是所有曲线的统一订阅频率，不支持每通道独立频率；如需不同频率，可多次运行应用或扩展协议。

---

## License

本仓库未附带开源许可证（默认保留所有权利）；如需在其他项目中复用，请先联系仓库作者。pyOCD、uPlot、React、Lucide 等第三方依赖遵循各自许可证。
