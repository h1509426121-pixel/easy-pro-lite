// A browser download is only a request. Report success only after a read-back.
function nativeSave(shell, filename, text, share) {
  const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timer); window.removeEventListener('easy-file-result',done)}
    function done(event){
      if(event.detail?.token!==token)return
      cleanup()
      const status=event.detail.status
      if(status==='cancel')return resolve('已取消保存')
      if(status==='busy')return reject(Error('请先完成上一次保存。'))
      if(status==='shareFailed')return resolve('文件已保存，无法打开分享菜单。请从文件管理中分享。')
      if(status==='shared')return resolve('已保存并打开系统分享菜单。请在目标应用中确认。')
      if(status==='saved')return resolve('已保存并核验文件。')
      reject(Error('未能核验文件，请检查空间或换一个保存位置重试。'))
    }
    const timer=setTimeout(()=>{cleanup();reject(Error('尚未收到保存结果，请到所选文件夹核对。'))},300000)
    window.addEventListener('easy-file-result',done)
    try{shell.saveJson(token,filename,text,share)}catch(error){cleanup();reject(error)}
  })
}
export async function transferFile({filename,text},share=false) {
  const shell=window.EasyProShell
  if(typeof shell?.saveJson==='function')return nativeSave(shell,filename,text,share)
  const file=new File([text],filename,{type:'application/json'})
  if(share) {
    if (!navigator.canShare?.({files:[file]}))throw Error('当前版本没有文件分享接口，可以复制内容，或覆盖安装新版安卓包。')
    await navigator.share({files:[file],title:filename})
    return '已调用系统分享，请在目标应用中核对。'
  }
  if(typeof window.showSaveFilePicker==='function'){
    const handle=await window.showSaveFilePicker({suggestedName:filename,types:[{description:'JSON',accept:{'application/json':['.json']}}]})
    const stream=await handle.createWritable()
    try{await stream.write(file);await stream.close()}catch(e){await stream.abort().catch(()=>{});throw e}
    if(await (await handle.getFile()).text()!==text)throw Error('文件校验失败，请换个位置保存。')
    return '已保存并核验文件。'
  }
  if(shell)throw Error('当前安卓壳不支持保存文件。请使用复制内容，或覆盖安装新版安卓包。')
  const link=document.createElement('a')
  link.href=URL.createObjectURL(file)
  link.download=filename
  document.body.appendChild(link)
  try{link.click()}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000)}
  return '已请求下载，请到浏览器下载列表确认。'
}