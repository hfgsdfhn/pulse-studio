Pulse Studio 1.0.0
==================

SWD 固件观测台：烧录、自动同步 ELF 符号、实时曲线、变量读写。
单片机端不需要添加任何调试代码。


启动
----
1. 双击桌面或开始菜单中的 “Pulse Studio”。
2. 首次启动会先显示启动页，后台服务就绪后自动进入。
3. 没有硬件时点击“先看看演示”。


连接真实硬件
------------
1. 插入 CMSIS-DAP / DAPLink / J-Link / ST-Link。
2. 点击右上角“连接设备”。
3. 目标芯片不要只依赖“自动识别”。请手动选择具体型号：
   - STM32H723：stm32h723xx
   - 其他芯片：在列表中搜索你的型号
4. SWD 频率建议先使用 1–2 MHz。
5. 打开“烧录同步”，导入带调试信息的 .elf / .axf / .out，烧录。
6. 烧录成功后符号会自动同步。

注意：如果目标显示为 CoreSightTarget / cortex_m，说明 pyOCD 没有识别到具体芯片，
此时不能烧录 Flash，变量值也可能来自未初始化的 RAM。请重新连接并手动选择 target。


数据与卸载
----------
用户数据默认保存在安装目录的 data 子目录：
  %LOCALAPPDATA%\Programs\PulseStudio\data

包括上传的固件、日志、浏览器配置。
卸载程序不会主动删除该目录；如需彻底清理，可手动删除。
如果安装目录不可写，程序会自动回退到 %LOCALAPPDATA%\PulseStudio 或 %TEMP%\PulseStudio。


常见问题
--------
- 没有发现调试器：
  检查 USB 线、驱动和供电；关闭 Keil / STM32CubeProgrammer / OpenOCD。
  Windows 下 CMSIS-DAP v2 通常需要 WinUSB 驱动。
- 烧录失败 / 变量异常大：
  目标未识别、读保护、SWD 接线或供电问题。手动选 target，降低 SWD 频率。
- 窗口打不开：
  有 Chrome 时会打开无地址栏窗口；没有 Chrome 时会打开默认浏览器。
  日志位于安装目录的 data\desktop.log。


本安装包未做数字签名，Windows SmartScreen 可能提示“未知发布者”。
选择“更多信息 → 仍要运行”即可。
