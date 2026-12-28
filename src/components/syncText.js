// 云同步失败时底层抛出的多是浏览器英文网络错误，展示层统一换成一句人话。
export const syncErrorText = (message) =>
  message === '云同步网络中断，本机记录仍在，请检查网络后重试' ? '网络异常，本机记录仍在。' :
  /failed to fetch|networkerror|load failed|network request failed/i.test(String(message ?? '')) ? '云同步失败，请检查网络后重试' : message

// 只有本轮同步已成功才显示「已同步」，初始 idle 不代表云端已确认。
export const syncSummary = (status, roomKey) => !roomKey || status === 'off' ? '本机模式'
  : status === 'syncing' ? '同步中'
    : status === 'error' ? '同步失败'
      : status === 'ok' ? '已同步' : '待同步'
