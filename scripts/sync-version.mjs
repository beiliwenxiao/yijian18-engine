#!/usr/bin/env node
/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 *
 * @project   YiJian18-Engine - 跨平台2D/3D ARPG游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-12-22
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

// 版本号同步脚本：唯一来源是根 package.json 的 version。
// 同步 targets：README.md 中的版本展示/克隆分支、package-lock.json 顶部的根版本。
// HTML 页面（index.html、示例工程 index.html）由构建期 Vite 插件 VersionHtmlPlugin
// 替换 {{APP_VERSION}} 占位符，本脚本只校验占位符未被硬编码版本号取代。
//   node scripts/sync-version.mjs           写入同步
//   node scripts/sync-version.mjs --check   只检查，发现漂移退出码 1

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION_TOKEN = '{{APP_VERSION}}';
const HTML_FILES = ['index.html', 'example/sanguo_zhangjiao/index.html'];

const README_RULES = [
  { pattern: /## ✨ v\d+\.\d+\.\d+ 更新亮点/g, format: version => `## ✨ v${version} 更新亮点` },
  { pattern: /当前可用版本是v\d+\.\d+\.\d+/g, format: version => `当前可用版本是v${version}` },
  { pattern: /git clone -b v\d+\.\d+\.\d+/g, format: version => `git clone -b v${version}` },
  { pattern: /当前版本: \d+\.\d+\.\d+/g, format: version => `当前版本: ${version}` }
];

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function readVersion() {
  const { version } = JSON.parse(readText('package.json'));
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) {
    throw new Error(`package.json 的 version 非法: ${JSON.stringify(version)}`);
  }
  return version;
}

function syncReadme(text, version) {
  return README_RULES.reduce(
    (current, { pattern, format }) => current.replace(pattern, format(version)),
    text
  );
}

function syncPackageLock(text, version) {
  const lock = JSON.parse(text);
  lock.version = version;
  if (lock.packages && lock.packages['']) lock.packages[''].version = version;
  return `${JSON.stringify(lock, null, 2)}\n`;
}

function checkHtml() {
  const errors = [];
  for (const relPath of HTML_FILES) {
    const html = readText(relPath);
    if (!html.includes(VERSION_TOKEN)) errors.push(`${relPath} 缺少版本占位符 ${VERSION_TOKEN}`);
    if (/当前版本:\s*\d+\.\d+\.\d+/.test(html)) errors.push(`${relPath} 存在硬编码版本号`);
  }
  return errors;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const version = readVersion();
  const targets = [
    { relPath: 'README.md', transform: text => syncReadme(text, version) },
    { relPath: 'package-lock.json', transform: text => syncPackageLock(text, version) }
  ];
  const drifted = [];
  for (const { relPath, transform } of targets) {
    const current = readText(relPath);
    const next = transform(current);
    if (next === current) continue;
    drifted.push(relPath);
    if (!checkOnly) {
      fs.writeFileSync(path.join(ROOT, relPath), next, 'utf8');
      console.log(`[sync-version] 已同步 ${relPath} -> ${version}`);
    }
  }
  const htmlErrors = checkHtml();
  for (const error of htmlErrors) console.error(`[sync-version] ${error}`);
  if (checkOnly) {
    for (const relPath of drifted) console.error(`[sync-version] 版本漂移: ${relPath} 应为 ${version}`);
    if (drifted.length > 0 || htmlErrors.length > 0) process.exitCode = 1;
    else console.log(`[sync-version] 版本一致: ${version}`);
    return;
  }
  if (drifted.length === 0) console.log(`[sync-version] 无需同步，当前版本: ${version}`);
  if (htmlErrors.length > 0) process.exitCode = 1;
}

main();
