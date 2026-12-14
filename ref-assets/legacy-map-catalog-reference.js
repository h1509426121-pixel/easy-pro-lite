(() => {
  'use strict';

  // The order in each group follows the agreed numbering. Append future entries
  // to their group so the displayed codes of existing equipment stay stable.
  const groups = {
    胸: ['A04', 'A09', 'D04', 'B06', 'E05', 'F01', 'F02', 'E06'],
    背: ['A08', 'A02', 'D02', 'B02-1', 'B02-2', 'B03', 'B02-3', 'B04', 'C01', 'C04', 'C02', 'C03', 'C06', 'A05'],
    肩: ['A06', 'D03', 'D05'],
    腿: ['A07', 'B01', 'E01', 'B05', 'E04'],
    臀: ['E02', 'E03', 'B07', 'C05'],
    腹: ['A01'],
    臂: ['A03', 'A10', 'G01', 'G04'],
    综合: ['D01', 'B02-4', 'B02', 'G07', 'G08'],
    自由: ['G03', 'G05', 'G06', 'G02'],
    收纳: ['F03'],
  };

  const categoryNames = {
    胸: '胸部',
    背: '背部',
    肩: '肩部',
    腿: '腿部',
    臀: '臀部',
    腹: '腹部',
    臂: '手臂',
    综合: '综合训练',
    自由: '自由重量',
    收纳: '收纳设施',
    待核: '用途待核',
  };

  // Each entry describes the exercise. Handle settings vary by machine model.
  const movements = {
    坐姿器械推胸: ['胸', '调座椅，让握把约在胸口高度。', '双脚踩稳，背贴靠垫，向前推把后慢慢还原。', '手腕保持自然，回程到舒适位置。'],
    器械夹胸: ['胸', '调座椅，让肘或握把约在胸口高度。', '肘微弯，像合抱一样让上臂向中间靠拢。', '往回打开到肩部舒适的位置。'],
    反向飞鸟: ['肩', '面朝靠垫，调座椅让握把约在肩高。', '胸贴靠垫，肘微弯，带着手臂向两侧打开。', '避免耸肩和挺腰借力。'],
    平板杠铃卧推: ['胸', '检查安全杠高度，双脚踩稳。', '控制杠铃下放到胸前，再稳定推起。', '重量较大时使用安全杠或请人保护。'],
    飞鸟夹胸: ['胸', '两侧滑轮调到相近高度，站稳。', '肘微弯，双臂沿弧线向身前合拢。', '保持躯干稳定，回程时控制钢索。'],
    胸托划船: ['背', '调整胸垫，让起始时可以自然伸手握把。', '胸贴靠垫，肘向后划，控制还原。', '避免耸肩或用身体撞靠垫借力。'],
    坐姿绳索划船: ['背', '双脚踩稳，膝微弯。', '躯干稳定，肘向后把握把拉向身体。', '避免大幅前后摆动。'],
    高位下拉: ['背', '固定大腿，选舒适握距。', '用肘向下带动握把，缓慢还原。', '避免向颈后拉或大幅后仰。'],
    宽握高位下拉: ['背', '压稳大腿，握距以肩部舒适为准。', '肘向下带动横杆到胸前，再缓慢还原。', '避免向颈后拉或用身体猛拽。'],
    绳索侧平举: ['肩', '滑轮设低，身体站稳。', '肘微弯，带动上臂向侧面抬起。', '使用能控制的重量，避免耸肩或摆动。'],
    器械侧平举: ['肩', '让肩与器械转轴大致对齐，靠稳垫。', '肘向两侧抬起，控制下放。', '抬到舒适高度，避免耸肩。'],
    器械推肩: ['肩', '调座椅，握把从肩附近起始。', '靠稳背垫，沿器械轨迹向上推。', '避免腰部过度反弓。'],
    坐姿哑铃推肩: ['肩', '调稳靠背，脚踩地，哑铃从肩附近起始。', '向上推起，再缓慢下放。', '保持躯干稳定，避免腰部借力。'],
    绳索面拉: ['肩', '滑轮调到脸附近，站稳。', '把绳索两端拉向脸两侧，缓慢还原。', '避免耸肩和后仰借力。'],
    引体向上: ['背', '握稳横杠，选择舒适握距。', '肘向下带动身体上升，控制下放。', '避免甩腿借力。'],
    辅助引体向上: ['背', '确认助力配重和踏板，扶稳后上机。', '肘向下带动身体上升，慢慢还原。', '助力越重越省力，上下器械时扶稳。'],
    辅助双杠臂屈伸: ['胸', '确认助力配重，扶稳握把后上机。', '控制下沉到肩部舒适的位置，再推起。', '避免在底部弹起，离开踏板时扶稳。'],
    绳索下压: ['臂', '滑轮设高，肘靠近身体。', '伸肘把握把压下，控制回程。', '避免用躯干把配重压下。'],
    坐姿腿屈伸: ['腿', '让膝盖大致对准转轴，小腿垫靠近脚踝上方。', '大腿贴座垫，伸膝后缓慢还原。', '避免踢甩配重或猛锁膝。'],
    坐姿腿弯举: ['腿', '调座椅和大腿固定垫，使膝盖接近转轴，脚踝上方贴滚垫。', '坐稳，屈膝向下或向后带动滚垫，控制还原。', '保持大腿和骨盆稳定，避免猛甩配重。'],
    俯卧腿弯举: ['腿', '让膝盖接近转轴，腿垫轻贴脚踝上方。', '保持髋贴垫，弯膝再缓缓还原。', '避免抬臀和猛甩。'],
    坐姿髋内收: ['腿', '确认垫子在大腿内侧，起始角度舒适。', '让双腿缓慢向内合拢，再控制打开。', '避免用惯性拉开到过大角度。'],
    坐姿髋外展: ['臀', '确认垫子在大腿外侧，坐稳。', '膝向两侧打开，再控制合拢。', '避免用身体前后摇晃借力。'],
    倒蹬: ['腿', '调整座椅和安全限位，脚掌踩稳。', '沿脚尖方向屈膝，下放到骨盆仍贴垫的深度，再推起。', '避免弹震和猛锁膝。'],
    器械臀桥: ['臀', '固定靠垫和髋部挡垫，脚掌踩稳。', '用髋伸展抬起骨盆，控制回落。', '到顶端时保持躯干稳定，避免弓腰顶起。'],
    器械弯举: ['臂', '调整座椅，手肘接近器械转轴。', '上臂贴垫，弯肘提起握把。', '避免肩向前顶或快速坠落。'],
    器械过顶臂屈伸: ['臂', '调整座椅和挡垫，让上臂稳定。', '上臂保持稳定，伸肘推起后慢慢弯回。', '避免压到肩部不舒服的角度。'],
    器械提踵: ['腿', '前脚掌踩稳踏台，扶稳把手。', '脚跟抬起后控制下降。', '避免在底部反弹或脚掌滑出踏板。'],
    器械臀部推蹬: ['臀', '调好支撑，踩稳推板。', '保持骨盆稳定，以髋部伸展推开推板。', '避免扭腰或反弓借力。'],
    'T 杠划船': ['背', '站稳并握牢，器械有胸垫时靠稳。', '肘向后拉握把，再缓慢伸回。', '避免甩动躯干或迅速放落。'],
    哈克深蹲: ['腿', '背贴垫，踩稳踏板，确认安全限位。', '沿轨道缓慢下蹲，再踩踏板起身。', '保持膝盖朝脚尖方向，避免猛锁膝。'],
    腰带深蹲: ['腿', '确认腰带和挂点扣牢，站稳踏台。', '坐髋屈膝，双脚踩稳后起身。', '上下器械前先确认配重已锁定。'],
    臀部深蹲: ['臀', '确认靠垫和安全限位，脚掌踩稳。', '屈髋屈膝下蹲，再蹬踏板起身。', '下蹲深度以骨盆和膝盖能保持稳定为准。'],
    牧师凳弯举: ['臂', '调凳高，让上臂贴住斜垫。', '用弯肘举起，再缓慢下降。', '最低点保持控制，避免甩动或肘部过伸。'],
    杠铃弯举: ['臂', '站稳，选舒适握距。', '肘靠近身体，弯肘抬起杠铃再控制下放。', '避免抬肩和身体后仰。'],
    哑铃弯举: ['臂', '站稳或坐稳，手臂自然垂下。', '保持上臂稳定，弯肘提起再控制下降。', '避免身体摆动借力。'],
    哑铃锤式弯举: ['臂', '双手掌心相对握哑铃。', '肘靠近躯干，弯肘举起。', '手腕保持自然，避免抬肩。'],
    哑铃颈后臂屈伸: ['臂', '坐稳或站稳，握牢哑铃。', '上臂保持稳定，弯肘下放后伸肘抬起。', '选择肩肘舒适的范围，避免反弓。'],
    平板哑铃卧推: ['胸', '凳面放平，双脚踩稳。', '缓慢将哑铃下放到胸侧，再向上推起。', '手腕与前臂保持稳定，避免碰撞哑铃。'],
    上斜哑铃卧推: ['胸', '确认上斜凳锁紧，双脚踩稳。', '从胸侧向上推起哑铃，再控制下降。', '保持肩部稳定，下降到舒适深度。'],
    单臂哑铃划船: ['背', '找稳支撑，保持背部自然。', '肘向髋部方向划，缓慢放下。', '避免身体扭转带起重量。'],
    哑铃侧平举: ['肩', '站稳，肘略弯。', '上臂向两侧抬起，再慢慢下降。', '避免耸肩或摆动借力。'],
    哑铃高脚杯深蹲: ['腿', '双手把哑铃稳稳抱在胸前。', '屈髋屈膝下蹲，脚掌踩稳后站起。', '让膝盖朝脚尖方向，幅度以稳定为准。'],
    哑铃罗马尼亚硬拉: ['臀', '站稳，膝微弯，哑铃靠近腿。', '髋向后移，再伸髋站直。', '到腿后侧有张力且背能保持稳定的深度即可。'],
    杠铃俯身划船: ['背', '屈髋俯身并稳住躯干。', '肘向后把杠拉近身体，再控制下放。', '保持背部自然，避免起身借力。'],
    杠铃推举: ['肩', '站稳，在肩前握稳杠铃。', '保持躯干稳定，把杠推起后缓慢下放。', '避免腰部过度反弓。'],
    史密斯深蹲: ['腿', '先确认安全卡扣和脚的位置。', '沿轨道受控下蹲，再站起。', '选择膝髋舒适的位置和范围。'],
    史密斯卧推: ['胸', '调整凳位，先用空杆确认轨迹和限位。', '控制下放到胸前，再沿轨道推起。', '训练前确认安全卡扣能正常使用。'],
    史密斯罗马尼亚硬拉: ['臀', '先用空杆确认合适站位，膝微弯。', '向后折髋使杠靠近腿，再伸髋站直。', '保持背部自然，避免追求过深的幅度。'],
    器械举腿: ['腹', '压稳背或前臂支撑垫。', '控制骨盆，让双腿抬起后慢慢放下。', '减少摆腿，幅度以能控制为准。'],
  };

  const stationHints = {
    'eq-43': '地图左侧',
    'eq-17': '地图右上区域',
    'eq-34': '地图右下区域',
  };

  // Display only: source names, IDs, aliases and search terms remain unchanged.
  function displayName(record) {
    return record.name.replace(/（(?:[①②③④⑤⑥⑦⑧⑨⑩]?柱侧|室内侧|靠墙侧|楼梯侧)）$/u, "");
  }
  function location(record) {
    const area = stationHints[record.id] ?? (record.zone ? `${record.zone} 区` : '');
    const legacy = record.legacyCodes?.length ? `原编号 ${record.legacyCodes.join('／')}` : '';
    return [area, legacy].filter(Boolean).join(' · ');
  }

  const numbering = new Map();
  for (const [category, previousCodes] of Object.entries(groups)) {
    previousCodes.forEach((previousCode, index) => {
      numbering.set(previousCode, { category, code: category + String(index + 1).padStart(2, '0') });
    });
  }

  function annotate(record) {
    const { displayCode } = record;
    const { code, category } = numbering.get(displayCode) ?? { code: displayCode, category: '待核' };
    const searchTerms = [category, categoryNames[category]].filter(Boolean);
    return { ...record, code, category, searchTerms };
  }

  function labelSvg(group, record, options = {}) {
    const { code, displayCode, name, nameStatus } = record;
    // Internal numbering and unverified markers stay out of the ordinary label; only a
    // maintenance view shows them.
    const status = nameStatus === '待核' ? '，名称待核' : '';
    const label = options.internal ? `${code} ${name}${status}` : name;
    group.setAttribute('aria-label', label);
    for (const child of group.children) {
      if (child.localName === 'title') {
        child.textContent = label;
      } else if (child.localName === 'text') {
        const text = child.textContent;
        if (text === displayCode || text.startsWith(`${displayCode} `)) {
          child.textContent = code + text.slice(displayCode.length);
        }
      }
    }
  }

  function labelFloor(floorPlan) {
    for (const label of floorPlan.querySelectorAll('text, title')) {
      if (label.closest('.equipment')) continue;
      const text = label.textContent;
      const updated = text
        .replace('A–G编号', '按训练部位编号')
        .replace(/\b[A-G]\d{2}(?:-\d+)?\b/g, previousCode => numbering.get(previousCode)?.code ?? previousCode);
      if (updated !== text) label.textContent = updated;
      if(label.localName==='text'&&/^(?:配重塔|绳索端|配重|空杠|按训练部位编号)/.test(updated))label.classList.add('ep-map-structure');
    }
  }

  function animateSlide(element, direction, axis = 'x') {
    if (!element || !direction || !window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches) return;
    const shift = direction * 28;
    const from = axis === 'y' ? `translateY(${shift}px)` : `translateX(${shift}px)`;
    window.EasyInteraction.animate(element,[{ transform: from, opacity: .85 }, { transform: 'none', opacity: 1 }],window.EasyInteraction.motion('navigation'));
  }

  function attachSwipe(target, {
    surface = target,
    ySurface = surface,
    companions = [],
    canStart,
    canHorizontal,
    canVertical,
    onHorizontal,
    onVertical,
  } = {}) {
    if (!target) return;
    // Everything that belongs to the page travels together while a horizontal drag is in progress.
    const followers = [surface, ...companions].filter(Boolean);
    let swipe = null;
    let suppressClick = false;
    target.addEventListener('click', event => {
      if (!suppressClick) return;
      suppressClick = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    target.addEventListener('pointerdown', event => {
      if(event.isPrimary===false){if(swipe)finishSwipe({pointerId:swipe.id,type:'pointercancel'});return;}
      if (event.pointerType === 'mouse' || event.button > 0) return;
      if (event.target.closest('input, select, textarea')) return;
      if (canStart && !canStart(event)) return;
      swipe = {
        id: event.pointerId, startX: event.clientX, startY: event.clientY,
        startTarget: event.target, dx: 0, dy: 0, locked: '',
      };
    });
    target.addEventListener('pointermove', event => {
      if (!swipe || event.pointerId !== swipe.id) return;
      const dx = event.clientX - swipe.startX;
      const dy = event.clientY - swipe.startY;
      if (!swipe.locked) {
        if (Math.hypot(dx, dy) < 10) return;
        if (onHorizontal && Math.abs(dx) > Math.abs(dy) * 1.25) {
          swipe.locked = 'x';
        } else if (onVertical && dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.25
            && (!canVertical || canVertical(dy, swipe.startTarget))) {
          swipe.locked = 'y';
        } else {
          swipe = null;
          return;
        }
        surface.style.userSelect = 'none';
        // Promote the dragged surface for the gesture only: the drag then runs on the compositor
        // instead of repainting the whole page content on every move.
        surface.style.willChange = 'transform';
        try { target.setPointerCapture(event.pointerId); } catch {}
      }
      swipe.dx = dx;
      swipe.dy = dy;
      if (swipe.locked === 'x') {
        const active = !canHorizontal || canHorizontal(dx);
        // The page tracks the finger exactly; a direction with no destination only resists.
        const value = `translateX(${Math.round(dx * (active ? 1 : 0.25))}px)`;
        for (const el of followers) { el.style.transition = 'none'; el.style.transform = value; }
      } else {
        ySurface.style.transition = 'none';
        ySurface.style.transform = `translateY(${Math.max(0, Math.round(dy * 0.72))}px)`;
      }
    });
    // A released drag that does not commit must glide home; snapping back reads as a jump.
    const glideHome = (el, should, from) => {
      el.style.transition = '';
      const animate = window.EasyInteraction?.animate;
      if (!should || !from || from === 'none' || !animate || window.EasyInteraction?.reduced?.()) { el.style.transform = ''; return; }
      // Keep the released offset until the animation really starts, so no frame rests at zero.
      el.style.transform = from;
      const animation = animate(el, [{ transform: from }, { transform: 'none' }], 180);
      const clear = () => { if (el.style.transform === from) el.style.transform = ''; el.style.willChange = ''; };
      if (animation?.finished) animation.finished.then(clear, clear); else clear();
    };
    const finishSwipe = event => {
      if (!swipe || event.pointerId !== swipe.id) return;
      const { dx, dy, locked, startTarget } = swipe;
      swipe = null;
      const cancelled = !locked || event.type === 'pointercancel';
      // The callback may activate a control through the same click path; suppress only the browser's own
      // follow-up click from this touch, never the navigation this gesture just decided.
      const threshold = Math.min(72, Math.max(40, target.clientWidth * 0.16));
      const verticalThreshold = Math.min(88, Math.max(52, ySurface.clientHeight * 0.2));
      const commitX = !cancelled && locked === 'x' && (!canHorizontal || canHorizontal(dx)) && (dx <= -threshold || dx >= threshold);
      const commitY = !cancelled && locked === 'y' && dy >= verticalThreshold && (!canVertical || canVertical(dy, startTarget));
      // Read the released offset before the vertical surface is reset: it is the same element here.
      const released = surface.style.transform;
      surface.style.userSelect = '';
      ySurface.style.transition = '';
      ySurface.style.transform = '';
      const shouldGlide = locked === 'x' && !commitX;
      glideHome(surface, shouldGlide, released);
      for (const el of companions) if (el && el !== surface && el !== ySurface) glideHome(el, shouldGlide, released);
      if (cancelled) { surface.style.willChange = ''; return; }
      const suppress=()=>{suppressClick = true;setTimeout(() => { suppressClick = false; }, 60);};
      if (commitX) { onHorizontal(dx <= -threshold ? 1 : -1); suppress(); }
      else if (commitY) { onVertical(); suppress(); }
      // A committed page keeps its layer while the navigation animation runs, then gives it back.
      setTimeout(() => { surface.style.willChange = ''; }, 600);
    };
    window.addEventListener('pointerup', finishSwipe);
    window.addEventListener('pointercancel', finishSwipe);
    target.addEventListener('lostpointercapture',e=>{if(e.target===target&&swipe?.id===e.pointerId)finishSwipe({pointerId:e.pointerId,type:'pointercancel'});});
    window.addEventListener('blur',()=>{if(swipe)finishSwipe({pointerId:swipe.id,type:'pointercancel'});});document.addEventListener('visibilitychange',()=>{if(document.hidden&&swipe)finishSwipe({pointerId:swipe.id,type:'pointercancel'});});
  }

  window.GymCatalog = { displayName, annotate, labelSvg, labelFloor, categoryNames, movements, location, attachSwipe, animateSlide };
})();
