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

// @vitest-environment jsdom
/**
 * DialogueBox 单元测试
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { DialogueBox } from './DialogueBox.js';

describe('DialogueBox', () => {
  let dialogueBox;

  beforeEach(() => {
    // 创建对话框（不依赖其他系统）
    dialogueBox = new DialogueBox({
      x: 50,
      y: 450,
      width: 1100,
      height: 230,
      visible: false
    });
  });

  describe('初始化', () => {
    it('应该正确初始化对话框', () => {
      expect(dialogueBox).toBeDefined();
      expect(dialogueBox.x).toBe(50);
      expect(dialogueBox.y).toBe(450);
      expect(dialogueBox.width).toBe(1100);
      expect(dialogueBox.height).toBe(230);
      expect(dialogueBox.visible).toBe(false);
    });

    it('应该正确初始化交互状态', () => {
      expect(dialogueBox.choiceBox).toBeNull();
      expect(dialogueBox.canInteract).toBe(true);
    });

    it('应该正确初始化布局配置', () => {
      expect(dialogueBox.padding).toBe(20);
      expect(dialogueBox.portraitSize).toBe(100);
    });
  });

  describe('显示和隐藏', () => {
    it('应该能够显示对话框', () => {
      dialogueBox.show();
      expect(dialogueBox.visible).toBe(true);
      expect(dialogueBox.canInteract).toBe(true);
    });

    it('应该能够隐藏对话框', () => {
      dialogueBox.show();
      dialogueBox.hide();
      expect(dialogueBox.visible).toBe(false);
      expect(dialogueBox.canInteract).toBe(false);
    });

    it('挂接的选项弹窗应随对话框一起显隐', () => {
      const choiceBox = {
        visible: false,
        show: function () { this.visible = true; },
        hide: function () { this.visible = false; }
      };
      dialogueBox.setChoiceBox(choiceBox);
      dialogueBox.show();
      expect(choiceBox.visible).toBe(true);
      dialogueBox.hide();
      expect(choiceBox.visible).toBe(false);
    });
  });

  describe('设置方法', () => {
    it('应该能够设置打字机音效键名', () => {
      dialogueBox.setTypewriterSoundKey('new_type_sound');
      expect(dialogueBox.typewriterSoundKey).toBe('new_type_sound');
    });
  });

  describe('鼠标交互', () => {
    it('应该忽略对话框外的点击', () => {
      dialogueBox.visible = true;

      // 点击对话框外
      const handled = dialogueBox.handleMouseClick(10, 10);
      expect(handled).toBe(false);
    });

    it('不可见时应该忽略点击', () => {
      dialogueBox.visible = false;

      // 点击对话框内
      const handled = dialogueBox.handleMouseClick(100, 500);
      expect(handled).toBe(false);
    });
  });

  describe('面板布局消费（PanelLayout dialogue-* 面板）', () => {
    const PANEL_DEF = {
      id: 'dialogue-portrait',
      width: 700,
      height: 230,
      parts: [
        { id: 'speaker', type: 'text', x: 20, y: 18, width: 400, height: 26, fontSize: 20, color: '#FFD700' },
        { id: 'portrait', type: 'image', x: 20, y: 60, width: 100, height: 100 },
        { id: 'text', type: 'text', x: 135, y: 60, width: 545, height: 150, fontSize: 18 },
        { id: 'continue', type: 'text', x: 600, y: 198, width: 80, height: 22, align: 'right' }
      ]
    };

    function createMockDialogueSystem(boxType = 'portrait') {
      return {
        active: true,
        isDialogueActive: () => true,
        currentDialogue: { presentation: { boxType } },
        getCurrentNode: () => ({ id: 'n1', speaker: '张角', text: '你好' }),
        isTyping: () => false,
        getDisplayedText: () => '你好'
      };
    }

    it('applyDialoguePanelLayouts 保存面板定义，未传时回退内置布局', () => {
      dialogueBox.applyDialoguePanelLayouts({ portrait: PANEL_DEF });
      expect(dialogueBox.dialoguePanelDefs.portrait).toBe(PANEL_DEF);

      dialogueBox.applyDialoguePanelLayouts(null);
      expect(dialogueBox.dialoguePanelDefs).toBeNull();
      // 无面板：立绘区走内置硬编码
      dialogueBox.dialogueSystem = createMockDialogueSystem();
      const region = dialogueBox._portraitRegion(dialogueBox._layoutMetrics());
      expect(region).toEqual({ x: 70, y: 510, width: 100, height: 100 });
    });

    it('portrait part 按外框实际尺寸缩放换算', () => {
      dialogueBox.applyDialoguePanelLayouts({ portrait: PANEL_DEF });
      dialogueBox.dialogueSystem = createMockDialogueSystem();
      // 外框 50,450 1100×230；基准 700×230 → 宽比 1100/700、高比 1
      const region = dialogueBox._portraitRegion(dialogueBox._layoutMetrics());
      expect(region.x).toBeCloseTo(50 + 20 * (1100 / 700), 5);
      expect(region.y).toBe(510); // 450 + 60*1
      expect(region.width).toBeCloseTo(100 * (1100 / 700), 5);
      expect(region.height).toBe(100);
    });

    it('形态无对应面板时该形态回退内置布局', () => {
      dialogueBox.applyDialoguePanelLayouts({ portrait: PANEL_DEF });
      dialogueBox.dialogueSystem = createMockDialogueSystem('halfBody');
      const region = dialogueBox._portraitRegion(dialogueBox._layoutMetrics());
      // halfBody 无面板定义 → 硬编码位置
      expect(region.x).toBe(70);
      expect(region.y).toBe(510);
    });
  });

  describe('内容库对话头像回退链（dialogueAvatar，2026-12-19 骨骼头像优先）', () => {
    function createImage() {
      return { complete: true, naturalWidth: 64, naturalHeight: 64 };
    }

    function createAssetManager(images) {
      return {
        getImage: imageId => images.get(imageId) || null
      };
    }

    it('无显式配置时来源标记 explicit=false（渲染层先试骨骼头像再回退实体链）', () => {
      const npcImage = createImage();
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getAssetManager: () => createAssetManager(new Map([['ui.dialogue.npc', npcImage]]))
      });
      box.setActiveEntityPortrait({ dialogueAvatarImageId: 'ui.dialogue.npc' });

      const source = box._resolvePortraitSource({}, {});
      expect(source.img).toBeNull();
      expect(source.fallbackKey).toBeNull();
      expect(source.explicit).toBe(false);
      // 实体 dialogueAvatar 链挪到回退段：骨骼头像失败后才消费
      expect(box._resolveEntityPortraitSource().img).toBe(npcImage);
    });

    it('无交互实体时实体链回退主角 dialogueAvatar', () => {
      const playerImage = createImage();
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getAssetManager: () => createAssetManager(new Map([['ui.dialogue.player', playerImage]])),
        getPlayerEntity: () => ({ dialogueAvatarImageId: 'ui.dialogue.player' })
      });

      expect(box._resolveEntityPortraitSource().img).toBe(playerImage);
    });

    it('节点 portrait 显式配置优先于实体对话头像（骨骼头像让位）', () => {
      const npcImage = createImage();
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getAssetManager: () => createAssetManager(new Map([['ui.dialogue.npc', npcImage]]))
      });
      box.setActiveEntityPortrait({ dialogueAvatarImageId: 'ui.dialogue.npc' });

      // 无 portraits 配置时节点 key 走 PortraitsConfig 查找（未命中 → img 为 null，key 保留）
      const source = box._resolvePortraitSource({ portrait: 'zhangjiao' }, {});
      expect(source.img).not.toBe(npcImage);
      expect(source.fallbackKey).toBe('zhangjiao');
      expect(source.explicit).toBe(true);
    });

    it('player 键是默认头像标记而非显式配置（explicit=false，骨骼头像优先）', () => {
      // demo 对话普遍携带 portrait:'player'，若当显式配置骨骼头像永远不出（2026-12-20 裁定）
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        portraits: { player: 'assets/images/zhujiao-dialogue.jpg' }
      });

      const source = box._resolvePortraitSource({ portrait: 'player' }, {});
      expect(source.fallbackKey).toBe('player');
      expect(source.explicit).toBe(false);
    });

    it('portrait=player 时头像实体强制取主角（NPC 对话中玩家台词不画 NPC 头）', () => {
      const npcEntity = { id: 'npc' };
      const playerEntity = { id: 'player' };
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getPlayerEntity: () => playerEntity
      });
      box.setActiveEntityPortrait(npcEntity);

      expect(box._resolveAvatarEntity({ portrait: 'player' })).toBe(playerEntity);
      // 其余节点维持原语义：NPC 对话优先交互实体
      expect(box._resolveAvatarEntity({})).toBe(npcEntity);
      expect(box._resolveAvatarEntity({ portrait: 'refugee_woman' })).toBe(npcEntity);
    });

    it('对话头像未配置时返回空来源（走既有占位兜底）', () => {
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getAssetManager: () => createAssetManager(new Map()),
        getPlayerEntity: () => null
      });
      box.setActiveEntityPortrait({});

      const source = box._resolvePortraitSource({}, {});
      expect(source.img).toBeNull();
      expect(source.fallbackKey).toBeNull();
      expect(source.explicit).toBe(false);
      expect(box._resolveEntityPortraitSource()).toBeNull();
    });
  });

  describe('旁白节点取景（2026-12-21 用户裁定：旁白不要头像）', () => {
    function createDialogueSystem(boxType, speaker) {
      return {
        isDialogueActive: () => true,
        currentDialogue: { presentation: boxType ? { boxType } : null },
        getCurrentNode: () => ({ id: 'n1', speaker, text: '……' }),
        isTyping: () => false,
        getDisplayedText: () => '……'
      };
    }

    it('portrait 对话下 speaker=旁白 的节点按 narration 取景（无头像区、旁白配色）', () => {
      dialogueBox.dialogueSystem = createDialogueSystem('portrait', '旁白');
      const metrics = dialogueBox._layoutMetrics();
      expect(metrics.boxType).toBe('narration');
      expect(metrics.portraitAreaHeight).toBe(0);
      expect(metrics.speakerColor).toBe('#9fb3c8');
      // 头像区域零宽 → renderPortraitArea 不再被调用（render 按 portraitAreaHeight 守卫）
      expect(dialogueBox._portraitRegion(metrics).width).toBe(100);
    });

    it('portrait 对话下角色节点保持 portrait 取景', () => {
      dialogueBox.dialogueSystem = createDialogueSystem('portrait', '张角');
      const metrics = dialogueBox._layoutMetrics();
      expect(metrics.boxType).toBe('portrait');
      expect(metrics.portraitAreaHeight).toBe(100);
      expect(metrics.speakerColor).toBe(dialogueBox.speakerColor);
    });

    it('面板定义按有效形态取 narration 面板（旁白节点不落 portrait part）', () => {
      const portraitPanel = {
        id: 'dialogue-portrait', width: 700, height: 230,
        parts: [{ id: 'portrait', type: 'image', x: 20, y: 60, width: 100, height: 100 }]
      };
      const narrationPanel = {
        id: 'dialogue-narration', width: 750, height: 216,
        parts: [{ id: 'text', type: 'text', x: 20, y: 60, width: 710, height: 120 }]
      };
      dialogueBox.applyDialoguePanelLayouts({ portrait: portraitPanel, narration: narrationPanel });
      dialogueBox.dialogueSystem = createDialogueSystem('portrait', '旁白');
      expect(dialogueBox._currentPanelDef()).toBe(narrationPanel);
      dialogueBox.dialogueSystem = createDialogueSystem('portrait', '张角');
      expect(dialogueBox._currentPanelDef()).toBe(portraitPanel);
    });
  });

  describe('portrait 键说话者实体解析（2026-12-21 用户裁定：张角对话用张角骨骼头像）', () => {
    const zhangjiaoEntity = {
      id: 'zhangjiao-possessed',
      getComponent: key => (key === 'skeleton' ? { skeletonId: 'skeleton.zhangjiao' } : null)
    };

    it('键解析到带骨架实体时 explicit=false（骨骼头像优先、静态图降级回退）', () => {
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        portraits: { zhangjiao: 'assets/images/zhangjiao.png' },
        getEntityByPortraitKey: key => (key === 'zhangjiao' ? zhangjiaoEntity : null)
      });

      const source = box._resolvePortraitSource({ portrait: 'zhangjiao' }, {});
      expect(source.explicit).toBe(false);
      expect(source.fallbackKey).toBe('zhangjiao');
      expect(source.speakerKey).toBe('zhangjiao');
    });

    it('头像实体取解析到的说话者实体（不落到主角）', () => {
      const playerEntity = { id: 'player' };
      const box = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getPlayerEntity: () => playerEntity,
        getEntityByPortraitKey: key => (key === 'zhangjiao' ? zhangjiaoEntity : null)
      });

      expect(box._resolveAvatarEntity({ portrait: 'zhangjiao' })).toBe(zhangjiaoEntity);
      // 未解析键维持原语义：NPC 对话优先交互实体，无交互实体回退主角
      expect(box._resolveAvatarEntity({ portrait: 'huangjin_scout' })).toBe(playerEntity);
    });

    it('键未解析到实体或实体无骨架时保持显式静态配置行为', () => {
      const noEntityBox = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        portraits: { zhangjiao: 'assets/images/zhangjiao.png' },
        getEntityByPortraitKey: () => null
      });
      const source = noEntityBox._resolvePortraitSource({ portrait: 'zhangjiao' }, {});
      expect(source.explicit).toBe(true);
      expect(source.speakerKey).toBeNull();

      const noSkeletonBox = new DialogueBox({
        x: 0, y: 0, width: 700, height: 230, visible: false,
        getEntityByPortraitKey: () => ({ id: 'x', getComponent: () => null })
      });
      expect(noSkeletonBox._resolvePortraitSource({ portrait: 'zhangjiao' }, {}).explicit).toBe(true);
    });
  });
});
