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

import fs from 'fs';
import path from 'path';

const VERSION_TOKEN = '{{APP_VERSION}}';

// 版本号唯一来源：根 package.json 的 version 字段。
// 在 dev / build 的 HTML 转换阶段把占位符替换为真实版本，页面无需运行时请求额外文件。
export function versionHtmlPlugin({ repoRoot }) {
  const packageJsonPath = path.join(repoRoot, 'package.json');
  return {
    name: 'yijian18-version-html',
    transformIndexHtml(html) {
      if (!html.includes(VERSION_TOKEN)) return html;
      const { version } = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      if (!version) throw new Error(`[yijian18-version-html] ${packageJsonPath} 缺少 version 字段`);
      return html.replaceAll(VERSION_TOKEN, version);
    }
  };
}
