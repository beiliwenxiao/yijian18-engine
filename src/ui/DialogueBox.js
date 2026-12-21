/************************************************************
 * Copyright (c) 2026 Liu Xiao (beiliwenxiao)
 * 
 * @project   YiJian18-Engine - 跨平台2D/3D ECS游戏引擎
 * @author    刘枭 (beiliwenxiao)
 * @email     beiliwenxiao@qq.com
 * @date      2026-01-14
 * @blog      https://blog.csdn.net/beiliwenxiao
 * @repo      https://github.com/beiliwenxiao/yijian18-engine
 *            https://gitee.com/coderaaa/yijian18-engine
 ************************************************************/

/**
 * 对话框组件 (DialogueBox)
 * 需求: 6, 9, 35
 */

import { Logger } from '../core/Logger.js';
import { UIElement } from './UIElement.js';
import { InputHints } from '../core/input/InputHints.js';

/** 旁白说话人标记：带立绘形态（portrait/halfBody/fullBody）下该节点按 narration 取景。 */
const NARRATION_SPEAKER = '旁白';

export class DialogueBox extends UIElement {
  constructor(options = {}) {
    super({
      x: options.x || 0,
      y: options.y || 0,
      width: options.width || 1100,
      height: options.height || 230,
      visible: options.visible !== undefined ? options.visible : false,
      zIndex: options.zIndex || 200
    });
    
    this.dialogueSystem = options.dialogueSystem;
    this.audioManager = options.audioManager;
    this.onDialogueEnd = options.onDialogueEnd || null;
    this.onContinue = options.onContinue || null;
    // 独立选项弹窗（DialogueChoiceBox），由 setChoiceBox 挂接
    this.choiceBox = null;

    this.padding = 20;
    this.portraitSize = 100;
    this.portraitPadding = 15;
    this.textPadding = 15;
    this.minHeight = 230;
    this.baseHeight = 230;
    this.baseY = options.y || 0;

    this.canInteract = true;

    this.backgroundColor = 'rgba(0, 0, 0, 0.85)';
    this.borderColor = '#8B7355';
    this.textColor = '#FFFFFF';
    this.speakerColor = '#FFD700';

    this.speakerFont = 'bold 20px Arial, sans-serif';
    this.textFont = '18px Arial, sans-serif';

    this.typewriterSoundKey = 'dialogue_type';
    this.typewriterSoundInterval = 3;
    this.lastTypewriterSoundIndex = 0;

    // 旁白配音（dialogue node.voice，相对路径或音频资产 ID；缺省不播）：
    // 节点切换时自动停旧播新，对话结束/隐藏时停止。相对路径经 resolveAudioUrl 解析后
    // 按需注册进 AudioManager 音效轨（与场景 BGM 同约定）。
    this.resolveAudioUrl = typeof options.resolveAudioUrl === 'function' ? options.resolveAudioUrl : null;
    this._voiceNodeRef = null;
    this._activeVoiceCue = null;
    this._voicePlayToken = 0;
    
    this.showContinuePrompt = false;
    this.continuePromptAlpha = 0;
    this.continuePromptDirection = 1;
    
    // 通用头像映射表：portraitKey → HTMLImageElement
    // 支持两种传入方式：
    //   1. options.portraits = { zhangjiao: 'assets/images/zhangjiao.png', ... }
    //   2. 兼容旧参数 options.zhangjiaoImagePath / options.playerImagePath
    this.portraitImages = {};
    const portraitSources = options.portraits || {};
    // 兼容旧参数
    if (options.zhangjiaoImagePath) portraitSources.zhangjiao = options.zhangjiaoImagePath;
    if (options.playerImagePath)    portraitSources.player    = options.playerImagePath;
    
    for (const [key, src] of Object.entries(portraitSources)) {
      const img = new Image();
      img.src = src;
      this.portraitImages[key] = img;
    }

    // UI 编辑器保存的四种对话框布局矩形 { narration, portrait, halfBody, fullBody }
    this.layoutRects = options.layoutRects || null;
    // 面板编辑器保存的四种对话框内部布局（PanelLayout dialogue-* 面板，同键结构）
    this.dialoguePanelDefs = null;
    // presentation 图片懒加载缓存（src 路径 → HTMLImageElement）
    this._dynamicImages = {};
    // 内容库对话头像回退链（Manifest 稳定 ID）：当前交互实体 → 主角
    this._getAssetManager = typeof options.getAssetManager === 'function' ? options.getAssetManager : null;
    this._getPlayerEntity = typeof options.getPlayerEntity === 'function' ? options.getPlayerEntity : null;
    // 节点 portrait 键 → 说话者实体解析（场景注入）：键指向带骨架组件的实体时
    // （如张角），骨骼头像优先、PortraitsConfig 静态图降级为回退（2026-12-21 用户裁定）
    this._getEntityByPortraitKey = typeof options.getEntityByPortraitKey === 'function' ? options.getEntityByPortraitKey : null;
    this._activeEntity = null;
    // 骨骼头像回调（ScenePanelLayout 注入，2026-12-19 统一骨骼头像）：节点未显式
    // 配静态头像且实体带骨架组件时，头像框画实时骨骼头部（NPC 对话传交互实体，
    // 旁白固定主角）；portrait 键经 _getEntityByPortraitKey 解析到说话者实体时
    // 同走骨骼优先（2026-12-21）。返回 false 回退静态图链。优先级：节点显式静态
    // 配置（路径/未解析实体键）> 骨骼头像 > 演出 portraitImage / dialogueAvatar
    // 静态图 > canvas 手绘兜底
    this.renderAvatar = typeof options.renderAvatar === 'function' ? options.renderAvatar : null;

    Logger.log('DialogueBox: 初始化完成');
  }

  /** 应用 UI 编辑器保存的四种对话框布局矩形（未配置的类型回退构造尺寸）。 */
  setLayoutRects(rects) {
    this.layoutRects = rects && typeof rects === 'object' ? rects : null;
    return this;
  }

  /**
   * 应用面板编辑器保存的四种对话框内部布局（PanelLayout dialogue-* 面板定义）。
   * 形态无对应面板时该形态回退内置布局；part 坐标按外框实际尺寸相对面板基准缩放。
   */
  applyDialoguePanelLayouts(panelDefs) {
    this.dialoguePanelDefs = panelDefs && typeof panelDefs === 'object' ? panelDefs : null;
    return this;
  }

  /**
   * 节点级有效演出形态：speaker=旁白 的节点在带立绘形态（portrait/halfBody/fullBody）
   * 下强制按 narration 取景——整宽文本、无头像区、旁白配色（2026-12-21 用户裁定：
   * 旁白不要头像）；narration 对话整体不变。 @private
   */
  _effectiveBoxType() {
    const boxType = this._currentPresentation().boxType;
    if (boxType !== 'narration'
      && this.dialogueSystem?.getCurrentNode?.()?.speaker === NARRATION_SPEAKER) {
      return 'narration';
    }
    return boxType;
  }

  /** 当前节点有效形态的面板定义（PanelLayout dialogue-*；未配置返回 null）。 @private */
  _currentPanelDef() {
    const boxType = this._effectiveBoxType();
    return this.dialoguePanelDefs?.[boxType] || null;
  }

  /** 面板 part 矩形换算到当前外框屏幕坐标；part 缺失或尺寸非法返回 null。 @private */
  _panelPartRect(panelDef, partId) {
    const part = panelDef?.parts?.find(candidate => candidate?.id === partId);
    const width = Number(part?.width);
    const height = Number(part?.height);
    if (!part || !(width > 0) || !(height > 0)) return null;
    const baseWidth = Number(panelDef.width) || this.width;
    const baseHeight = Number(panelDef.height) || this.height;
    return {
      x: this.x + (Number(part.x) || 0) * (this.width / baseWidth),
      y: this.y + (Number(part.y) || 0) * (this.height / baseHeight),
      width: width * (this.width / baseWidth),
      height: height * (this.height / baseHeight),
      fontSize: Number(part.fontSize) || null,
      color: typeof part.color === 'string' && part.color ? part.color : null,
      align: part.align || null
    };
  }

  /** 当前对话的演出档案：boxType + 对话级 presentation 配置。 @private */
  _currentPresentation() {
    const presentation = this.dialogueSystem?.currentDialogue?.presentation || null;
    let boxType = presentation?.boxType || 'portrait';
    if (!['narration', 'portrait', 'halfBody', 'fullBody'].includes(boxType)) boxType = 'portrait';
    return { boxType, presentation };
  }

  /** 懒加载图片（路径 → HTMLImageElement）。 @private */
  _getImage(src) {
    const key = String(src || '').trim();
    if (!key) return null;
    if (!this._dynamicImages[key]) {
      const img = new Image();
      img.src = key;
      this._dynamicImages[key] = img;
    }
    return this._dynamicImages[key];
  }

  /**
   * portrait 键 → 说话者实体解析（场景注入 getEntityByPortraitKey，2026-12-21）：
   * 键指向带骨架组件的实体时（如张角）骨骼头像优先、PortraitsConfig 静态图降级为
   * 回退；`player` 键由 _resolveAvatarEntity 本地强制主角，不走这里；未注入/未命中/
   * 实体无骨架返回 null（保持既有显式静态图行为）。路径形态的 portrait 不解析。
   * @returns {object|null}
   * @private
   */
  _resolveSpeakerEntity(portraitKey) {
    const key = String(portraitKey || '').trim();
    if (!key || key === 'player' || /[./]/.test(key)) return null;
    let entity = null;
    try {
      entity = this._getEntityByPortraitKey?.(key) || null;
    } catch (error) {
      console.warn('DialogueBox: portrait 说话者实体解析失败', key, error);
    }
    return entity?.getComponent?.('skeleton')?.skeletonId ? entity : null;
  }

  /**
   * 头像来源解析：节点 portrait（路径或 PortraitsConfig key）为显式配置
   * （explicit=true，骨骼头像让位）；两类键例外——它们是「谁在说话」的默认头像
   * 标记而非显式美术配置，实体带骨架组件时骨骼头像优先、静态图降级为骨骼失败后的
   * 回退（explicit=false）：
   * 1. `player`——demo 对话普遍携带，固定取主角实体（2026-12-20 用户裁定）；
   * 2. 能经 getEntityByPortraitKey 解析到说话者实体的键（如 zhangjiao，
   *    2026-12-21 用户裁定：张角对话用张角骨骼动画头像）。
   * 对话级 presentation.portraitImage 与实体 dialogueAvatar 同为「静态默认头像」
   * 回退（explicit=false，先试骨骼头像再消费）。
   * @returns {{img: HTMLImageElement|null, fallbackKey: string|null, explicit: boolean, speakerKey: string|null}}
   * @private
   */
  _resolvePortraitSource(currentNode, presentation) {
    const nodePortrait = String(currentNode?.portrait || '').trim();
    if (nodePortrait) {
      if (/[./]/.test(nodePortrait)) return { img: this._getImage(nodePortrait), fallbackKey: null, explicit: true, speakerKey: null };
      if (nodePortrait === 'player' || this._resolveSpeakerEntity(nodePortrait)) {
        return { img: this.portraitImages[nodePortrait] || null, fallbackKey: nodePortrait, explicit: false, speakerKey: nodePortrait === 'player' ? null : nodePortrait };
      }
      return { img: this.portraitImages[nodePortrait] || null, fallbackKey: nodePortrait, explicit: true, speakerKey: null };
    }
    const presentationImage = String(presentation?.portraitImage || '').trim();
    if (presentationImage) {
      // 对话级默认静态头像不阻塞骨骼头像（2026-12-19 用户裁定：对话框与背包人物一致）：
      // 实体带骨架组件时先出实时骨骼头部，失败回退本静态图（renderPortraitArea 回退段）
      return { img: this._getImage(presentationImage), fallbackKey: null, explicit: false, speakerKey: null };
    }
    return { img: null, fallbackKey: null, explicit: false, speakerKey: null };
  }

  /**
   * 内容库对话头像回退链：当前交互实体（NPC 交互时由场景注入）→ 主角实体。
   * dialogueAvatar 为 Manifest 稳定 ID，经 AssetManager 懒解析（未就绪返回 null，下帧重试）。
   * @returns {{img: HTMLImageElement, fallbackKey: null}|null}
   * @private
   */
  _resolveEntityPortraitSource() {
    const assetManager = this._getAssetManager?.() || null;
    if (!assetManager?.getImage) return null;
    const resolve = imageId => {
      const id = String(imageId || '').trim();
      if (!id) return null;
      const img = assetManager.getImage(id);
      return img || null;
    };
    const entityImage = resolve(this._activeEntity?.dialogueAvatarImageId);
    if (entityImage) return { img: entityImage, fallbackKey: null };
    const playerImage = resolve(this._getPlayerEntity?.()?.dialogueAvatarImageId);
    if (playerImage) return { img: playerImage, fallbackKey: null };
    return null;
  }

  /**
   * 头像实体解析：节点 portrait='player' 表示玩家台词，强制取主角实体——NPC 对话
   * 期间 _activeEntity 残留为 NPC，否则玩家台词会画出 NPC 的骨骼头像；
   * 其余 portrait 键先经 _resolveSpeakerEntity 找说话者实体（如张角，2026-12-21），
   * 未命中回退交互实体 → 主角（旁白无头像区，不会走到绘制）。
   * @private
   */
  _resolveAvatarEntity(currentNode) {
    const nodePortrait = String(currentNode?.portrait || '').trim();
    if (nodePortrait === 'player') {
      return this._getPlayerEntity?.() || this._activeEntity || null;
    }
    const speakerEntity = this._resolveSpeakerEntity(nodePortrait);
    if (speakerEntity) return speakerEntity;
    return this._activeEntity || this._getPlayerEntity?.() || null;
  }

  /**
   * 注入当前对话关联实体（NPC 交互启动对话时由场景调用）：
   * 对话节点未配置 portrait 时回退该实体的 dialogueAvatar；传 null 清除。
   * @param {object|null} entity
   */
  setActiveEntityPortrait(entity) {
    this._activeEntity = entity || null;
  }

  /**
   * 当前节点有效形态的布局度量（纯读取，不修改几何）。
   * narration 无头像区（2026-12-20 用户裁定：旁白不显示头像，仅对话形态取景）；
   * 带立绘形态下 speaker=旁白 的节点同样按 narration 取景（2026-12-21 用户裁定）；
   * portrait 保持方形头像；halfBody 左侧立绘区随框高自适应。
   * 选项在独立弹窗（DialogueChoiceBox）中，不再占用文本框高度。
   * @private
   */
  _layoutMetrics() {
    const { presentation } = this._currentPresentation();
    // 旁白节点按 narration 取景（_effectiveBoxType，2026-12-21 用户裁定）
    const boxType = this._effectiveBoxType();
    const contentHeight = Math.max(0, this.height - this.padding * 2 - 40);
    let portraitAreaHeight = 0;
    let halfBodyWidth = 0;
    if (boxType === 'portrait') {
      portraitAreaHeight = this.portraitSize;
    } else if (boxType === 'halfBody') {
      halfBodyWidth = Math.max(120, Math.min(240, Math.round(contentHeight * 0.75)));
      portraitAreaHeight = contentHeight;
    }
    const speakerColor = boxType === 'narration' ? '#9fb3c8' : this.speakerColor;
    return { boxType, presentation, portraitAreaHeight, halfBodyWidth, speakerColor };
  }

  /** 左侧立绘/头像区域矩形（narration/fullBody 返回零宽区域）。 @private */
  _portraitRegion(metrics) {
    const panelDef = this._currentPanelDef();
    // 面板布局：portrait 形态用 portrait part，halfBody 用 artwork part
    if (panelDef && metrics.boxType === 'portrait') {
      const rect = this._panelPartRect(panelDef, 'portrait');
      if (rect) return rect;
    }
    if (panelDef && metrics.boxType === 'halfBody') {
      const rect = this._panelPartRect(panelDef, 'artwork');
      if (rect) return rect;
    }
    const width = metrics.boxType === 'halfBody' ? metrics.halfBodyWidth : this.portraitSize;
    const height = metrics.boxType === 'halfBody' ? metrics.portraitAreaHeight : this.portraitSize;
    return { x: this.x + this.padding, y: this.y + this.padding + 40, width, height };
  }

  /** 内容需要的最小高度（标题行 + 最小立绘区）；选项在独立弹窗中不计入。 @private */
  _requiredHeight(_currentNode, metrics) {
    const minPortraitArea = metrics.boxType === 'halfBody' ? 120 : (metrics.portraitAreaHeight || 70);
    return this.padding + 30 + minPortraitArea + this.padding;
  }

  /**
   * 按当前演出类型应用几何：有编辑器矩形时以矩形为锚向下增长，
   * 否则保持现有居中行为。返回布局度量供本轮渲染复用。
   * @private
   */
  _applyLayoutGeometry(currentNode, canvasHeight) {
    const metrics = this._layoutMetrics();
    const rect = this.layoutRects?.[metrics.boxType] || null;
    const requiredHeight = this._requiredHeight(currentNode, metrics);
    if (rect) {
      this.x = rect.x;
      this.y = rect.y;
      this.width = rect.width;
      this.height = Math.max(rect.height, requiredHeight);
    } else {
      this.height = Math.max(this.minHeight, requiredHeight);
      this.y = (canvasHeight - this.height) / 2;
    }
    if (this.y < 0) this.y = 0;
    if (this.y + this.height > canvasHeight) this.y = canvasHeight - this.height;
    return metrics;
  }

  /** 区域内 contain 绘制图片（可底对齐，用于半身/全身立绘）。 @private */
  _drawImageContain(ctx, img, region, bottomAlign = false) {
    if (!img?.naturalWidth || !img?.naturalHeight) return;
    const scale = Math.min(region.width / img.naturalWidth, region.height / img.naturalHeight);
    const drawWidth = img.naturalWidth * scale;
    const drawHeight = img.naturalHeight * scale;
    const dx = region.x + (region.width - drawWidth) / 2;
    const dy = bottomAlign
      ? region.y + (region.height - drawHeight)
      : region.y + (region.height - drawHeight) / 2;
    ctx.drawImage(img, dx, dy, drawWidth, drawHeight);
  }

  update(deltaTime) {
    if (!this.visible || !this.dialogueSystem) return;

    const wasTyping = this.dialogueSystem.isTyping();
    this.dialogueSystem.update(deltaTime);
    const isTyping = this.dialogueSystem.isTyping();

    if (isTyping && this.audioManager) {
      const currentIndex = this.dialogueSystem.typewriterState.currentIndex;
      if (currentIndex > this.lastTypewriterSoundIndex + this.typewriterSoundInterval) {
        this.playTypewriterSound();
        this.lastTypewriterSoundIndex = currentIndex;
      }
    }

    if (!isTyping && wasTyping) {
      this.lastTypewriterSoundIndex = 0;
    }

    const currentNode = this.dialogueSystem.getCurrentNode();
    if (currentNode && !isTyping) {
      this.showContinuePrompt = !currentNode.choices || currentNode.choices.length === 0;

      if (this.showContinuePrompt) {
        this.continuePromptAlpha += this.continuePromptDirection * deltaTime * 0.002;
        if (this.continuePromptAlpha >= 1) {
          this.continuePromptAlpha = 1;
          this.continuePromptDirection = -1;
        } else if (this.continuePromptAlpha <= 0.3) {
          this.continuePromptAlpha = 0.3;
          this.continuePromptDirection = 1;
        }
      }
    } else {
      this.showContinuePrompt = false;
    }

    // 选项弹窗与文本框拆分：跟随同一对话状态独立显隐
    this.choiceBox?.update?.(deltaTime);
  }

  /** 挂接独立选项弹窗；文本框只负责文本，选项显隐/命中/渲染由 choiceBox 承担。 */
  setChoiceBox(choiceBox) {
    this.choiceBox = choiceBox || null;
    return this;
  }

  render(ctx) {
    if (!this.visible || !this.dialogueSystem || !this.dialogueSystem.isDialogueActive()) return;

    const currentNode = this.dialogueSystem.getCurrentNode();
    if (!currentNode) return;

    // 旁白配音跟随：节点切换（引用变化）即停旧播新；无 voice 的节点只停不播
    this._syncVoice(currentNode);

    const metrics = this._applyLayoutGeometry(currentNode, ctx.canvas.height);

    ctx.save();
    this.renderBackground(ctx);
    if (metrics.boxType === 'fullBody') this.renderFullBodyArt(ctx, metrics, currentNode);
    if (metrics.portraitAreaHeight > 0) this.renderPortraitArea(ctx, metrics, currentNode);
    this.renderSpeaker(ctx, currentNode.speaker, metrics);
    this.renderText(ctx, this.dialogueSystem.getDisplayedText(), metrics);
    if (this.showContinuePrompt) this.renderContinuePrompt(ctx);
    this.renderSkipButton(ctx);
    ctx.restore();

    // 独立选项弹窗（位置大小由 UI 编辑器 dialogue-choices 配置）
    this.choiceBox?.render?.(ctx);
  }

  /**
   * 左侧立绘区：portrait 画脖子以上方形头像（骨骼头像优先），halfBody 画骨骼半身
   * （contain 底对齐，骨骼优先、静态回退）；narration 无头像区（2026-12-20 用户裁定），
   * 带立绘形态下 speaker=旁白 的节点经 _effectiveBoxType 已按 narration 取景、不进这里。
   * 骨骼取景（2026-12-19 统一方案）：节点未显式配静态头像（含 portrait 键解析到
   * 说话者实体，2026-12-21）且实体带骨架组件时优先，取景随装备/发型实时同步；
   * 失败回退静态图链。
   * @private
   */
  renderPortraitArea(ctx, metrics, currentNode) {
    const region = this._portraitRegion(metrics);
    if (region.width <= 0 || region.height <= 0) return;
    const source = this._resolvePortraitSource(currentNode, metrics.presentation);
    const hasImage = img => img && img.complete && img.naturalWidth > 0;
    let img = source.img;

    // 立绘底框（圆角：底色沿同一路径填充，避免方角从圆角边框外露出）
    ctx.beginPath();
    ctx.roundRect(region.x, region.y, region.width, region.height, 6);
    ctx.fillStyle = 'rgba(30, 30, 30, 0.9)';
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.save();
    // 头像实体：节点 portrait='player' 强制主角（NPC 对话中的玩家台词），
    // 其余对话形态优先当前交互实体（NPC 对话时），无则主角（旁白无头像区）
    const avatarEntity = this._resolveAvatarEntity(currentNode);

    if (metrics.boxType === 'halfBody') {
      // 半身立绘（2026-12-19 用户裁定：骨骼实体优先取半身，contain 底对齐）；
      // 失败回退静态图链（区域内 contain + 底对齐，保留立绘完整轮廓）
      let drewSkeleton = false;
      if (!source.explicit && this.renderAvatar && avatarEntity?.getComponent?.('skeleton')?.skeletonId) {
        const inner = { x: region.x + 4, y: region.y + 4, width: region.width - 8, height: region.height - 8 };
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(inner.x, inner.y, inner.width, inner.height, 5);
        ctx.clip();
        drewSkeleton = this.renderAvatar(ctx, inner, avatarEntity, { crop: 'halfBody', fit: 'containBottom' }) === true;
        ctx.restore();
      }
      if (!drewSkeleton) {
        if (hasImage(img)) {
          this._drawImageContain(ctx, img, {
            x: region.x + 4, y: region.y + 4,
            width: region.width - 8, height: region.height - 8
          }, true);
        } else {
          ctx.fillStyle = '#666';
          ctx.font = '14px Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('半身像', region.x + region.width / 2, region.y + region.height / 2);
        }
      }
      ctx.restore();
      return;
    }

    // 骨骼头像优先（仅无显式配置时）：实体带骨架组件 → 实时骨骼头部（低帧率动画，
    // 换装同步）；小区域 4px 内缩避开底框描边。失败（无骨架/未就绪）走静态图链。
    let drewSkeleton = false;
    if (!source.explicit && this.renderAvatar && avatarEntity?.getComponent?.('skeleton')?.skeletonId) {
      const inner = { x: region.x + 4, y: region.y + 4, width: region.width - 8, height: region.height - 8 };
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(inner.x, inner.y, inner.width, inner.height, 5);
      ctx.clip();
      drewSkeleton = this.renderAvatar(ctx, inner, avatarEntity) === true;
      ctx.restore();
    }

    if (drewSkeleton) {
      ctx.restore();
      return;
    }

    // 静态回退：无显式配置时先试实体/主角 dialogueAvatar（Manifest 稳定 ID 懒解析），
    // 再走既有 portraitImages / canvas 手绘兜底（沿用原有视觉）。speakerKey 来源
    // （键解析到说话者实体）不串实体 dialogueAvatar 链——该键自己的静态图/手绘
    // 兜底才是正确形象，实体链会画出别人的头像（如主角 dialogueAvatar）。
    if (!source.explicit && !hasImage(img) && !source.speakerKey) {
      const entitySource = this._resolveEntityPortraitSource();
      if (entitySource?.img) img = entitySource.img;
    }
    ctx.translate(region.x + region.width / 2, region.y + region.height / 2);
    if (hasImage(img)) {
      this.drawPortraitImage(ctx, img);
    } else if (source.fallbackKey === 'zhangjiao') {
      this.drawZhangjiaoPortrait(ctx);
    } else if (source.fallbackKey === 'player') {
      this.drawPlayerPortrait(ctx);
    } else {
      ctx.fillStyle = '#666';
      ctx.font = '14px Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('头像', 0, 0);
    }
    ctx.restore();
  }

  /**
   * 全身立绘（2026-12-19 用户裁定：骨骼实体优先取全身，contain 底对齐；失败回退
   * 演出 fullBodyImage 静态图）：面板布局用 fullBodyArt part 区域，否则画在文本框
   * 右侧、底对齐。 @private
   */
  renderFullBodyArt(ctx, metrics, currentNode) {
    const panelRect = this._panelPartRect(this._currentPanelDef(), 'fullBodyArt');
    let region;
    if (panelRect) {
      region = panelRect;
    } else {
      const artHeight = Math.max(160, Math.min(460, Math.round(this.height * 1.6)));
      const artWidth = Math.max(120, Math.min(320, Math.round(artHeight * 0.6)));
      region = {
        x: this.x + this.width + 20,
        y: this.y + this.height - artHeight,
        width: artWidth,
        height: artHeight
      };
    }
    // 骨骼全身优先：说话实体带骨架组件 → 实时全身（取景随装备同步）；
    // 节点 portrait='player' 强制主角实体（NPC 对话中的玩家台词）
    const avatarEntity = this._resolveAvatarEntity(currentNode);
    let drewSkeleton = false;
    if (this.renderAvatar && avatarEntity?.getComponent?.('skeleton')?.skeletonId) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(region.x, region.y, region.width, region.height);
      ctx.clip();
      drewSkeleton = this.renderAvatar(ctx, region, avatarEntity, { crop: 'fullBody', fit: 'containBottom' }) === true;
      ctx.restore();
    }
    if (drewSkeleton) return;

    const src = String(metrics.presentation?.fullBodyImage || '').trim();
    if (!src) return;
    const img = this._getImage(src);
    if (!img || !img.complete || img.naturalWidth <= 0) return;
    this._drawImageContain(ctx, img, region, true);
  }

  renderBackground(ctx) {
    // 圆角：底色沿同一路径填充，避免方角从圆角边框外露出
    ctx.beginPath();
    ctx.roundRect(this.x, this.y, this.width, this.height, 6);
    ctx.fillStyle = this.backgroundColor;
    ctx.fill();
    ctx.strokeStyle = this.borderColor;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.x + this.padding, this.y + this.padding + 30);
    ctx.lineTo(this.x + this.width - this.padding, this.y + this.padding + 30);
    ctx.stroke();
  }

  /**
   * 通用图片头像绘制（圆角矩形裁剪）
   * @param {CanvasRenderingContext2D} ctx
   * @param {HTMLImageElement} img
   */
  drawPortraitImage(ctx, img) {
    const size = this.portraitSize - 10;
    const halfSize = size / 2;
    const radius = 8;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-halfSize + radius, -halfSize);
    ctx.lineTo(halfSize - radius, -halfSize);
    ctx.quadraticCurveTo(halfSize, -halfSize, halfSize, -halfSize + radius);
    ctx.lineTo(halfSize, halfSize - radius);
    ctx.quadraticCurveTo(halfSize, halfSize, halfSize - radius, halfSize);
    ctx.lineTo(-halfSize + radius, halfSize);
    ctx.quadraticCurveTo(-halfSize, halfSize, -halfSize, halfSize - radius);
    ctx.lineTo(-halfSize, -halfSize + radius);
    ctx.quadraticCurveTo(-halfSize, -halfSize, -halfSize + radius, -halfSize);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(img, -halfSize, -halfSize, size, size);
    ctx.restore();
  }

  /**
   * 绘制张角头像（canvas 回退，无图片时使用）
   */
  drawZhangjiaoPortrait(ctx) {
    ctx.fillStyle = '#f4d4a8';
    ctx.beginPath();
    ctx.arc(0, 0, 35, 0, Math.PI * 2);
    ctx.fill();
    
    // 道士帽（黄色）
    ctx.fillStyle = '#ffd700';
    ctx.beginPath();
    ctx.moveTo(-40, -10);
    ctx.lineTo(40, -10);
    ctx.lineTo(35, -35);
    ctx.lineTo(-35, -35);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#b8860b';
    ctx.lineWidth = 2;
    ctx.stroke();
    
    // 帽子装饰（红色符文）
    ctx.fillStyle = '#ff0000';
    ctx.font = 'bold 16px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('太', 0, -22);
    
    // 眼睛
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(-12, -5, 3, 0, Math.PI * 2);
    ctx.arc(12, -5, 3, 0, Math.PI * 2);
    ctx.fill();
    
    // 眉毛
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, -12);
    ctx.lineTo(-8, -10);
    ctx.moveTo(8, -10);
    ctx.lineTo(18, -12);
    ctx.stroke();
    
    // 胡须
    ctx.strokeStyle = '#333333';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // 左胡须
    ctx.moveTo(-15, 15);
    ctx.lineTo(-25, 25);
    ctx.moveTo(-12, 18);
    ctx.lineTo(-22, 30);
    ctx.moveTo(-10, 20);
    ctx.lineTo(-18, 32);
    // 右胡须
    ctx.moveTo(15, 15);
    ctx.lineTo(25, 25);
    ctx.moveTo(12, 18);
    ctx.lineTo(22, 30);
    ctx.moveTo(10, 20);
    ctx.lineTo(18, 32);
    ctx.stroke();
    
    // 嘴巴（微笑）
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 5, 8, 0.2, Math.PI - 0.2);
    ctx.stroke();
    
    // 道袍领口
    ctx.fillStyle = '#8b7355';
    ctx.beginPath();
    ctx.moveTo(-30, 35);
    ctx.lineTo(-15, 45);
    ctx.lineTo(15, 45);
    ctx.lineTo(30, 35);
    ctx.lineTo(0, 35);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * 绘制玩家头像（canvas 回退，无图片时使用）
   */
  drawPlayerPortrait(ctx) {
    ctx.fillStyle = '#e8c4a0';
    ctx.beginPath();
    ctx.arc(0, 0, 35, 0, Math.PI * 2);
    ctx.fill();
    
    // 头发（凌乱的黑发）
    ctx.fillStyle = '#2c2c2c';
    ctx.beginPath();
    ctx.arc(-20, -20, 15, 0, Math.PI * 2);
    ctx.arc(0, -25, 18, 0, Math.PI * 2);
    ctx.arc(20, -20, 15, 0, Math.PI * 2);
    ctx.fill();
    
    // 眼睛（疲惫的眼神）
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.arc(-12, -3, 2, 0, Math.PI * 2);
    ctx.arc(12, -3, 2, 0, Math.PI * 2);
    ctx.fill();
    
    // 眼袋
    ctx.strokeStyle = '#c4a080';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(-12, 0, 5, 0, Math.PI);
    ctx.arc(12, 0, 5, 0, Math.PI);
    ctx.stroke();
    
    // 眉毛（皱眉）
    ctx.strokeStyle = '#2c2c2c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, -10);
    ctx.lineTo(-8, -8);
    ctx.moveTo(8, -8);
    ctx.lineTo(18, -10);
    ctx.stroke();
    
    // 嘴巴（紧闭）
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-8, 12);
    ctx.lineTo(8, 12);
    ctx.stroke();
    
    // 破旧衣服
    ctx.fillStyle = '#6b5d4f';
    ctx.beginPath();
    ctx.moveTo(-30, 35);
    ctx.lineTo(-20, 45);
    ctx.lineTo(20, 45);
    ctx.lineTo(30, 35);
    ctx.lineTo(0, 35);
    ctx.closePath();
    ctx.fill();
    
    // 衣服补丁
    ctx.strokeStyle = '#4a3f35';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-15, 38);
    ctx.lineTo(-10, 38);
    ctx.lineTo(-10, 42);
    ctx.lineTo(-15, 42);
    ctx.closePath();
    ctx.stroke();
  }

  renderSpeaker(ctx, speaker, metrics = this._layoutMetrics()) {
    if (!speaker) return;
    const panelRect = this._panelPartRect(this._currentPanelDef(), 'speaker');
    ctx.fillStyle = panelRect?.color || metrics.speakerColor;
    ctx.font = panelRect?.fontSize
      ? `bold ${Math.round(panelRect.fontSize)}px Arial, sans-serif`
      : this.speakerFont;
    ctx.textAlign = panelRect?.align === 'center' ? 'center' : panelRect?.align === 'right' ? 'right' : 'left';
    ctx.textBaseline = 'top';
    if (panelRect) {
      const anchorX = panelRect.align === 'center' ? panelRect.x + panelRect.width / 2
        : panelRect.align === 'right' ? panelRect.x + panelRect.width
        : panelRect.x;
      ctx.fillText(speaker, anchorX, panelRect.y);
      return;
    }
    ctx.fillText(speaker, this.x + this.padding, this.y + this.padding);
  }

  renderText(ctx, text, metrics = this._layoutMetrics()) {
    if (!text) return;
    const panelRect = this._panelPartRect(this._currentPanelDef(), 'text');
    let textX;
    let textY;
    let textWidth;
    let textHeight;
    if (panelRect) {
      textX = panelRect.x;
      textY = panelRect.y;
      textWidth = panelRect.width;
      textHeight = panelRect.height;
    } else {
      const region = this._portraitRegion(metrics);
      textX = region.x + region.width + (metrics.portraitAreaHeight > 0 ? this.portraitPadding : 0);
      textY = this.y + this.padding + 40;
      textWidth = Math.max(60, this.x + this.width - this.padding - textX);
      textHeight = Math.max(60, metrics.portraitAreaHeight);
    }
    ctx.fillStyle = panelRect?.color || this.textColor;
    ctx.font = panelRect?.fontSize
      ? `${Math.round(panelRect.fontSize)}px Arial, sans-serif`
      : this.textFont;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const lines = this.wrapText(ctx, text, textWidth);
    const lineHeight = panelRect?.fontSize ? Math.round(panelRect.fontSize * 1.35) : 24;
    lines.forEach((line, index) => {
      if (index * lineHeight < textHeight) {
        ctx.fillText(line, textX, textY + index * lineHeight);
      }
    });
  }

  renderContinuePrompt(ctx) {
    // 按当前输入方案显示匹配的操作提示
    const promptText = `▼ ${InputHints.phrase('dialogueContinue')} ▼`;
    const panelRect = this._panelPartRect(this._currentPanelDef(), 'continue');
    ctx.save();
    ctx.globalAlpha = this.continuePromptAlpha;
    ctx.fillStyle = panelRect?.color || this.speakerColor;
    ctx.font = panelRect?.fontSize
      ? `${Math.round(panelRect.fontSize)}px Arial, sans-serif`
      : '14px Arial, sans-serif';
    if (panelRect) {
      ctx.textAlign = panelRect.align === 'left' ? 'left' : panelRect.align === 'center' ? 'center' : 'right';
      ctx.textBaseline = 'bottom';
      const anchorX = panelRect.align === 'left' ? panelRect.x
        : panelRect.align === 'center' ? panelRect.x + panelRect.width / 2
        : panelRect.x + panelRect.width;
      ctx.fillText(promptText, anchorX, panelRect.y + panelRect.height);
      ctx.restore();
      return;
    }
    const promptX = this.x + this.width - this.padding - 10;
    const promptY = this.y + this.height - this.padding - 10;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(promptText, promptX, promptY);
    ctx.restore();
  }

  wrapText(ctx, text, maxWidth) {
    const lines = [];
    const paragraphs = text.split('\n');
    paragraphs.forEach(paragraph => {
      let line = '';
      const words = paragraph.split('');
      for (let i = 0; i < words.length; i++) {
        const testLine = line + words[i];
        const metrics = ctx.measureText(testLine);
        if (metrics.width > maxWidth && line.length > 0) {
          lines.push(line);
          line = words[i];
        } else {
          line = testLine;
        }
      }
      if (line.length > 0) lines.push(line);
    });
    return lines;
  }

  /** 兼容旧调用（index.html 等遗留路径）；悬停命中已由独立选项弹窗承担。 */
  handleMouseMove(mouseX, mouseY) {
    this.choiceBox?.handleMouseMove?.(mouseX, mouseY);
  }

  /** 跳过按钮热区（对话框右上角）。 */
  _skipButtonRect() {
    const w = 64;
    const h = 24;
    return { x: this.x + this.width - w - 8, y: this.y - h - 6, w, h };
  }

  /** 跳过按钮可用态：由 DialogueSystem 查询（抉择节点/在途 choice 禁跳）。 */
  canSkipDialogue() {
    return this.dialogueSystem?.canSkipDialogue?.() === true;
  }

  /** 跳过按钮命中判定：按钮悬在对话框上方框外，独立于 containsPoint。 */
  isSkipButtonHit(x, y) {
    if (!this.visible) return false;
    const rect = this._skipButtonRect();
    return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
  }

  /** 跳过按钮绘制（右上角小徽章）：抉择节点/在途 choice 置灰。 */
  renderSkipButton(ctx) {
    const rect = this._skipButtonRect();
    const canSkip = this.canSkipDialogue();
    ctx.save();
    ctx.fillStyle = canSkip ? 'rgba(48, 38, 28, 0.88)' : 'rgba(40, 36, 32, 0.5)';
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 4);
    ctx.fill();
    ctx.strokeStyle = canSkip ? 'rgba(196, 154, 82, 0.85)' : 'rgba(120, 112, 100, 0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = canSkip ? '#e8d5ab' : 'rgba(160, 152, 140, 0.7)';
    ctx.font = '12px "Microsoft YaHei", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('跳过 »', rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
    ctx.restore();
  }

  /**
   * 文本框点击：跳过按钮命中 → 整段跳过；否则跳过打字机 / 推进对话。
   * 选项命中由独立选项弹窗（choiceBox）承担；点击文本框在有选项时只消费不推进
   * （DialogueSystem.continue 对选项节点返回 false）。
   */
  handleMouseClick(mouseX, mouseY) {
    if (!this.visible || !this.canInteract) return false;
    // 跳过按钮优先（按钮悬在对话框上方框外，先于 containsPoint 判定）
    if (this.isSkipButtonHit(mouseX, mouseY)) {
      if (!this.canSkipDialogue()) return true;
      const skipped = this.dialogueSystem.skipDialogue();
      if (skipped) this.handleDialogueEnd();
      return true;
    }
    if (!this.containsPoint(mouseX, mouseY)) return false;
    const currentNode = this.dialogueSystem.getCurrentNode();
    if (!currentNode) return false;
    if (this.dialogueSystem.isTyping()) {
      this.dialogueSystem.skipTypewriter();
      return true;
    }
    this.continueDialogue();
    return true;
  }

  continueDialogue() {
    this.dialogueSystem.continue();
    if (this.onContinue) this.onContinue();
    if (!this.dialogueSystem.isDialogueActive()) {
      this.handleDialogueEnd();
    }
  }

  handleDialogueEnd() {
    this.hide();
    this.choiceBox?.hide?.();
    if (this.onDialogueEnd) this.onDialogueEnd();
  }

  playTypewriterSound() {
    if (this.audioManager && this.audioManager.hasSound(this.typewriterSoundKey)) {
      this.audioManager.playSound(this.typewriterSoundKey, { volume: 0.3 });
    }
  }

  /**
   * 旁白配音同步：按节点引用变化驱动。voice 支持相对路径（免登记，经 resolveAudioUrl
   * 解析后按需注册音效轨 cue）与 Manifest 资产 ID 两种形态；朗读中推进到下一节点即停。
   * @private
   */
  _syncVoice(node) {
    if (this._voiceNodeRef === node) return;
    this._voiceNodeRef = node;
    this._stopVoice();
    const voice = String(node?.voice || '').trim();
    if (voice) this._playVoice(voice);
  }

  _playVoice(voice) {
    const audio = this.audioManager;
    if (!audio) return;
    const isPath = /(\/|\\)|\.(mp3|ogg|wav|m4a|aac|flac|webm)$/i.test(voice);
    let cue = voice;
    if (isPath) {
      cue = `path:${voice}`;
      if (!audio.hasSound?.(cue)) {
        const url = this.resolveAudioUrl?.(voice) || voice;
        audio.addSound?.(cue, url, {});
      }
    }
    if (!audio.hasSound?.(cue)) return;
    const token = ++this._voicePlayToken;
    this._activeVoiceCue = cue;
    // 微延迟让上一句配音先停干净，再播本句
    setTimeout(() => {
      if (token !== this._voicePlayToken) return;
      audio.playSound?.(cue, { volume: 1.0 });
    }, 30);
  }

  _stopVoice() {
    this._voicePlayToken++;
    if (this._activeVoiceCue) {
      this.audioManager?.stopSound?.(this._activeVoiceCue);
      this._activeVoiceCue = null;
    }
  }

  /** 注入相对路径 → 可播放 URL 的解析器（场景接入 AssetManager.resolveAssetPath）。 */
  setResolveAudioUrl(resolver) {
    this.resolveAudioUrl = typeof resolver === 'function' ? resolver : null;
  }

  show() {
    super.show();
    this.canInteract = true;
    this.lastTypewriterSoundIndex = 0;
    this.choiceBox?.show?.();
  }

  hide() {
    super.hide();
    this.canInteract = false;
    this.choiceBox?.hide?.();
    // 对话结束/隐藏：停止旁白配音并复位节点追踪
    this._stopVoice();
    this._voiceNodeRef = null;
  }

  setDialogueSystem(dialogueSystem) {
    this.dialogueSystem = dialogueSystem;
  }

  setAudioManager(audioManager) {
    this.audioManager = audioManager;
  }

  setTypewriterSoundKey(soundKey) {
    this.typewriterSoundKey = soundKey;
  }
}

export default DialogueBox;
