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

import { defineConfig } from 'vite';
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import { editorFileAPIPlugin } from '../../src/dev/EditorFileApiPlugin.js';
import { versionHtmlPlugin } from '../../src/dev/VersionHtmlPlugin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../');
const CANONICAL_PROJECT = 'example/sanguo_zhangjiao/game.project.json';

function copyRuntimeDirsPlugin(outDir) {
  // project/ = game.project.json 的 shards 分片目录，与主文件一同随构建拷贝
  const dirs = ['assets', 'data', 'config', 'project'];
  // 运行时 GameLoader 以相对路径 fetch('game.project.json') 读取主文件，必须放在产物根目录
  const files = ['game.project.json'];
  return {
    name: 'copy-runtime-dirs',
    apply: 'build',
    closeBundle() {
      for (const dir of dirs) {
        const from = path.resolve(__dirname, dir);
        const to = path.resolve(outDir, dir);
        if (fs.existsSync(from)) {
          fs.cpSync(from, to, { recursive: true });
          console.log(`[copy-runtime-dirs] 已拷贝 ${dir} -> ${to}`);
        }
      }
      for (const file of files) {
        const from = path.resolve(__dirname, file);
        const to = path.resolve(outDir, file);
        if (fs.existsSync(from)) {
          fs.copyFileSync(from, to);
          console.log(`[copy-runtime-dirs] 已拷贝 ${file} -> ${to}`);
        }
      }
    }
  };
}

const outDir = path.resolve(repoRoot, 'dist/sanguo_zhangjiao');

export default defineConfig({
  root: __dirname,
  base: './',
  plugins: [
    versionHtmlPlugin({ repoRoot }),
    copyRuntimeDirsPlugin(outDir),
    editorFileAPIPlugin({ repoRoot, allowedProjectPaths: [CANONICAL_PROJECT] })
  ],
  server: {
    port: 3000,
    open: true,
    fs: { allow: [repoRoot] },
    watch: {
      // 运行时存档镜像会在游戏过程中高频写入；不得触发 Vite HMR/整页重载，
      // 否则保存请求与正在加载的区块资源会被页面重载一并中止。
      ignored: ['**/saves/**']
    }
  },
  build: {
    outDir,
    emptyOutDir: true,
    assetsDir: 'assets',
    sourcemap: false,
    target: 'es2018'
  }
});