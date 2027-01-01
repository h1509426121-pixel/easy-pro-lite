// Explainable rule-based training advice engine.
// NEVER auto-modifies user plans, NEVER confirms estimated days, and NEVER outputs medical diagnoses.
// Every suggestion carries its trigger reason, exact data used, time window, completeness,
// uncertainty, and how to verify on the next session.

export const ADVICE_VERSION = 'advice-rules-v1'

export function generateTrainingAdvice({
  strengthProgress = [],
  recoveryAnalysis = null,
  healthBaselines = null,
  dataQuality = null,
} = {}) {
  const items = []
  const caution = new Set((recoveryAnalysis?.items || [])
    .filter(m => m.pause || m.cautious || (m.state && m.state !== 'ready')).map(m => m.muscle))
  const sleepLow = Number.isFinite(healthBaselines?.sleepDeltaMinutes) && healthBaselines.sleepDeltaMinutes <= -90

  for (const stream of (strengthProgress || []).slice(0, 8)) {
    const involved = [...(stream.primaryMuscles || []), ...(stream.secondaryMuscles || [])]
    if (recoveryAnalysis?.isIll || involved.some(name => caution.has(name))) continue
    const label = stream.movementName || stream.movementId
    if (stream.sessionCount < 3) {
      items.push({
        target: label,
        type: '暂不提供建议',
        reason: `当前同器械可比记录仅 ${stream.sessionCount} 次，不足以判断真实趋势。`,
        dataUsed: `${stream.sessionCount} 次记录`,
        timeWindow: '全部可比历史',
        completeness: '样本不足',
        uncertainty: '需要至少 3 次同器械同计重记录后再判断。',
        verifyNext: '照常记录同器械重量与次数即可，余力可选填。',
      })
      continue
    }

    const last = stream.latestSession?.best
    const recent3 = stream.recent3 || []
    const consistentWeight = recent3.length === 3 && recent3.every(d => d.best?.weight === last?.weight)
    const rir = last?.rir
    const rirKnown = Number.isInteger(rir) && !last?.rirCapped
    const canProgress = consistentWeight && rirKnown && rir < 4 && !last?.deload && !sleepLow &&
      !recoveryAnalysis?.globalCues?.length && !['近期持续下降','单次波动'].includes(stream.trend)

    if (stream.trend === '近期持续下降' && sleepLow) {
      items.push({
        target: label,
        type: '减少部分训练组',
        reason: '近 3 次表现连续下降，同时近 7 天睡眠明显低于此前基线。',
        dataUsed: `最近 3 次 ${label} 表现；近 7 天睡眠变化 ${Math.round(healthBaselines.sleepDeltaMinutes)} 分钟`,
        timeWindow: '最近 3 次训练 / 近 7 天对比此前 28 天',
        completeness: '中等（含睡眠与力量记录）',
        uncertainty: '睡眠与力量变化为相关性线索，可能受工作压力或饮食影响。',
        verifyNext: '本周先减少 1–2 组并保证睡眠，观察下次相同重量表现是否回升。',
      })
    } else if (canProgress && rir >= 2 && stream.mode !== 'assisted') {
      items.push({
        target: label,
        type: '尝试小幅增加重量',
        reason: `最近 3 次使用相同重量（${last.weight}${stream.unit}）表现稳定，且最近一组仍明确保留 ${rir} 次余力。`,
        dataUsed: `最近 3 次同器械同计重记录；最新 RIR=${rir}`,
        timeWindow: '最近 3 次训练',
        completeness: '较高',
        uncertainty: '如本次动作速度或幅度有波动，优先稳固标准再加重量。',
        verifyNext: '下次增加最小可用重量档位，确认能否保持动作标准并控制在 RIR 1–2。',
      })
    } else if (canProgress && rir === 1) {
      items.push({
        target: label,
        type: '尝试增加一次重复',
        reason: '同重量表现稳定且接近力竭（余 1 次），先加次数通常比急于加重量更可控。',
        dataUsed: `最近 3 次同重量 ${last.weight}${stream.unit}；最新 RIR=1`,
        timeWindow: '最近 3 次训练',
        completeness: '较高',
        uncertainty: '受当日精力与组间间隔影响。',
        verifyNext: '保持当前重量，尝试在动作标准下多完成 1 次。',
      })
    } else if (stream.trend === '表现基本稳定') {
      items.push({
        target: label,
        type: '维持当前重量',
        reason: '近期多次同条件表现稳定，未见连续下降或明显余力信号。',
        dataUsed: `${stream.sessionCount} 次可比记录${rirKnown ? '' : '（缺少明确 RIR）'}`,
        timeWindow: '最近 3 次训练',
        completeness: rirKnown ? '较高' : '中等（缺余力）',
        uncertainty: rirKnown ? '个体疲劳波动可能掩盖小幅进步。' : '缺少最后一组 RIR，难以区分轻松完成还是接近极限。',
        verifyNext: '维持重量，最后一组可选填「还能做几次」。',
      })
    }
  }

  for (const m of (recoveryAnalysis?.items || []).filter(x => x.pause || ['high','recovering'].includes(x.state)).slice(0, 4)) {
    items.push({
      target: m.muscle,
      type: m.pause ? '增加休息' : m.status,
      reason: m.evidence.join('；'),
      dataUsed: m.evidence.join(' / '),
      timeWindow: '近 7 天及今日状态',
      completeness: m.dataGaps.length ? `存在缺口（${m.dataGaps.join('、')}）` : '较完整',
      uncertainty: '恢复状态仅基于客观记录线索，不构成医疗诊断。',
      verifyNext: '热身时留意动作流畅度与局部疼痛感，如有不适及时减量或休息。',
    })
  }

  return {
    version: ADVICE_VERSION,
    items,
    summaryNote: dataQuality?.unknownTypeSets > 0
      ? `历史中有 ${dataQuality.unknownTypeSets} 组未标记热身/正式，建议仅作参考；不会自动修改训练计划。`
      : '以上建议均为可解释规则线索，不会自动修改训练计划或覆盖历史数据。',
  }
}
