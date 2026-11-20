/**
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 */

/**
 * CharactersConfig - 可选主角配置
 *
 * 定义登录时可供玩家选择的主角列表。
 * 每个条目用于：
 *   1. 角色选择界面的预览（previewImage / name）
 *   2. 创建玩家实体时的精灵配置（spriteSheet / spriteConfig）
 *
 * 精灵渲染说明：
 *   - 动画精灵（4x8）：spriteConfig.useAnimatedSprite = true，spriteSheet 指向已注册的动画图
 *   - 静态单图：spriteConfig.isStatic = true，spriteSheet 指向已注册的整图（如 test_001.jpg）
 *
 * 路径相对于 index.html 所在目录（example/sanguo_zhangjiao/）。
 */
export const CharactersConfig = [
  {
    id: 'female-hero',
    name: '女骑士',
    class: 'refugee',
    // 角色选择界面预览图（由 Stand/south 裁切放大）
    previewImage: 'assets/images/player/female-hero/preview.png',
    // 骨骼驱动（整帧模式）：skeleton.female-hero 走 Manifest mode='skeleton'，
    // 素材为 320×320 像素女骑士（约 85×220、7 头身），idle/walk 有 8 向手绘帧，
    // jump/attack/death/climb 4 向；PlayerLpcFrameMapper 按状态 + 朝向切帧表。
    // 整帧大图由 scripts/skeleton-pipeline/build-female-hero-assets.mjs 生成。
    spriteSheet: 'skeleton.female-hero',
    spriteConfig: null,
    // 个人属性（力量/敏捷/耐力/智力/精神）+ 武将属性（武力/政治/统御）
    // 运行时进入 StatsComponent，随存档 stats 字段持久化；缺字段时面板显示「—」。
    attributes: {
      strength: 14, agility: 12, endurance: 13, intelligence: 10, spirit: 10,
      might: 72, politics: 42, leadership: 60
    }
  },
  {
    id: 'refugee',
    name: '柔弱女子',
    class: 'refugee',
    // 角色选择界面预览图
    previewImage: 'assets/images/zhujiao.png',
    // 骨骼驱动（部件模式）：skeleton.player 走 Manifest mode='skeleton'，16 骨人形 rig，
    // 全套动作按朝向拆剪辑（walk/idle/jump × down/side/up + 斜向），由
    // PlayerSkeletonStateMapper 按 sprite.direction 选剪辑；
    // 头部三态槽位切显隐、躯干/腰/脚按形态换图（directionOffsets）、侧向左向由 sprite.flipX 镜像。
    // 动作数据由 scripts/skeleton-pipeline/rebuild-player-legs.mjs 保证腿脚落点（膝角/贴地）。
    spriteSheet: 'skeleton.player',
    spriteConfig: null, // 为空表示使用 EntityFactory 默认动画精灵配置
    attributes: {
      strength: 8, agility: 12, endurance: 9, intelligence: 14, spirit: 13,
      might: 18, politics: 55, leadership: 25
    }
  },
  {
    id: 'female-hero-skeletal',
    name: '女骑士（骨骼）',
    class: 'refugee',
    previewImage: 'assets/images/player/female-hero/preview.png',
    // 骨骼驱动（部件模式）：skeleton.player-female 为路线 A —— 由像素站立帧按关节切片重建的
    // 16 骨 7 头身女性骨架（正/侧/背三套部件存于同一张图集，directionOffsets 按形态换切片）。
    // 静止姿态与素材像素级一致，动作沿用玩家骨架的剪辑（腿按贴地模型重算）。
    spriteSheet: 'skeleton.player-female',
    spriteConfig: null,
    attributes: {
      strength: 13, agility: 13, endurance: 12, intelligence: 10, spirit: 10,
      might: 68, politics: 45, leadership: 58
    }
  },
  {
    id: 'skirt-girl-chibi',
    name: '短裙少女（Q版）',
    class: 'refugee',
    // 角色选择界面预览图（占位立绘由 scripts/gen-skirt-girl-chibi-skeleton.mjs 的
    // 冒烟脚本 Temp/check-skirt-girl-chibi.mjs 第 5 步合成；手绘换片后重跑即可更新）
    previewImage: 'assets/images/skirt-girl-chibi/preview.png',
    // 骨骼驱动（部件模式）：skeleton.skirt-girl-chibi 为三头身 Q 版短裙女主角
    // （2026-11-17 裁定：总高 96px，头/躯干/腿各 32px），9 骨 rig + 30 clips，
    // 动作集与 skeleton.player-female 同款（idle/walk/jump/attack 三方向 + 斜向行走 +
    // gather/logging/mining/fishing + climb_back + sit/stand_from_sit/lie/stand_from_lie + sleep/stretcher
    // + soul + hurt）。部件 25 张 64×64（head/torso/skirt/arm/leg × front/side/up/se/ne），
    // directionOffsets 按形态换图、SW/NW 引擎镜像回退；美术替换契约见生成脚本头注释。
    spriteSheet: 'skeleton.skirt-girl-chibi',
    spriteConfig: null,
    attributes: {
      strength: 6, agility: 16, endurance: 7, intelligence: 12, spirit: 14,
      might: 15, politics: 48, leadership: 30
    }
  },
];

export default CharactersConfig;
