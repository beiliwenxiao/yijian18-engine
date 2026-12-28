import { defineConfig } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { editorFileAPIPlugin } from './src/dev/EditorFileApiPlugin.js';
import { versionHtmlPlugin } from './src/dev/VersionHtmlPlugin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CANONICAL_PROJECT = 'example/sanguo_zhangjiao/game.project.json';

export default defineConfig({
  server: {
    port: 3000,
    // 存档按 origin（协议+域名+端口）隔离：端口被占时静默换 3001 会让玩家
    // 误以为存档丢失。这里强制失败退出，提示先释放端口而不是换端口启动。
    strictPort: true,
    open: true,
    watch: {
      // 游戏运行时存档/缩略图不是源码：写入时禁止触发 HMR 或整页重载。
      ignored: ['**/saves/**']
    },
    // dev 冷启动预热：提前转换游戏入口模块链，缓解首次导航后旧文档画面长时间停留
    warmup: {
      clientFiles: [
        './example/sanguo_zhangjiao/index.html',
        './example/sanguo_zhangjiao/scenes/**/*.js',
        './example/sanguo_zhangjiao/systems/**/*.js',
        './src/core/**/*.js',
        './src/systems/**/*.js',
        './src/ui/**/*.js'
      ]
    }
  },
  plugins: [versionHtmlPlugin({ repoRoot: __dirname }), editorFileAPIPlugin({
    repoRoot: __dirname,
    allowedProjectPaths: [CANONICAL_PROJECT]
  })],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        // 游戏本体页面：根 index.html 通过 /example/sanguo_zhangjiao/index.html 打开，需打入 dist 同路径
        'example/sanguo_zhangjiao/index': path.resolve(__dirname, 'example/sanguo_zhangjiao/index.html'),
        editor: path.resolve(__dirname, 'editor/index.html'),
        'editor-game-list': path.resolve(__dirname, 'editor/game-list.html'),
        'editor-scene-workflow': path.resolve(__dirname, 'editor/scene-workflow.html'),
        'editor-quest': path.resolve(__dirname, 'editor/quest-editor.html'),
        'editor-storyline': path.resolve(__dirname, 'editor/storyline-editor.html'),
        'editor-tutorial': path.resolve(__dirname, 'editor/tutorial-editor.html'),
        'editor-transaction': path.resolve(__dirname, 'editor/transaction-editor.html'),
        'editor-ui': path.resolve(__dirname, 'editor/ui-editor.html'),
        'editor-library': path.resolve(__dirname, 'editor/library-editor.html'),
        'editor-item-reference': path.resolve(__dirname, 'editor/item-reference.html'),
        'editor-dialogue': path.resolve(__dirname, 'editor/dialogue-editor.html'),
        'editor-world-map': path.resolve(__dirname, 'editor/world-map-editor.html'),
        'editor-world-logic': path.resolve(__dirname, 'editor/world-logic-editor.html'),
        'editor-panel': path.resolve(__dirname, 'editor/panel-editor.html'),
        'editor-system': path.resolve(__dirname, 'editor/system-editor.html'),
        'editor-skeleton': path.resolve(__dirname, 'editor/skeleton-editor.html'),
        'domain-model': path.resolve(__dirname, 'domain-model/index.html')
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true
  }
});