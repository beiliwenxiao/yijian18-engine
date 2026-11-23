---
name: "no-proactive-testing"
description: "Enforces the no-proactive-testing workflow: make code edits and report directly, never run tests/build/browser verification unless the user explicitly asks. Invoke whenever modifying code or finishing a task."
---

# No Proactive Testing

用户定稿规则（2026-11-23）：修改代码后不要主动测试。

## 必须遵守

1. **不主动运行测试**：包括 `vitest`、`npm test`、`npm run build`、浏览器自动化验证、
   临时探针脚本等任何验证命令。
2. **只在用户明确要求时测试**：用户说出「测试」「验证」「跑一下」「确保测试通过」等
   指令时才执行。
3. **改完直接短回报**：说明修改了哪些文件、行为如何变化；不要输出测试结果，不要等待确认。
4. **静态核对代替运行**：需要确认写入时，只用 Read/Grep 等静态工具核对，不启动测试运行器。

## 标准收尾模板

- 已完成：列出改动文件与关键行为
- 未运行测试（遵循用户测试策略）
