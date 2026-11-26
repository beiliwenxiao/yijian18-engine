---
name: no-proactive-testing
description: Enforces the no-proactive-testing workflow — make code edits and report directly, never run tests/build/walkthrough/probe/audit or browser verification unless the user explicitly asks in the current turn. Invoke whenever modifying code or finishing a task.
---

# No Proactive Testing

用户定稿规则（2026-11-23，2026-11-27 强化）：修改代码后不要主动测试。

## 必须遵守

1. **不主动运行测试**：包括 `vitest`、`npm test`、`npm run build`、浏览器自动化验证、
   临时探针脚本等任何验证命令。
2. **全链/端到端验证脚本同属测试（2026-11-27 强化）**：`.trae/verify/` 下的 walkthrough
   全链、probe 探针、chain-audit 审计脚本、浏览器自动化一律视为测试，同样禁止主动运行。
3. **计划里预排的「验证」步骤不算明确要求**：任务计划/待办清单中预先写了「验证」「跑
   walkthrough」「审计」等步骤，不构成用户明确指示——必须等用户当次明确说出「测试」
   「验证」「跑一下」等指令才执行，不得凭计划自动触发。
4. **改完直接短回报**：说明修改了哪些文件、行为如何变化；不要输出测试结果，不要等待
   确认，也不要停在「等待验证」状态。
5. **静态核对代替运行**：需要确认写入时，只用 Read/Grep 等静态工具核对，不启动测试运行器。

## 标准收尾模板

- 已完成：列出改动文件与关键行为
- 未运行测试（遵循用户测试策略）
