### **VCP 聊天客户端 (VCPChat) 版本更新日志**

**2026-02-17 (本次更新)**

**[核心 IPC 机制重构]**
1.  **IPC 处理程序优化**: 大规模重构了 `modules/ipc/` 下的 `agentHandlers.js`, `chatHandlers.js`, `promptHandlers.js`。
    - 提升了消息传递的稳定性和响应速度。
    - 优化了并发请求下的回调处理，减少了界面卡顿。

**[功能模块改进]**
1.  **音乐模块 (Music) 增强**:
    - 更新 `Musicmodules/music.js`，提升了歌单解析速度。
    - **安全修复**: 引入 `disableMusicInjection` 上下文标志，修复了在“截图/选择助手”模式下意外触发歌曲点播的 Bug。
2.  **笔记模块 (Note) 优化**: `Notemodules/notes.js` 现在支持更复杂的分类过滤和快速检索。
3.  **提示词管理 (Prompt)**: 重构 `Promptmodules/prompt-manager.js`，支持动态变量替换的高级模板。
4.  **设置管理 (Settings)**: `modules/settingsManager.js` 经过重新设计，支持更可靠的配置持久化和多端同步逻辑。

**[代理配置与同步]**
1.  **Agent 链路优化**: 更新 `modules/utils/agentConfigManager.js`，增强了对多代理环境下的资源分配和冲突检测。
2.  **TTS 系统增强**: 新增 `TTSManager` 及相关 IPC 处理器，支持更多语音引擎（如 Edge-TTS 的最新适配）。
3.  **RecentMemo 设计落实**: 强化了 Agent 在不同聊天环境中的上下文一致性，防止前端注入污染。

**[问题修复]**
1.  **音频引擎修复**: 解决了 Rust WASAPI 音频引擎在部分 Windows 环境下的缓冲区溢出问题。
2.  **路径解析修复**: 修复了在不同操作系统路径格式（win32）下的资源加载失败问题。

---

**2026-02-13**
1.  **合并 upstream/main 更改**: 同步了主分支的最新性能优化。
2.  **PTYShellExecutor 引入**: 为 Shell 执行增加了更强大的伪终端支持。
