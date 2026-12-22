/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * 迁移/重生成 worldLocations + locationStates + worldLogic（B 方案）。
 * 用法：node scripts/migrate-world-locations.mjs [项目目录或 game.project.json]
 * - 旧工程（variables.cityStates + 手写 worldLogic.nodes）：迁移为 worldLocations/locationStates 并重建拓扑；
 * - 新工程（已有 worldLocations）：按 worldLocations + 任务场景 + roadEdges 重新生成 worldLogic.nodes/edges。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildWorldLogicFromLocations,
  migrateLegacyProjectToLocations
} from '../src/core/world/WorldLocations.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawTarget = process.argv[2] || 'example/sanguo_zhangjiao';
const targetPath = path.isAbsolute(rawTarget) ? rawTarget : path.resolve(repoRoot, rawTarget);
const projectFile = targetPath.endsWith('.json') ? targetPath : path.join(targetPath, 'game.project.json');
const projectDir = path.dirname(projectFile);
const questsFile = path.join(projectDir, 'project', 'quests.json');

const project = JSON.parse(fs.readFileSync(projectFile, 'utf8'));
const quests = fs.existsSync(questsFile) ? JSON.parse(fs.readFileSync(questsFile, 'utf8')) : null;

let gaps = [];
if (Array.isArray(project.worldLocations) && project.worldLocations.length > 0) {
  const generated = buildWorldLogicFromLocations({ project, quests });
  project.worldLogic = { ...(project.worldLogic || {}), nodes: generated.nodes, edges: generated.edges };
  gaps = generated.gaps;
} else {
  const migrated = migrateLegacyProjectToLocations(project, { quests });
  gaps = migrated.gaps || [];
}

fs.writeFileSync(projectFile, `${JSON.stringify(project, null, 2)}\n`, 'utf8');
console.log(`已更新 ${path.relative(repoRoot, projectFile)}`);
console.log(`地点 ${project.worldLocations.length}（城池 ${project.worldLocations.filter(item => item.kind === 'city').length} / 据点 ${project.worldLocations.filter(item => item.kind !== 'city').length}）`);
console.log(`运行时状态 ${project.variables.locationStates.length}`);
console.log(`生成节点 ${project.worldLogic.nodes.length} / 边 ${project.worldLogic.edges.length}`);
if (gaps.length > 0) {
  console.log('提示：');
  for (const gap of gaps) console.log(`  - [${gap.code}] ${gap.message || gap.id || ''}`);
}
