# Pulse Studio 架构说明

## 1. 分层

```text
React UI
  ├─ REST：状态、变量库、固件上传、写入、烧录
  └─ WebSocket：hello / samples / events / subscribe / pause

FastAPI + PulseService
  ├─ FirmwareStore：上传文件、SHA-256、ELF 解析缓存
  ├─ ElfSymbolReader：DWARF → 变量 → 可观测标量叶子
  ├─ PyOcdProbe：连接、内存读取、写入、烧录
  └─ StreamHub：采样线程 + 异步分发

Target (SWD)
  └─ 普通 C 全局变量；固件不包含任何通信代码
```

## 2. 变量模型

`ElfSymbolReader` 将每个全局变量解析为 `TypeSpec` 树：

- `kind`: `int` / `float` / `bool` / `enum` / `pointer` / `array` / `struct` / `union`
- `size`, `signed`, `label`
- 结构体成员带字节偏移
- 枚举带名称到值的映射
- 数组有元素类型和长度

`flatten_watches()` 把变量展开成可寻址标量叶子：

```text
motor (struct)
  ├─ speed_rpm   → watch: motor.speed_rpm  @ 0x20000000
  ├─ adc_raw[0]  → watch: motor.adc_raw[0] @ 0x20000028
  └─ ...
```

每个 watch 的 ID 是 `root|path|address|size` 的 SHA-1 前缀，固件重新解析后只要地址和路径不变，订阅关系保持稳定。

限制：

- 数组每变量最多 64 个元素，所有 watch 最多 8000 个。
- 位域、loclist 动态位置、寄存器中的局部变量不解析。
- 64 位整数超出 JavaScript 安全整数范围时以字符串传输。

## 3. 采样与分发

Windows 的 asyncio Proactor 定时器存在约 15.6 ms 下限，直接 `asyncio.sleep(1/50)` 会把 50 Hz 截断为约 30 Hz。实现上：

1. 独立线程 `pulse-sampler` 用 `time.perf_counter` + `time.sleep` 定时，读取所有活动客户端变量的并集。
2. 采样快照放入长度 8 的 `asyncio.Queue`；队列满时丢弃最旧快照，避免延迟增长。
3. 异步 `pulse-sender` 一次取出一批快照，按 **样本时间戳**（而不是发送时刻）对每个客户端做频率判断；50/100/200 Hz 客户端会在一批里收到多条小消息，曲线仍按真实时间落点。
4. 事件每 120 ms 至多广播一次，避免与高频采样抢占带宽。

实测（Windows 11 / Python 3.12，演示目标）：

| 请求 | 实际 |
| --- | --- |
| 20 Hz | 20.0 Hz |
| 50 Hz | 49.5 Hz |
| 100 Hz | 98.8 Hz |
| 200 Hz | 198.5 Hz |

读取时按地址合并相邻变量，单次最多 512 字节，减少 SWD 事务数。

## 4. 写入

```text
encode(value, TypeSpec)
  → target.halt()（如果原本 RUNNING）
  → write_memory_block8(address, bytes)
  → read_memory_block8(address, size)
  → decode + compare
  → target.resume()
```

前端会拿到读回后的真实值；Flash 地址或受保护区域会抛出 `ProbeError`，不会静默成功。

## 5. 烧录与自动同步

```text
上传 .elf/.axf
  → SHA-256 + DWARF 解析（后台线程）
  → 前端展示符号元数据
点击烧录
  → 未连接则自动连接唯一探针
  → FileProgrammer(session, progress, chip_erase, smart_flash)
  → reset_and_halt + resume
  → active firmware = 刚烧录的文件
  → 广播 firmware.changed / session.changed
  → 变量库刷新，选中默认曲线
```

如果文件是 `.hex/.bin`，可以烧录，但跳过符号激活，并提示导入同版本 ELF。

## 6. 安全与边界

- 服务只监听 `127.0.0.1`，不暴露到网络；无鉴权，因为它是本机工具。
- 上传文件名会清洗，单文件上限 64 MB；最多保留 24 份。
- 写入是物理调试操作，默认暂停内核；用户需确认目标允许调试。
- pyOCD 目标支持来自内置 target 表；更冷门芯片需要 CMSIS Pack 支持。

## 7. 前端

- React 19 + TypeScript + Vite
- uPlot 绘制实时曲线：按时间戳更新、环形缓冲、独立量程（每条曲线独立 scale）或共享 Y 轴
- WebSocket 断线自动重连，重连后重放当前订阅
- 采样以 wire rate 进入 uPlot，React 状态以 ~7 Hz 刷新，避免高频重渲染
- 设计 tokens 集中于 `src/styles.css`：暖白背景、深色侧栏、紫罗兰强调、柔和边框与阴影
