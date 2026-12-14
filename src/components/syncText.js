// 云同步失败时底层抛出的多是浏览器英文网络错误，展示层统一换成一句人话。
export const syncErrorText = (message) =>
  /failed to fetch|networkerror|load failed|network request failed/i.test(String(message ?? '')) ? '云同步失败，请检查网络后重试' : message
